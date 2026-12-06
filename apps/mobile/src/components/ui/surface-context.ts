import { createContext } from "react";

import type { ThemeColor } from "@/constants/theme";

/**
 * The colour the content sits on: `surface` on screens, `surfaceLow` in
 * sheets. Parts that paint over a border with the background colour (the
 * outlined field's label) read it, so they match their container.
 */
export const SurfaceContext = createContext<ThemeColor>("surface");
