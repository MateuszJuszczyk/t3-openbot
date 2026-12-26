/** T3 Code's `useTheme` for a page in a mod: the theme is T3 Code's, and nothing here changes it. */
import { useSyncExternalStore } from "react";
import { read, subscribe } from "../theme";

export const useRenderedAppearance = () => useSyncExternalStore(subscribe, read);
export const getRenderedAppearance = read;
export const subscribeRenderedAppearance = subscribe;
export const getThemeSnapshot = () => ({ theme: "system", resolvedTheme: read(), systemDark: read() === "dark", followSystem: true, appearanceMode: "system", themeHalves: null });
const nothing = () => undefined, refuse = () => false;
export function useTheme() {
  const resolvedTheme = useRenderedAppearance();
  return { theme: "system", resolvedTheme, renderedAppearance: resolvedTheme, setTheme: refuse, setAppearanceMode: refuse, appearanceMode: "system", themeHalves: null };
}
export { refuse as setTheme, refuse as setAppearanceMode, nothing as refreshTheme, nothing as syncBrowserChromeTheme, nothing as readThemeHalves };
export const readThemeHalvesRaw = () => ({}), readThemePreference = () => "system", readAppearanceModePreference = () => "system";
