import {
  type AddPersonBody,
  AddPersonResponse,
  ConsoleState,
  fillHolderNames,
  type StaffRejoinBody,
  TriageResponse,
} from "@qpeer/shared";
import {
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { apiFetch } from "@/lib/api/client";
import { queryKeys } from "@/lib/api/keys";
import { useAuth } from "@/lib/auth";

const enc = encodeURIComponent;

/** GET /v1/queues/:id/console (staff). */
export function getConsole(queueId: string) {
  return apiFetch(`/v1/queues/${enc(queueId)}/console`, ConsoleState);
}

/** Queue-level console actions (BIZ-13, QUE-05, QUE-07, QUE-09, QUE-12). */
export type QueueAction =
  | "open"
  | "close"
  | "pause"
  | "resume"
  | "next"
  | "undo-next"
  /** B20: push the auto-close 1 h later. */
  | "keep-open";

/** Token-level console actions (QUE-06, QUE-08). */
export type TokenAction = "skip" | "no-show" | "admit" | "served";

export type ConsoleCommand =
  | { kind: "queue"; action: QueueAction; counter?: number }
  | { kind: "token"; action: TokenAction; tokenId: string }
  | { kind: "triage" };

/** Runs one console command and returns the new console state. */
export async function runConsoleCommand(
  queueId: string,
  cmd: ConsoleCommand,
): Promise<ConsoleState> {
  const base = `/v1/queues/${enc(queueId)}`;
  if (cmd.kind === "triage") {
    const r = await apiFetch(`${base}/triage`, TriageResponse, {
      method: "POST",
    });
    return r.console;
  }
  if (cmd.kind === "token") {
    return apiFetch(
      `${base}/tokens/${enc(cmd.tokenId)}/${cmd.action}`,
      ConsoleState,
      { method: "POST" },
    );
  }
  return apiFetch(`${base}/${cmd.action}`, ConsoleState, {
    method: "POST",
    body:
      cmd.action === "next" && cmd.counter !== undefined
        ? { counter: cmd.counter }
        : undefined,
  });
}

/**
 * Writes a console state into the cache unless the cache already holds a
 * newer one (a socket push can overtake an HTTP answer and vice versa).
 */
export function storeConsole(
  queryClient: QueryClient,
  uid: string | null,
  state: ConsoleState,
) {
  queryClient.setQueryData<ConsoleState>(
    queryKeys.console(uid, state.queueId),
    (old) => {
      // Learn the cached state's names too (it may come from storage).
      const cached = old ? withNames(uid, old) : old;
      return cached && cached.updatedAt > state.updatedAt
        ? cached
        : withNames(uid, state);
    },
  );
}

/** Names seen per signed-in user and queue (this app run). */
const namesSeen = new Map<string, Map<string, string>>();
/** A long day's tickets fit; past this the memory starts again. */
const MAX_NAMES = 2000;

/**
 * C4: holder names come only with `GET /console` (and add-person), never on
 * socket messages or action answers. Every name seen for this queue is
 * kept, so a ticket that leaves the lists and comes back (Undo of "Mark
 * served") keeps its name (phone review 4).
 */
function withNames(uid: string | null, state: ConsoleState): ConsoleState {
  const key = `${uid ?? ""}:${state.queueId}`;
  let known = namesSeen.get(key);
  if (!known || known.size > MAX_NAMES) {
    known = new Map();
    namesSeen.set(key, known);
  }
  return fillHolderNames(known, state);
}

export function useConsole(queueId: string | null) {
  const uid = useAuth().user?.uid ?? null;
  const queryClient = useQueryClient();
  const id = queueId ?? "";
  return useQuery({
    queryKey: queryKeys.console(uid, id),
    queryFn: async () => {
      const fresh = withNames(uid, await getConsole(id));
      const old = queryClient.getQueryData<ConsoleState>(
        queryKeys.console(uid, id),
      );
      return old && old.updatedAt > fresh.updatedAt
        ? withNames(uid, old)
        : fresh;
    },
    enabled: uid !== null && id.length > 0,
    staleTime: 5_000,
  });
}

/**
 * POST /v1/queues/:id/rejoin-for-customer (R2, QUE-29): number + check code
 * or a scanned signed ticket. The answer has the same shape as triage's
 * (`{ token, console }`).
 */
export function staffRejoin(queueId: string, body: StaffRejoinBody) {
  return apiFetch(
    `/v1/queues/${enc(queueId)}/rejoin-for-customer`,
    TriageResponse,
    { method: "POST", body },
  );
}

export function useStaffRejoin(queueId: string) {
  const uid = useAuth().user?.uid ?? null;
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: StaffRejoinBody) => staffRejoin(queueId, body),
    onSuccess: (r) => storeConsole(queryClient, uid, r.console),
  });
}

/**
 * POST /v1/queues/:id/add-person (2026-12-01): staff add someone without a
 * phone at the end of the regular line, with an optional name. Answers the
 * new ticket (its number and check code, to write down) and the console.
 */
export function addPerson(queueId: string, body: AddPersonBody) {
  return apiFetch(`/v1/queues/${enc(queueId)}/add-person`, AddPersonResponse, {
    method: "POST",
    body,
  });
}

export function useAddPerson(queueId: string) {
  const uid = useAuth().user?.uid ?? null;
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: AddPersonBody) => addPerson(queueId, body),
    onSuccess: (r) => storeConsole(queryClient, uid, r.console),
  });
}

export function useConsoleCommand(queueId: string) {
  const uid = useAuth().user?.uid ?? null;
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (cmd: ConsoleCommand) => runConsoleCommand(queueId, cmd),
    onSuccess: (state, cmd) => {
      storeConsole(queryClient, uid, state);
      // Open/close/pause change the live summary in business views too.
      if (cmd.kind === "queue" && cmd.action !== "next") {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.myBusinesses(uid),
        });
      }
    },
  });
}
