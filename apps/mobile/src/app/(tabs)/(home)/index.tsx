import { Redirect } from "expo-router";

import { useAppMode } from "@/lib/mode";
import { HomeScreen } from "@/screens/home/home-screen";

/** Customer Home: search first (design guide §4.2). */
export default function HomeTab() {
  const { mode } = useAppMode();
  // Opened in Business mode (e.g. at launch): go to the business home.
  if (mode === "business") return <Redirect href="/business" />;
  return <HomeScreen />;
}
