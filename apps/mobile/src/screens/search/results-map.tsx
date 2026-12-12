import {
  businessShownWait,
  type CrowdLevel,
  type LatLng,
  MAP_MIN_TAP,
  type MapBusiness,
  type MapTap,
  markerStatus,
  pickMapTap,
  pillSortKey,
  tapRect,
} from "@qpeer/shared";
import {
  Camera,
  CircleLayer,
  type CircleLayerStyle,
  Image,
  Images,
  Logger,
  MapView,
  type ScreenPointPayload,
  ShapeSource,
  StyleImport,
  SymbolLayer,
  type SymbolLayerStyle,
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

import { Colors, Spacing } from "@/constants/theme";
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
/**
 * The smallest cluster bubble's radius: with its 2 dp ring it is 44 dp
 * across, the minimum tap target.
 */
const CLUSTER_RADIUS = MAP_MIN_TAP / 2 - 2;

const STANDARD_STYLE = "mapbox://styles/mapbox/standard";
/**
 * Room around the places when the map fits them: top, right, bottom, left.
 * Pins stand above their point (about 40 dp tall) and spread half their
 * width (up to about 70 dp) to each side, so the edges keep a whole pill
 * clear of the frame. The bottom keeps the points above the Mapbox logo row.
 */
const FIT_PADDING = [72, 72, 48, 72];
/** The Mapbox logo and attribution sit this far in from the bottom-left corner. */
const ORNAMENT_INSET = Spacing.twoHalf;
/** The Mapbox logo's width; the attribution button sits right after it. */
const LOGO_WIDTH = 84;

/** The layers a tap can hit. */
const LAYER = {
  dots: "place-dots",
  pills: "place-pills",
  clusters: "place-clusters",
  selectedPill: "selected-place-pill",
} as const;
/** A pill is 30 dp tall; a tap this far above or below it still counts (44 dp). */
const PILL_SLACK = (MAP_MIN_TAP - 30) / 2;
const DOT_RADIUS = 4;
const DOT_RING = 2;
/** Half the box searched for a dot, so a dot is a 44 dp target. */
const DOT_REACH = MAP_MIN_TAP / 2 - (DOT_RADIUS + DOT_RING);
/** A tap this close to a dot means that dot's place, even over a pill. */
const DOT_TIGHT = 10;

/**
 * Wait pills (bug 2): close pills no longer cover each other. Mapbox hides
 * the one with the higher sort key (`pillSortKey`: shortest wait wins, then
 * unknown, paused, closed); the hidden place keeps its dot, which can be
 * tapped, and its row in the list. Emissive 1: Mapbox Standard lights every
 * layer by its light preset, which at night dims our pills, clusters and
 * dots; emissive keeps them at full colour.
 */
const PILL_STYLE: SymbolLayerStyle = {
  iconImage: ["get", "image"],
  iconAnchor: "bottom",
  iconAllowOverlap: false,
  iconIgnorePlacement: false,
  iconEmissiveStrength: 1,
  symbolSortKey: ["get", "sort"],
};
/** The selected pill always shows and pushes overlapping pills away. */
const SELECTED_PILL_STYLE: SymbolLayerStyle = {
  ...PILL_STYLE,
  iconAllowOverlap: true,
};
/**
 * A small ink dot on every place, under its pill's tail. When the pill is
 * hidden by a closer one the dot still marks (and taps) the place. Light
 * theme colours in both themes, like the pills.
 */
const DOT_STYLE: CircleLayerStyle = {
  circleColor: Colors.light.action,
  circleRadius: DOT_RADIUS,
  circleStrokeColor: Colors.light.surface,
  circleStrokeWidth: DOT_RING,
  circleEmissiveStrength: 1,
};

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
 * cheap; tapping a cluster zooms into it. Close pills do not overlap: the
 * shorter wait shows and the other place keeps a dot. The selected pill
 * never clusters and always shows.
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
  const mapView = useRef<ComponentRef<typeof MapView>>(null);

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

  // One feature per place; its pill image is chosen by kind and label. The
  // selected place goes in a source of its own that never clusters, so its
  // pill always shows.
  const { shape, selectedShape, pills } = useMemo(() => {
    const seen = new Map<
      string,
      { kind: PillKind; label: string; level: CrowdLevel | null }
    >();
    const features = places.map((b) => {
      const status = markerStatus(b);
      const selected = b.id === selectedId;
      const kind = pillKind(status, selected);
      // Crowd chain: "~32 min wait · Packed" while the crowd is fresh.
      const label = pinLabel(b, now);
      const shown = businessShownWait(b, now);
      const image = pillImageId(kind, label, shown.level);
      if (!seen.has(image))
        seen.set(image, { kind, label, level: shown.level });
      return {
        type: "Feature" as const,
        id: b.id,
        geometry: {
          type: "Point" as const,
          coordinates: [b.location.lng, b.location.lat],
        },
        properties: {
          id: b.id,
          image,
          selected,
          sort: pillSortKey(status, shown.shownWaitMin, selected),
        },
      };
    });
    return {
      shape: {
        type: "FeatureCollection" as const,
        features: features.filter((f) => !f.properties.selected),
      },
      selectedShape: {
        type: "FeatureCollection" as const,
        features: features.filter((f) => f.properties.selected),
      },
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

  // A tap is matched against what Mapbox drew (bug 3: the old 44 × 44
  // hitbox around the tap caught a pill's bottom edge when the tap was on a
  // cluster just below it). `pickMapTap` says which target wins.
  const onPress = async (
    e: GeoJSON.Feature<GeoJSON.Point, ScreenPointPayload>,
  ) => {
    const { screenPointX: x, screenPointY: y } = e.properties;
    let tap: MapTap<GeoJSON.Feature> | null = null;
    const view = mapView.current;
    if (view) {
      try {
        const [exact, nearPills, nearDots, tightDots] = await Promise.all([
          view.queryRenderedFeaturesAtPoint(
            [x, y],
            [],
            [LAYER.selectedPill, LAYER.clusters, LAYER.pills],
          ),
          view.queryRenderedFeaturesInRect(
            tapRect(x, y, 1, PILL_SLACK),
            [],
            [LAYER.selectedPill, LAYER.pills],
          ),
          view.queryRenderedFeaturesInRect(
            tapRect(x, y, DOT_REACH, DOT_REACH),
            [],
            [LAYER.dots],
          ),
          view.queryRenderedFeaturesInRect(
            tapRect(x, y, DOT_TIGHT, DOT_TIGHT),
            [],
            [LAYER.dots],
          ),
        ]);
        tap = pickMapTap({
          exact: exact?.features ?? [],
          nearPills: nearPills?.features ?? [],
          nearDots: nearDots?.features ?? [],
          tightDots: tightDots?.features ?? [],
        });
      } catch {
        // A failed query counts as a tap on the empty map.
      }
    }
    if (!tap) {
      onMapPress();
      return;
    }
    if (tap.kind === "place") {
      onSelect(tap.id);
      return;
    }
    const geometry = tap.feature.geometry;
    if (geometry.type !== "Point") return;
    const [lng, lat] = geometry.coordinates;
    let zoom = CLUSTER_MAX_ZOOM + 1;
    try {
      zoom = await (source.current?.getClusterExpansionZoom(tap.feature) ??
        zoom);
    } catch {
      // Keep the default zoom.
    }
    camera.current?.setCamera({
      centerCoordinate: [lng, lat],
      zoomLevel: zoom,
      animationDuration: 500,
    });
  };

  return (
    <MapView
      ref={mapView}
      style={styles.fill}
      // Mapbox Standard (owner, 2026-12-12): a real-looking map like Google
      // Maps instead of the grey Light/Dark data styles. Day or night follows
      // the app theme; other places' POI labels are hidden so QPeer's pins
      // stay the focus.
      styleURL={STANDARD_STYLE}
      scaleBarEnabled={false}
      compassEnabled={false}
      // Bottom-left with the same 12 dp corner inset as the locate button at
      // bottom-right; `FIT_PADDING` keeps the places' pins above this row.
      logoPosition={{ bottom: ORNAMENT_INSET, left: ORNAMENT_INSET }}
      attributionPosition={{
        bottom: ORNAMENT_INSET,
        left: ORNAMENT_INSET + LOGO_WIDTH,
      }}
      onPress={onPress}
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
      {/* Layers stack in this order, bottom to top: dots, pills, clusters,
          the selected pill. Mapbox places symbols top layer first, and a
          placed symbol hides a later one that would overlap it. Taps are
          handled by the MapView (`onPress`). */}
      <ShapeSource
        ref={source}
        id="places"
        shape={shape}
        cluster
        clusterRadius={48}
        clusterMaxZoomLevel={CLUSTER_MAX_ZOOM}
      >
        <CircleLayer
          id={LAYER.dots}
          filter={["!", ["has", "point_count"]]}
          style={DOT_STYLE}
        />
        <SymbolLayer
          id={LAYER.pills}
          filter={["!", ["has", "point_count"]]}
          style={PILL_STYLE}
        />
        <CircleLayer
          id={LAYER.clusters}
          filter={["has", "point_count"]}
          style={{
            circleColor: theme.action,
            circleRadius: [
              "step",
              ["get", "point_count"],
              CLUSTER_RADIUS,
              10,
              24,
              50,
              30,
            ],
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
            // The count claims about its bubble, so pills keep off it.
            textIgnorePlacement: false,
            textPadding: CLUSTER_RADIUS - 8,
          }}
        />
      </ShapeSource>
      <ShapeSource id="selected-place" shape={selectedShape}>
        <CircleLayer id="selected-place-dot" style={DOT_STYLE} />
        <SymbolLayer id={LAYER.selectedPill} style={SELECTED_PILL_STYLE} />
      </ShapeSource>
    </MapView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
