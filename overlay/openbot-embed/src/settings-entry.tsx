import { formatLocale, loadLocale, localeDirection, resolveLocale } from "@openbot/i18n";
import { Toaster } from "@openbot/ui";
import { TextProvider } from "@openbot/ui/text";
import { useStorageArea } from "@openbot-ext/extension-storage";
import { LayoutProvider } from "@openbot-renderer/layout";
import { PlatformProvider } from "@openbot-renderer/platform";
import { render } from "@solidjs/web";
import { Match, Switch } from "solid-js";

import { AppsPage } from "./AppsPage";
import { createLocalStorageArea, installChromeShim } from "./chrome-shim";
import { connectorVoice } from "./connector-voice";
import { platform, ServerSettingsPage, VoiceSettingsPage } from "./SettingsPages";
import "./settings.css";
import { createSettingsHost, type SettingsConnection } from "./settings-host";

/** Runs inside a frame of its own, so OpenBot's menus and dialogs behave as on its own page. */
export interface SettingsFrame {
  readonly page: "voice" | "server" | "apps";
  readonly apiBaseUrl: string;
  readonly colorScheme: "light" | "dark";
  readonly connection: SettingsConnection;
  readonly voiceHost: () => Record<string, unknown>;
  readonly onOpenAgent: (agentId: string) => void;
  readonly onOpenLink: (url: string) => void;
  readonly onServerChanged: () => void;
  readonly onFailed: (message: string) => void;
}

const frame = (globalThis as unknown as { __t3OpenBotSettings: SettingsFrame }).__t3OpenBotSettings;

export function setColorScheme(scheme: "light" | "dark"): void {
  const root = document.documentElement;
  if (scheme === "light") root.setAttribute("data-openbot-color-scheme", "light");
  else root.removeAttribute("data-openbot-color-scheme");
}

async function start(): Promise<void> {
  const storage = createLocalStorageArea();
  installChromeShim(storage);
  useStorageArea(storage);
  const locale = resolveLocale("system", navigator.language);
  document.documentElement.lang = locale;
  document.documentElement.dir = localeDirection(locale);
  setColorScheme(frame.colorScheme);
  await loadLocale(locale).catch(() => undefined);
  (globalThis as { __t3OpenBotDesktop?: unknown }).__t3OpenBotDesktop = {
    voice: { ...frame.voiceHost(), ...connectorVoice(frame.apiBaseUrl) },
  };
  const host = await createSettingsHost(frame.connection);
  const props = {
    apiBaseUrl: frame.apiBaseUrl,
    connection: frame.connection,
    host,
    onOpenAgent: frame.onOpenAgent,
    onOpenLink: frame.onOpenLink,
    onServerChanged: frame.onServerChanged,
  };
  const root = document.getElementById("root");
  if (!root) return;
  render(
    () => (
      <TextProvider locale={locale} formatLocale={formatLocale("system", navigator.language)}>
        <PlatformProvider
          appInfo={{ name: "OpenBot", version: "web", platform: platform(), variant: "production" }}
        >
          <LayoutProvider>
            <main class="t3-settings" data-page={frame.page}>
              <Switch fallback={<ServerSettingsPage {...props} />}>
                <Match when={frame.page === "voice"}>
                  <VoiceSettingsPage {...props} />
                </Match>
                <Match when={frame.page === "apps"}>
                  <AppsPage {...props} />
                </Match>
              </Switch>
            </main>
          </LayoutProvider>
        </PlatformProvider>
        <Toaster />
      </TextProvider>
    ),
    root,
  );
}

(globalThis as { __t3OpenBotScheme?: unknown }).__t3OpenBotScheme = setColorScheme;
start().catch((error: unknown) =>
  frame.onFailed(error instanceof Error ? error.message : "The settings did not open."),
);
