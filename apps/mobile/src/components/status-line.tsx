import { Text } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { TimeText } from "@/components/ui";
import type { TypeToken } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import type { LinePart } from "@/lib/place-format";

/**
 * A place's or queue's status line ("Open · 3 waiting · about 15 min"),
 * with its muted runs muted and any time's AM/PM small.
 */
export function StatusLine({
  parts,
  type = "small",
}: {
  parts: LinePart[];
  type?: TypeToken;
}) {
  const theme = useTheme();
  if (parts.length === 1) {
    return <TimeText type={type}>{parts[0].text}</TimeText>;
  }
  return (
    <ThemedText type={type}>
      {parts.map((p) =>
        p.muted ? (
          <Text key={p.text} style={{ color: theme.muted }}>
            {p.text}
          </Text>
        ) : (
          p.text
        ),
      )}
    </ThemedText>
  );
}
