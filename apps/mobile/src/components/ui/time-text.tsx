import { Text } from "react-native";

import { ThemedText, type ThemedTextProps } from "@/components/themed-text";
import { FontFamily, SMALL_UNIT_RATIO, Type } from "@/constants/theme";
import { splitMeridiem } from "@/lib/queue-format";

/**
 * Text that contains times made with `formatClock` / `formatTimeRange`
 * ("Free until 11:12 AM", "11:22–11:42 AM"): every AM/PM is drawn at ~55%
 * of the role's size, weight 600, same colour (design guide §2). Screen
 * readers hear the plain text.
 */
export function TimeText({
  children,
  type = "body",
  ...rest
}: Omit<ThemedTextProps, "children"> & { children: string }) {
  const parts = splitMeridiem(children);
  const size = Type[type].fontSize * SMALL_UNIT_RATIO;
  return (
    <ThemedText type={type} accessibilityLabel={children} {...rest}>
      {parts.map((p, i) =>
        p.meridiem ? (
          <Text
            // biome-ignore lint/suspicious/noArrayIndexKey: parts never reorder
            key={i}
            style={{
              fontFamily: FontFamily.semibold,
              fontWeight: "normal",
              fontSize: size,
              letterSpacing: 0,
            }}
          >
            {p.text}
          </Text>
        ) : (
          p.text
        ),
      )}
    </ThemedText>
  );
}
