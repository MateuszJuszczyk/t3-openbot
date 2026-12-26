/// <reference path="../t3.d.ts" />
/** OpenBot's own server settings. The author fills a frame from outside, which a mod's page may not, so this one is told by messages. */
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef } from "react";
import { showOpenBotError } from "~/openbot/OpenBotPanel";
import type { OpenBotBridge } from "~/openbot/openbot-api.types";
import { askLong } from "../call";
import { useRenderedAppearance } from "./useTheme";

/** The part of the author's controller that isn't in its public type. */
interface Controller {
  settingsConnection(): { host: unknown; session: unknown; granted: readonly string[]; agents(): readonly unknown[]; request(method: string, path: string, body?: unknown, upload?: unknown): Promise<unknown>; download(id: string): Promise<unknown>; onHostEvent(listener: (event: unknown) => void): () => void; close(): void };
  refreshHosts(): Promise<void>;
  readonly connectorUrl?: string;
  readonly desktop?: { readonly voice?: { getGeminiLiveStatus(...input: any[]): Promise<unknown>; setGeminiLiveKey(...input: any[]): Promise<unknown> } };
}

export function OpenBotSettings({ bridge, page = "server" }: { readonly bridge: OpenBotBridge; readonly page?: "voice" | "server" | "apps" }) {
  const gt = useGT(), navigate = useNavigate(), appearance = useRenderedAppearance(), frameRef = useRef<HTMLIFrameElement>(null);
  const openAgent = useEffectEvent((id: string) => void navigate({ to: "/openbot", search: { kind: "agent", id } }));
  const fail = useEffectEvent((message: string) => showOpenBotError(gt`Could not open OpenBot's settings`, new Error(message)));
  const scheme = useEffectEvent(() => appearance);
  useEffect(() => {
    const frame = frameRef.current, controller = bridge as unknown as Controller;
    if (!frame) return;
    let connection: ReturnType<Controller["settingsConnection"]>;
    try { connection = controller.settingsConnection(); } catch (error) { fail(error instanceof Error ? error.message : String(error)); return; }
    const say = (message: object) => frame.contentWindow?.postMessage(message, "*");
    // The client's lists are live objects, which no message can carry.
    const agents = () => JSON.parse(JSON.stringify(connection.agents())) as unknown[];
    const asked: Record<string, (...input: any[]) => unknown> = {
      request: connection.request,
      download: connection.download,
      account: (request) => askLong("account", request),
      geminiStatus: () => controller.desktop?.voice?.getGeminiLiveStatus() ?? Promise.resolve({ available: false }),
      geminiKey: (input) => controller.desktop?.voice?.setGeminiLiveKey(input) ?? Promise.resolve(null),
    };
    const hear = async ({ source, data }: MessageEvent) => {
      if (source !== frame.contentWindow || typeof data !== "object" || data === null) return;
      if (data.type === "ready") say({ type: "start", page, apiBaseUrl: controller.connectorUrl ?? "http://127.0.0.1:28425", scheme: scheme(), background: getComputedStyle(frame).backgroundColor, host: connection.host, session: connection.session, granted: connection.granted, agents: agents(), stored: Object.fromEntries(Object.entries(localStorage)) });
      if (data.type === "ask" && Object.hasOwn(asked, data.name)) {
        try { say({ type: "answer", id: data.id, value: await asked[data.name]!(...data.input) }); } catch (error) { say({ type: "answer", id: data.id, error: error instanceof Error ? error.message : String(error) }); }
      }
      if (data.type === "agent") openAgent(String(data.id));
      if (data.type === "link") void t3.openLink(String(data.url));
      if (data.type === "changed") void controller.refreshHosts();
      if (data.type === "failed") fail(String(data.message));
      if (data.type === "keep") { if (data.value === null) localStorage.removeItem(data.key); else localStorage.setItem(data.key, data.value); }
    };
    addEventListener("message", hear);
    const stop = connection.onHostEvent((event) => say({ type: "event", event: structuredClone(event), agents: agents() }));
    const file = (name: string) => new URL(name, document.baseURI).href;
    // The frame has this page's rules, so it loads the mod's own files and nothing else.
    frame.srcdoc = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="${file("openbot-settings.css")}"><body><div id="root"></div><script type="module" crossorigin src="${file("settings.js")}"></script></body>`;
    return () => { stop(); connection.close(); removeEventListener("message", hear); };
  }, [bridge, page]);
  useEffect(() => { const frame = frameRef.current; frame?.contentWindow?.postMessage({ type: "scheme", scheme: appearance, background: getComputedStyle(frame).backgroundColor }, "*"); }, [appearance]);
  return <iframe ref={frameRef} title={page === "voice" ? gt`Voice settings` : page === "apps" ? gt`Marketplace apps` : gt`Server settings`} sandbox="allow-scripts allow-forms" className="min-h-0 w-full flex-1 border-0 bg-background" />;
}
