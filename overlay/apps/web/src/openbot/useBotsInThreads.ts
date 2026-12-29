import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent } from "react";

import { environmentCatalog } from "../connection/catalog";
import { toastManager } from "../components/ui/toast";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useUpdateEnvironmentSettings } from "../hooks/useSettings";
import { randomUUID } from "../lib/utils";
import { localEnvironmentIdAtom } from "../state/primaryEnvironment";
import { serverEnvironment } from "../state/server";
import { openBotConnectorUrl, useOpenBotBridge, useOpenBotSelector } from "./OpenBotProvider";
import type { OpenBotSnapshot } from "./openbot-api.types";
import { type OpenBotMention, openBotMentions, openBotMentionsAtom } from "./openBotMentions";
import { linkBotRelay } from "./openBotRelay";

const TOKEN_KEY = "t3-openbot:relay-token";
/** Set once the person turned the bots in threads off, so they stay off. */
const OFF_KEY = "t3-openbot:relay-off";
const SERVER_NAME = "openbot";
const mcpUrl = () => `${openBotConnectorUrl()}/mcp`;
const NO_SETTINGS = Atom.make(null);

/**
 * Machines whose agents have the `openbot` MCP server. Each one reaches OpenBot through its own
 * connector, so its address and token do not matter here.
 */
const machinesWithBotsAtom = Atom.make((get) =>
  [...get(environmentCatalog.catalogValueAtom).entries.keys()].filter((environmentId) => {
    const server = get(serverEnvironment.settingsValueAtom(environmentId))?.mcpServers[SERVER_NAME];
    return server?.enabled === true && server.transport.type === "http";
  }),
).pipe(Atom.withLabel("openbot-machines-with-bots"));

function useRelay() {
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  const [token, setToken] = useLocalStorage(TOKEN_KEY, "", Schema.String);
  const registered = useAtomValue(
    environmentId === null ? NO_SETTINGS : serverEnvironment.settingsValueAtom(environmentId),
    (settings) => {
      if (!settings) return "unknown";
      const server = settings.mcpServers[SERVER_NAME];
      return server?.transport.type === "http" && server.transport.url === mcpUrl()
        ? server.enabled
          ? "on"
          : "off"
        : server
          ? "other"
          : "none";
    },
  );
  return { environmentId, token, setToken, registered, enabled: registered === "on" && !!token };
}

/** The switch that lets agents in this computer's T3 Code threads hand work to OpenBot bots. */
export function useBotsInThreads() {
  const gt = useGT();
  const { environmentId, setToken, registered, enabled } = useRelay();
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const [off, setOff] = useLocalStorage(OFF_KEY, false, Schema.Boolean);
  return {
    /** False when T3 Code has no local machine, whose agents alone can reach the connector. */
    available: environmentId !== null && registered !== "other" && registered !== "unknown",
    enabled,
    /** Nobody has turned it on or off yet. */
    untouched: environmentId !== null && registered === "none" && !off,
    setEnabled(next: boolean) {
      setOff(!next);
      if (!next) {
        updateSettings({ mcpServers: { [SERVER_NAME]: null } });
        setToken("");
        return;
      }
      const token = `${randomUUID()}${randomUUID()}`.replaceAll("-", "");
      setToken(token);
      updateSettings(
        {
          mcpServers: {
            [SERVER_NAME]: {
              enabled: true,
              transport: {
                type: "http",
                url: mcpUrl(),
                headers: [{ name: "Authorization", value: `Bearer ${token}`, sensitive: true }],
              },
            },
          },
        },
        {
          onFailed: () => setToken(""),
          onSaved: () =>
            toastManager.add({
              type: "success",
              title: gt`Bots are in the @ list`,
              description: gt`Type @ in a thread on this computer. In a thread you already started, send /clear first so its agent sees them.`,
            }),
        },
      );
    },
  };
}

const sameBots = (left: readonly OpenBotMention[], right: readonly OpenBotMention[]) =>
  left.length === right.length &&
  left.every(({ agent, slug }, index) => {
    const other = right[index]!;
    return (
      slug === other.slug &&
      agent.id === other.agent.id &&
      agent.title === other.agent.title &&
      agent.avatarUrl === other.agent.avatarUrl
    );
  });

const selectThreadLinkState = (snapshot: OpenBotSnapshot) => ({
  status: snapshot.status,
  agents: snapshot.agents,
});

const sameThreadLinkState = (
  left: { readonly status: OpenBotSnapshot["status"]; readonly agents: OpenBotSnapshot["agents"] },
  right: { readonly status: OpenBotSnapshot["status"]; readonly agents: OpenBotSnapshot["agents"] },
) => left.status === right.status && left.agents === right.agents;

const sameIds = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((id, index) => id === right[index]);

/** Answers agents' calls and feeds the composer's `@` list while the app is open. */
export function OpenBotThreadLink() {
  const bridge = useOpenBotBridge();
  const { status, agents } = useOpenBotSelector(selectThreadLinkState, sameThreadLinkState);
  const { environmentId, token, enabled } = useRelay();
  const { untouched, setEnabled } = useBotsInThreads();
  const turnOn = useEffectEvent(() => setEnabled(true));
  const setMentions = useAtomSet(openBotMentionsAtom);
  const machines = useAtomValue(machinesWithBotsAtom);

  const ready = untouched && status === "ready";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the bots with the local T3 Code server the first time OpenBot is connected
  useEffect(() => {
    if (ready) queueMicrotask(turnOn);
  }, [ready]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the connector's event stream open while bots can be asked from threads
  useEffect(() => {
    if (!enabled || !bridge) return;
    return linkBotRelay(openBotConnectorUrl(), token, bridge);
  }, [enabled, bridge, token]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes OpenBot's external bot list to T3 Code's composer
  useEffect(() => {
    const bots = openBotMentions(agents);
    // This window answers for its own machine, so that one also needs the window's token.
    const environmentIds =
      status === "ready" ? machines.filter((id) => id !== environmentId || enabled) : [];
    setMentions((current) =>
      sameIds(current.environmentIds, environmentIds) && sameBots(current.bots, bots)
        ? current
        : { environmentIds, bots },
    );
  }, [agents, status, machines, environmentId, enabled, setMentions]);
  return null;
}
