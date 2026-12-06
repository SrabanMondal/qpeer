import { LatLng } from "@qpeer/shared";
import { Camera, LocationPuck, MapView } from "@rnmapbox/maps";
import * as Location from "expo-location";
import { useLocalSearchParams, useRouter } from "expo-router";
import { type ComponentRef, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ThemedText } from "@/components/themed-text";
import {
  Button,
  ErrorState,
  Fab,
  Icon,
  LoadingState,
  Screen,
} from "@/components/ui";
import { config } from "@/config";
import { Radius, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useBusiness, useUpdateBusiness } from "@/lib/api";
import { showErrorToast } from "@/lib/toast";

/** Jammu city centre, [longitude, latitude] as Mapbox expects. */
const JAMMU: [number, number] = [74.857, 32.7266];
const PIN_SIZE = 28;
const STEM = 14;

type LngLat = [number, number];

/** Asks for when-in-use permission and returns the phone's position, or null. */
async function phonePosition(): Promise<LngLat | null> {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) return null;
  const last = await Location.getLastKnownPositionAsync({ maxAge: 60_000 });
  const fix =
    last ??
    (await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    }));
  return [fix.coords.longitude, fix.coords.latitude];
}

/**
 * BIZ-03 / BIZ-04: set or move the business pin. The pin is fixed in the
 * centre of the screen and the map moves under it; Save stores the centre.
 */
export default function BusinessLocationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const business = useBusiness(id);

  if (!config.mapboxToken) {
    return (
      <Screen>
        <ThemedText type="bodyStrong">Map not available</ThemedText>
        <ThemedText type="small" themeColor="muted">
          Set EXPO_PUBLIC_MAPBOX_TOKEN in apps/mobile/.env.local (or the EAS
          environment) and restart Metro.
        </ThemedText>
      </Screen>
    );
  }

  if (!business.data) {
    return (
      <Screen>
        {business.isError ? (
          <ErrorState
            error={business.error}
            onRetry={() => business.refetch()}
            retrying={business.isFetching}
          />
        ) : (
          <LoadingState />
        )}
      </Screen>
    );
  }

  const pin = business.data.location;
  return (
    <PinPicker businessId={id} initial={pin ? [pin.lng, pin.lat] : null} />
  );
}

function PinPicker({
  businessId,
  initial,
}: {
  businessId: string;
  /** The existing pin, or null when the business has none yet. */
  initial: LngLat | null;
}) {
  const router = useRouter();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const camera = useRef<ComponentRef<typeof Camera>>(null);
  const update = useUpdateBusiness(businessId);
  const [center, setCenter] = useState<LngLat>(initial ?? JAMMU);
  const [locating, setLocating] = useState(false);
  const [locationNote, setLocationNote] = useState<string | null>(null);
  // The you-are-here dot shows once location permission is granted.
  const [canShowMe, setCanShowMe] = useState(false);
  useEffect(() => {
    let current = true;
    void Location.getForegroundPermissionsAsync()
      .then((p) => {
        if (current && p.granted) setCanShowMe(true);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, []);

  const flyTo = (target: LngLat) => {
    camera.current?.setCamera({
      centerCoordinate: target,
      zoomLevel: 16,
      animationDuration: 800,
    });
    setCenter(target);
  };

  // A failed "Use my location" says so once, inline in the panel.
  const locateMe = async () => {
    setLocating(true);
    try {
      const position = await phonePosition();
      if (position) {
        setLocationNote(null);
        setCanShowMe(true);
        flyTo(position);
      } else {
        setLocationNote(
          "Location permission is off. Move the map to your business instead.",
        );
      }
    } catch {
      setLocationNote("Could not get your location. Move the map instead.");
    } finally {
      setLocating(false);
    }
  };

  // No pin yet: start at the phone's location when we can get it.
  const startedFromPhone = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: run once on open
  useEffect(() => {
    if (initial || startedFromPhone.current) return;
    startedFromPhone.current = true;
    void locateMe();
  }, []);

  const save = async () => {
    const location = LatLng.safeParse({ lat: center[1], lng: center[0] });
    if (!location.success) {
      setLocationNote("This spot can't be saved. Move the map and try again.");
      return;
    }
    try {
      await update.mutateAsync({ location: location.data });
      router.back();
    } catch (e) {
      showErrorToast("Could not save the pin", e);
    }
  };

  return (
    <View style={[styles.fill, { backgroundColor: theme.surface }]}>
      <View style={styles.fill}>
        <MapView
          style={styles.fill}
          scaleBarEnabled={false}
          onCameraChanged={(state) => {
            const [lng, lat] = state.properties.center;
            setCenter([lng, lat]);
          }}
        >
          <Camera
            ref={camera}
            defaultSettings={{
              centerCoordinate: initial ?? JAMMU,
              zoomLevel: initial ? 16 : 13,
            }}
          />
          {canShowMe ? <LocationPuck puckBearingEnabled={false} /> : null}
        </MapView>
        {/* The fixed centre pin: its tip marks the saved point. */}
        <View style={styles.pinLayer} pointerEvents="none">
          <View style={styles.pinWrap}>
            <View
              style={[
                styles.pinHead,
                {
                  backgroundColor: theme.action,
                  borderColor: theme.onAction,
                },
              ]}
            />
            <View style={[styles.pinStem, { backgroundColor: theme.action }]} />
          </View>
        </View>
        {/* The map convention: locate is a button on the map. */}
        <View style={styles.fab}>
          <Fab
            icon="my_location"
            accessibilityLabel="Use my location"
            loading={locating}
            onPress={() => void locateMe()}
          />
        </View>
      </View>
      <View
        style={[
          styles.panel,
          {
            paddingBottom: insets.bottom + Spacing.three,
            backgroundColor: theme.surface,
          },
        ]}
      >
        {locationNote ? (
          <View style={styles.note}>
            <Icon name="error" size={20} color="error" />
            <ThemedText type="small" themeColor="error" style={styles.fill}>
              {locationNote}
            </ThemedText>
          </View>
        ) : (
          <ThemedText type="body">
            Move the map until the pin sits on your entrance.
          </ThemedText>
        )}
        <Button
          title="Save pin"
          size="large"
          onPress={save}
          loading={update.isPending}
          needsNetwork
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  pinLayer: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
  // Shift up by its own height so the stem's tip is at the exact centre.
  pinWrap: { alignItems: "center", marginBottom: PIN_SIZE + STEM },
  pinHead: {
    width: PIN_SIZE,
    height: PIN_SIZE,
    borderRadius: Radius.full,
    borderWidth: 3,
  },
  pinStem: { width: 3, height: STEM },
  fab: {
    position: "absolute",
    right: Spacing.three,
    bottom: Spacing.three + Radius.sheet,
  },
  // A sheet over the map's bottom edge (guide §2: 24 top corners).
  panel: {
    marginTop: -Radius.sheet,
    borderTopLeftRadius: Radius.sheet,
    borderTopRightRadius: Radius.sheet,
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.three,
    gap: Spacing.twoHalf,
  },
  note: { flexDirection: "row", alignItems: "flex-start", gap: Spacing.two },
});
