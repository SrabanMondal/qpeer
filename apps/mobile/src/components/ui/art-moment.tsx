import { Image, type ImageContentPosition, type ImageSource } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { StatusBar } from "expo-status-bar";
import type { ReactNode } from "react";
import {
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Radius, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

/** Share of the window the art takes (design guide §3: top 40–45%). */
const ART_SHARE = 0.44;
const ART_MIN = 220;
const ART_MAX = 440;
/** Height of the dark gradient under the transparent header. */
const SCRIM = 112;

/**
 * Art moment (design guide §3): a full-bleed illustration on the top ~44%
 * with the content below it, either on the called "flood" colour (`flood`)
 * or on a `surface` sheet with 24 dp top corners that overlaps the art.
 * The art fades in once (instant with reduced motion). The screen sets its
 * stack header transparent with `onArt` tint; a top gradient keeps the
 * header legible. The art is decoration: hidden from screen readers.
 */
export function ArtMoment({
  source,
  contentPosition,
  flood = false,
  children,
  bottomBar,
  artShare = ART_SHARE,
}: {
  /**
   * Share of the window for the art; smaller while the sheet asks
   * something (the Done screen's stars, Step 6).
   */
  artShare?: number;
  source: ImageSource | number;
  contentPosition?: ImageContentPosition;
  /** Content on the flood colour (called); else a sheet over the art. */
  flood?: boolean;
  children: ReactNode;
  /** The state's actions, pinned at the bottom. */
  bottomBar?: ReactNode;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const artHeight = Math.round(
    Math.min(ART_MAX, Math.max(ART_MIN, height * artShare)),
  );
  const bg = flood ? theme.flood : theme.surface;
  const side = flood ? Spacing.four : Spacing.side;

  return (
    <View style={[styles.fill, { backgroundColor: bg }]}>
      <StatusBar style="light" />
      <ScrollView
        style={styles.fill}
        contentContainerStyle={styles.grow}
        bounces={false}
        overScrollMode="never"
      >
        <View
          style={{ height: artHeight }}
          accessible={false}
          importantForAccessibility="no-hide-descendants"
        >
          <Animated.View entering={FadeIn.duration(400)} style={styles.fill}>
            <Image
              source={source}
              contentFit="cover"
              contentPosition={contentPosition ?? "center"}
              style={styles.fill}
              transition={0}
            />
            <View
              style={[
                StyleSheet.absoluteFill,
                { backgroundColor: theme.artDim },
              ]}
            />
          </Animated.View>
          <LinearGradient
            colors={[theme.artScrim, theme.artScrimEnd]}
            style={[styles.scrim, { height: SCRIM + insets.top }]}
          />
        </View>
        <View
          style={[
            styles.content,
            {
              backgroundColor: bg,
              paddingLeft: insets.left + side,
              paddingRight: insets.right + side,
            },
            flood ? styles.onFlood : styles.sheet,
          ]}
        >
          {children}
        </View>
      </ScrollView>
      {bottomBar ? (
        <View
          style={[
            styles.bar,
            {
              backgroundColor: bg,
              paddingBottom: insets.bottom + Spacing.two,
              paddingLeft: insets.left + side,
              paddingRight: insets.right + side,
            },
          ]}
        >
          {bottomBar}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flexGrow: 1 },
  scrim: { position: "absolute", top: 0, left: 0, right: 0 },
  content: { flexGrow: 1, gap: Spacing.two, paddingBottom: Spacing.four },
  onFlood: { paddingTop: Spacing.side },
  sheet: {
    marginTop: -Radius.sheet,
    borderTopLeftRadius: Radius.sheet,
    borderTopRightRadius: Radius.sheet,
    paddingTop: Spacing.five - Spacing.one,
  },
  bar: { paddingTop: Spacing.twoHalf, gap: Spacing.two },
});
