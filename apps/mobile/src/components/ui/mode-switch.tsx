import type { AppMode } from "@qpeer/shared";

import { Segmented } from "@/components/ui/segmented";

const MODES = [
  { value: "customer", label: "Customer" },
  { value: "business", label: "Business" },
] as const;

/**
 * Customer | Business (phone review 2026-12-06): a two-cell segmented
 * control, both modes named, the current one inverted. Replaces the on/off
 * switch, which read as "Business: off" rather than "you are a customer".
 */
export function ModeSwitch({
  mode,
  onChange,
  disabled = false,
}: {
  mode: AppMode;
  onChange: (mode: AppMode) => void;
  disabled?: boolean;
}) {
  return (
    <Segmented
      options={MODES}
      value={mode}
      onChange={(m) => {
        if (m !== mode) onChange(m);
      }}
      accessibilityLabel="Mode"
      disabled={disabled}
    />
  );
}
