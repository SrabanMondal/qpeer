import { useNavigation } from "expo-router";
import { useLayoutEffect } from "react";

import { useAppMode } from "@/lib/mode";
import { MyTokens } from "@/screens/my-tokens";
import { QueueConsole } from "@/screens/queue-console";

/** Customer: my tickets (TOK-06). Business: the queue console (Step 2). */
export default function QueueTab() {
  const { mode } = useAppMode();
  const navigation = useNavigation();
  // The console sets its own app bar (queue name, Pause, ⋮); back in
  // Customer mode the tab gets its plain title again.
  useLayoutEffect(() => {
    if (mode !== "business") {
      navigation.setOptions({
        headerTitle: "Your tickets",
        headerRight: undefined,
      });
    }
  }, [mode, navigation]);
  return mode === "business" ? <QueueConsole /> : <MyTokens />;
}
