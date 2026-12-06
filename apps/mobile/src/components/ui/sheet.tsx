import {
  Host,
  ModalBottomSheet,
  type ModalBottomSheetRef,
  RNHostView,
} from "@expo/ui/jetpack-compose";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ThemedText } from "@/components/themed-text";
import { SurfaceContext } from "@/components/ui/surface-context";
import { Spacing, withAlpha } from "@/constants/theme";
import { useIsDark, useTheme } from "@/hooks/use-theme";

/** M3 modal bottom sheets are at most 640 dp wide. */
const SHEET_MAX_WIDTH = 640;

/** M3 scrim behind a modal sheet: `scrim` at 32 %. */
const SCRIM_ALPHA = 0.32;

/**
 * M3 modal bottom sheet (Jetpack Compose `ModalBottomSheet` from
 * `@expo/ui`, stable API): `surfaceLow`, drag handle, top corners 28, a
 * 32 % scrim. Swipe down, Back or a tap on the scrim closes it. The content
 * is ordinary React Native (our buttons, fields and text), with an optional
 * title (`title` role) and 16 dp padding.
 *
 * For more detail or actions tied to the screen ("Reserve or skip the
 * line", the ticket code), never for a decision that cannot be undone
 * (that is a dialog).
 */
export function Sheet({
  visible,
  onDismiss,
  title,
  children,
}: {
  visible: boolean;
  onDismiss: () => void;
  title?: string;
  children: ReactNode;
}) {
  const theme = useTheme();
  const dark = useIsDark();
  // Edge to edge: the sheet reaches under the navigation bar, so its
  // content keeps clear of it.
  const insets = useSafeAreaInsets();
  // The hosted RN view is only sized to its content: without an explicit
  // width, rows (icon + flex text) were measured wider than the sheet and
  // their text ran off the edge (phone review 5). Columns wrapped fine.
  const { width: windowWidth } = useWindowDimensions();
  const width = Math.min(windowWidth, SHEET_MAX_WIDTH);
  const sheetRef = useRef<ModalBottomSheetRef>(null);
  // Stays mounted until the hide animation has finished.
  const [mounted, setMounted] = useState(visible);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      return;
    }
    let cancelled = false;
    const hidden = sheetRef.current?.hide() ?? Promise.resolve();
    void hidden.then(() => {
      if (!cancelled) setMounted(false);
    });
    return () => {
      cancelled = true;
    };
  }, [visible]);

  if (!mounted) return null;

  return (
    <Host
      style={styles.host}
      pointerEvents="none"
      colorScheme={dark ? "dark" : "light"}
    >
      <ModalBottomSheet
        ref={sheetRef}
        onDismissRequest={onDismiss}
        skipPartiallyExpanded
        containerColor={theme.surfaceLow}
        contentColor={theme.onSurface}
        scrimColor={withAlpha(theme.scrim, SCRIM_ALPHA)}
      >
        <RNHostView matchContents={{ vertical: true }}>
          <View
            style={[
              styles.content,
              { width },
              { paddingBottom: insets.bottom + Spacing.four },
            ]}
          >
            <SurfaceContext value="surfaceLow">
              {title ? (
                <ThemedText type="title" accessibilityRole="header">
                  {title}
                </ThemedText>
              ) : null}
              {children}
            </SurfaceContext>
          </View>
        </RNHostView>
      </ModalBottomSheet>
    </Host>
  );
}

const styles = StyleSheet.create({
  host: { position: "absolute" },
  content: {
    paddingHorizontal: Spacing.three,
    gap: Spacing.three,
  },
});
