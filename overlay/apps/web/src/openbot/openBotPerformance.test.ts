import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";

describe("refurnish single-click & unmount regression checks", () => {
  const candidates = [
    resolve(import.meta.dirname, "../../../../../refurnish/addon.tsx"),
    resolve(import.meta.dirname, "../../../../refurnish/addon.tsx"),
  ];
  const addonSource = (() => {
    for (const candidate of candidates) {
      try {
        return readFileSync(candidate, "utf8");
      } catch {
        /* try next */
      }
    }
    return null;
  })();

  it.skipIf(addonSource === null)(
    "does not key Guard by JSON.stringify(search) so switching bots never unmounts OpenBotWorkspaceView",
    () => {
      expect(addonSource).not.toContain("key={JSON.stringify(search)}");
      expect(addonSource).toContain("resetKey=");
      expect(addonSource).toContain("getDerivedStateFromProps");
    },
  );
});
