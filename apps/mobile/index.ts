// The app's entry (package.json `main`). The background task must be defined
// before a headless start ends its first run, so it comes before the router,
// which loads the screens only when there is one.
import "./src/lib/ble-task";
import "expo-router/entry";
