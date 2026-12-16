import type { ConfigContext, ExpoConfig } from "expo/config";

// React Native Firebase pods. With static frameworks (iOS, future) every RNFB
// module in use must be linked statically.
const RNFB_IOS_PODS = ["RNFBApp", "RNFBAuth"];

const EAS_PROJECT_ID = "e7efb464-0b19-46a2-a074-768f3f99f5a3";

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "QPeer",
  slug: "qpeer",
  version: "1.0.1",
  orientation: "portrait",
  icon: "./assets/images/icon.png",
  scheme: "qpeer",
  userInterfaceStyle: "automatic",
  // Pilot part 2: over-the-air JS updates (expo-updates + EAS Update). An
  // update reaches only builds with the same runtime version, which here is
  // `version` above: bump it with every native change (new native module,
  // plugin or permission, Expo SDK) and make a new build, or old APKs would
  // get JS they cannot run. Not `fingerprint`: its hash covers this config,
  // which reads the GOOGLE_SERVICES_JSON path from the environment, so it
  // can differ between the EAS builder and `eas update` on a PC and an
  // update would silently match no APK. One explicit number is easier to
  // reason about for a sideloaded pilot.
  runtimeVersion: { policy: "appVersion" },
  updates: {
    url: `https://u.expo.dev/${EAS_PROJECT_ID}`,
    // Check at every launch, but never wait for the network: the app starts
    // at once with the update it has, downloads a new one in the background
    // and runs it from the next cold start (Profile offers "Restart").
    checkAutomatically: "ON_LOAD",
    fallbackToCacheTimeout: 0,
  },
  ios: {
    icon: "./assets/expo.icon",
  },
  android: {
    package: "com.qpeer.app",
    // EAS cloud builds provide a file env var with this name; locally the
    // gitignored file next to this config is used.
    googleServicesFile:
      process.env.GOOGLE_SERVICES_JSON ?? "./google-services.json",
    adaptiveIcon: {
      // White behind the three-people mark (owner's icon, 2026-12-02); the
      // foreground is scaled to 75% so it stays inside the launcher's mask.
      backgroundColor: "#FFFFFF",
      foregroundImage: "./assets/images/android-icon-foreground.png",
      backgroundImage: "./assets/images/android-icon-background.png",
      monochromeImage: "./assets/images/android-icon-monochrome.png",
    },
    predictiveBackGestureEnabled: false,
    // Step 6: a short tick on each rating star (RN Vibration; no prompt).
    // Native config: needs a rebuild.
    permissions: ["android.permission.VIBRATE"],
  },
  web: {
    output: "static",
    favicon: "./assets/images/favicon.png",
  },
  plugins: [
    "expo-router",
    [
      "expo-splash-screen",
      {
        // The theme's `surface` (src/constants/theme.ts), light and dark, so
        // the splash hands over to the first screen without a colour flash.
        // Native config: needs a rebuild.
        backgroundColor: "#FFFFFF",
        image: "./assets/images/splash-icon.png",
        imageWidth: 140,
        dark: {
          backgroundColor: "#0F1011",
          // Same mark with the ink figure turned light so it shows on dark.
          image: "./assets/images/splash-icon-dark.png",
        },
      },
    ],
    // iOS only: use CocoaPods instead of SPM so static frameworks work.
    ["@react-native-firebase/app", { ios: { disableSPM: true } }],
    "@react-native-firebase/auth",
    // No options: the Firebase variant reads google-services.json.
    "@react-native-google-signin/google-signin",
    [
      "expo-build-properties",
      {
        // Android: RNFB 26 needs minSdk 23; Expo SDK 57 defaults are higher.
        // Real phones only: dropping the x86/x86_64 (emulator) native libs
        // roughly halves the APK (INC-073).
        android: {
          buildArchs: ["armeabi-v7a", "arm64-v8a"],
        },
        ios: {
          useFrameworks: "static",
          forceStaticLinking: RNFB_IOS_PODS,
        },
      },
    ],
    "@rnmapbox/maps",
    [
      "expo-location",
      {
        locationWhenInUsePermission:
          "QPeer checks you are near the business when you join its queue.",
      },
    ],
    [
      "expo-camera",
      {
        cameraPermission: "QPeer uses the camera to scan queue QR codes.",
        microphonePermission: false,
        recordAudioAndroid: false,
      },
    ],
    // Small status-bar/shade icon: white three-people mark on transparent
    // (Android uses only its alpha); tinted with the `you` green.
    [
      "expo-notifications",
      {
        icon: "./assets/images/notification-icon.png",
        color: "#0A7D4F",
      },
    ],
    // Save the queue QR code to the gallery (write only; photos only).
    [
      "expo-media-library",
      {
        photosPermission: "QPeer saves the queue QR code to your photos.",
        savePhotosPermission: "QPeer saves the queue QR code to your photos.",
        isAccessMediaLocationEnabled: false,
        granularPermissions: ["photo"],
      },
    ],
    "expo-dev-client",
    // Bluetooth gate stage 2: our own beacon module (modules/qpeer-beacon).
    // Adds the Bluetooth advertise permissions and the connectedDevice
    // foreground service. Native config: needs a rebuild.
    "./modules/qpeer-beacon/app.plugin.js",
    // Mukta, the one face (design guide §2): only the weights in use. On
    // Android the file name is the family name (`Mukta_400Regular`, …), the
    // same keys `useFonts` uses in the root layout.
    [
      "expo-font",
      {
        fonts: [
          "@expo-google-fonts/mukta/400Regular/Mukta_400Regular.ttf",
          "@expo-google-fonts/mukta/600SemiBold/Mukta_600SemiBold.ttf",
          "@expo-google-fonts/mukta/800ExtraBold/Mukta_800ExtraBold.ttf",
        ],
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
  extra: {
    router: {},
    eas: {
      projectId: EAS_PROJECT_ID,
    },
  },
  owner: "sraban",
});
