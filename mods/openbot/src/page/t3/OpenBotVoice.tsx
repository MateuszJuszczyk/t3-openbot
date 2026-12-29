/// <reference path="../t3.d.ts" />
/** Voice conversations need OpenBot's connector voice service, which the mod doesn't include. */
import { useEffect } from "react";
import { showOpenBotError } from "~/openbot/OpenBotPanel";

export function OpenBotVoice({ onEnd }: { readonly bridge: unknown; readonly agentId: string; readonly onEnd: () => void }) {
  useEffect(() => {
    showOpenBotError("Voice isn't in the t3-forge mod yet", new Error("Speech recognition and reply voices need OpenBot's connector, which the mod does not run."));
    onEnd();
  }, []);
  return null;
}
