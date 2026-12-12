import {
  businessShownWait,
  type CrowdLevel,
  type LatLng,
  type MapBusiness,
  markerStatus,
} from "@qpeer/shared";
import {
  Camera,
  CircleLayer,
  Image,
  Images,
  Logger,
  MapView,
  ShapeSource,
  StyleImport,
  SymbolLayer,
} from "@rnmapbox/maps";
import {
  type ComponentRef,
  type Ref,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { StyleSheet } from "react-native";

import { useIsDark, useTheme } from "@/hooks/use-theme";
import { boundsOf, pinLabel } from "@/lib/place-format";
import {
  MapPill,
  type PillKind,
  pillImageId,
  pillKind,
} from "@/screens/search/map-pill";

/** Mapbox glyph fonts for the cluster counts (the style's own fonts). */
const FONT = ["Open Sans Bold", "Arial Unicode MS Bold"];
/** Points stop clustering above this zoom (street level). */
const CLUSTER_MAX_ZOOM = 14;

const STANDARD_STYLE = "mapbox://styles/mapbox/standard";
/**
 * Room around the places when the map fits them: top, right, bottom, left.
 * Pins stand above their point (about 40 dp tall) and spread half their
 * width (up to about 70 dp) to each side, so the edges keep a whole pill
 * clear of the frame.
 */
const FIT_PADDING = [72, 72, 32, 72];

/**
 * B14 (INC-041): Mapbox reports a failed style load (e.g. offline) with
 * `console.error`, which the dev build shows as a red LogBox bar. The app
 * handles it (`onLoadError` → the map makes way for the list), so these
 * known network failures are logged as warnings instead. Anything else
 * keeps Mapbox's default logging.
 */
const NETWORK_LOAD_ERROR =
  /map load failed|failed to load style|connectivity|network|unable to resolve host|offline/i;
Logger.setLogCallback((log) => {
  if (log.level === "error" && NETWORK_LOAD_ERROR.test(log.message)) {
    console.warn(`[map] ${log.message}`);
    return true;
  }
  return false;
});

export type ResultsMapHandle = {
  /** Moves the camera to a point ("Show my location"). */
  flyTo: (to: LatLng, zoom?: number) => void;
};

type Props = {
  ref?: Ref<ResultsMapHandle>;
  /** The places in the results, one pin each. */
  places: readonly MapBusiness[];
  /** When this changes, the map fits the places again (a new search). */
  fitKey: string;
  /** The time waits are shown at. */
  now: number;
  selectedId: string | null;
  /** A pin was tapped. */
  onSelect: (id: string) => void;
  /** The empty map was tapped. */
  onMapPress: () => void;
  /** The user's position: a green dot. */
  position: LatLng | null;
  /** B14: the map style could not load (offline, Mapbox down). */
  onLoadError?: () => void;
  onLoaded?: () => void;
};

/**
 * The results map (design guide §4.2, `map.html` 3): a calm grey map with
 * one white wait pill per place, the selected one inverted, and the user
 * as a green dot. Pills are React Native views that Mapbox draws as images
 * (one per kind and label) on a clustered source, so many places stay
 * cheap; tapping a cluster zooms into it.
 */
export function ResultsMap({
  ref,
  places,
  fitKey,
  now,
  selectedId,
  onSelect,
  onMapPress,
  position,
  onLoadError,
  onLoaded,
}: Props) {
  const theme = useTheme();
  const dark = useIsDark();
  const camera = useRef<ComponentRef<typeof Camera>>(null);
  const source = useRef<ComponentRef<typeof ShapeSource>>(null);

  useImperativeHandle(
    ref,
    () => ({
      flyTo: (to, zoom) =>
        camera.current?.setCamera({
          centerCoordinate: [to.lng, to.lat],
          zoomLevel: zoom,
          animationDuration: 800,
        }),
    }),
    [],
  );

  // Fit the places of a new search (not on every refresh or selection).
  const latest = useRef({ places, position });
  useEffect(() => {
    latest.current = { places, position };
  });
  const firstFit = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: fits only when the search changes
  useEffect(() => {
    if (firstFit.current) {
      firstFit.current = false;
      return;
    }
    const b = boundsOf(latest.current.places, latest.current.position);
    if (b) camera.current?.fitBounds(b.ne, b.sw, FIT_PADDING, 600);
  }, [fitKey]);
  // The first frame; later fits go through `fitBounds`.
  const [start] = useState(() => boundsOf(places, position));

  // One feature per place; its pill image is chosen by kind and label.
  const { shape, pills } = useMemo(() => {
    const seen = new Map<
      string,
      { kind: PillKind; label: string; level: CrowdLevel | null }
    >();
    const features = places.map((b) => {
      const kind = pillKind(markerStatus(b), b.id === selectedId);
      // Crowd chain: "~32 min wait · Packed" while the crowd is fresh.
      const label = pinLabel(b, now);
      const level = businessShownWait(b, now).level;
      const image = pillImageId(kind, label, level);
      if (!seen.has(image)) seen.set(image, { kind, label, level });
      return {
        type: "Feature" as const,
        id: b.id,
        geometry: {
          type: "Point" as const,
          coordinates: [b.location.lng, b.location.lat],
        },
        properties: { id: b.id, image, selected: b.id === selectedId },
      };
    });
    return {
      shape: { type: "FeatureCollection" as const, features },
      pills: [...seen.entries()],
    };
  }, [places, selectedId, now]);

  const me = useMemo(
    () =>
      position
        ? {
            type: "FeatureCollection" as const,
            features: [
              {
                type: "Feature" as const,
                id: "me",
                geometry: {
                  type: "Point" as const,
                  coordinates: [position.lng, position.lat],
                },
                properties: {},
              },
            ],
          }
        : null,
    [position],
  );

  const pillStyle = useMemo(
    () => ({
      iconImage: ["get", "image"] as const,
      iconAnchor: "bottom" as const,
      iconAllowOverlap: true,
      iconIgnorePlacement: true,
      // Mapbox Standard lights every layer by its light preset; at night that
      // dims our pills, clusters and dot. Emissive 1 keeps them at full colour.
      iconEmissiveStrength: 1,
      // The selected pill is drawn on top of its neighbours.
      symbolSortKey: ["case", ["get", "selected"], 1, 0] as const,
    }),
    [],
  );

  return (
    <MapView
      style={styles.fill}
      // Mapbox Standard (owner, 2026-12-12): a real-looking map like Google
      // Maps instead of the grey Light/Dark data styles. Day or night follows
      // the app theme; other places' POI labels are hidden so QPeer's pins
      // stay the focus.
      styleURL={STANDARD_STYLE}
      scaleBarEnabled={false}
      compassEnabled={false}
      logoPosition={{ bottom: 8, left: 8 }}
      attributionPosition={{ bottom: 8, left: 92 }}
      onPress={onMapPress}
      onMapLoadingError={(e) => {
        // Only a failed style leaves the map blank; tile errors still show
        // the cached map.
        if (!e || e.type === undefined || e.type === "style") {
          console.warn(`[map] load error: ${e?.error ?? "unknown"}`);
          onLoadError?.();
        }
      }}
      onDidFinishLoadingStyle={onLoaded}
    >
      <Camera
        ref={camera}
        defaultSettings={
          start
            ? {
                bounds: {
                  ne: start.ne,
                  sw: start.sw,
                  paddingTop: FIT_PADDING[0],
                  paddingRight: FIT_PADDING[1],
                  paddingBottom: FIT_PADDING[2],
                  paddingLeft: FIT_PADDING[3],
                },
              }
            : undefined
        }
      />
      <StyleImport
        id="basemap"
        existing
        config={{
          lightPreset: dark ? "night" : "day",
          showPointOfInterestLabels: false,
          show3dObjects: false,
        }}
      />
      {me ? (
        <ShapeSource id="me" shape={me}>
          <CircleLayer
            id="me-halo"
            style={{
              circleColor: theme.you,
              circleOpacity: 0.22,
              circleRadius: 16,
              circleEmissiveStrength: 1,
            }}
          />
          <CircleLayer
            id="me-dot"
            style={{
              circleColor: theme.you,
              circleRadius: 8,
              circleStrokeColor: theme.surface,
              circleStrokeWidth: 3,
              circleEmissiveStrength: 1,
            }}
          />
        </ShapeSource>
      ) : null}
      <Images>
        {pills.map(([id, p]) => (
          <Image key={id} name={id}>
            <MapPill kind={p.kind} label={p.label} level={p.level} />
          </Image>
        ))}
      </Images>
      <ShapeSource
        ref={source}
        id="places"
        shape={shape}
        cluster
        clusterRadius={48}
        clusterMaxZoomLevel={CLUSTER_MAX_ZOOM}
        hitbox={{ width: 44, height: 44 }}
        onPress={async (e) => {
          const feature = e.features[0];
          if (!feature) return;
          const props = feature.properties ?? {};
          if (props.cluster) {
            const geometry = feature.geometry;
            if (geometry.type !== "Point") return;
            const [lng, lat] = geometry.coordinates;
            let zoom = CLUSTER_MAX_ZOOM + 1;
            try {
              zoom = await (source.current?.getClusterExpansionZoom(feature) ??
                zoom);
            } catch {
              // Keep the default zoom.
            }
            camera.current?.setCamera({
              centerCoordinate: [lng, lat],
              zoomLevel: zoom,
              animationDuration: 500,
            });
            return;
          }
          if (typeof props.id === "string") onSelect(props.id);
        }}
      >
        <CircleLayer
          id="place-clusters"
          filter={["has", "point_count"]}
          style={{
            circleColor: theme.action,
            circleRadius: ["step", ["get", "point_count"], 18, 10, 22, 50, 28],
            circleStrokeColor: theme.surface,
            circleStrokeWidth: 2,
            circleEmissiveStrength: 1,
          }}
        />
        <SymbolLayer
          id="place-cluster-counts"
          filter={["has", "point_count"]}
          style={{
            textField: ["get", "point_count_abbreviated"],
            textFont: FONT,
            textSize: 14,
            textColor: theme.onAction,
            textEmissiveStrength: 1,
            textAllowOverlap: true,
            textIgnorePlacement: true,
          }}
        />
        <SymbolLayer
          id="place-pills"
          filter={["!", ["has", "point_count"]]}
          style={pillStyle}
        />
      </ShapeSource>
    </MapView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
