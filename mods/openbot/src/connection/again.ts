import type { Told } from "./share";

/** Tiles, pages and the server part share one connection. When one of them gets it back, the others leave their error too. */
export const tryAgainTogether = (bridge: { getSnapshot(): { readonly status: string }; retry(): Promise<void> }, hear: (listener: (told: readonly Told[]) => void) => () => void) =>
  hear((told) => { if (told.some((one) => "state" in one && one.state.state === "online") && bridge.getSnapshot().status === "failed") void bridge.retry(); });
