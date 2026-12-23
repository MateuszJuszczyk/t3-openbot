import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef } from "react";

import { useRenderedAppearance } from "../hooks/useTheme";
import { loadOpenBotEmbed } from "./loadOpenBotEmbed";
import { showOpenBotError } from "./OpenBotPanel";
import type { OpenBotBridge, OpenBotMountedView } from "./openbot-api.types";

/** OpenBot's own voice conversation over the top of the bot's chat. Leaving the chat ends it. */
export function OpenBotVoice({
  bridge,
  agentId,
  onEnd,
}: {
  readonly bridge: OpenBotBridge;
  readonly agentId: string;
  readonly onEnd: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const appearance = useRenderedAppearance();
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<OpenBotMountedView | null>(null);
  const end = useEffectEvent(onEnd);
  const openSettings = useEffectEvent(
    () => void navigate({ to: "/openbot", search: { view: "settings", id: "voice" } }),
  );
  const fail = useEffectEvent((error: unknown) => {
    showOpenBotError(gt`Could not start the voice conversation`, error);
    onEnd();
  });
  const scheme = useEffectEvent(() => appearance);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts OpenBot's Solid conversation, which holds the microphone until it is disposed
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    const shadowRoot = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    void loadOpenBotEmbed().then(
      (embed) => {
        if (disposed) return;
        viewRef.current = embed.mountOpenBotVoice(shadowRoot, {
          bridge,
          agentId,
          colorScheme: scheme(),
          onOpenSettings: () => openSettings(),
          onEnd: () => end(),
        });
      },
      (error: unknown) => fail(error),
    );
    return () => {
      disposed = true;
      viewRef.current?.dispose();
      viewRef.current = null;
    };
  }, [bridge, agentId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- passes the theme on to OpenBot's shadow root
  useEffect(() => viewRef.current?.setColorScheme(appearance), [appearance]);

  return <div ref={hostRef} className="pointer-events-none absolute inset-x-0 top-0 z-10" />;
}
