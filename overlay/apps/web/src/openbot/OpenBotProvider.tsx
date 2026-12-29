import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { msg } from "gt-react";

import type { OpenBotBridge, OpenBotSnapshot } from "./openbot-api.types";

import { loadOpenBotEmbed } from "./loadOpenBotEmbed";

const OPENBOT_API_PROXY = "http://127.0.0.1:28425";

/** The connector on this computer, at the address the embed uses too. */
export function openBotConnectorUrl(): string {
  ensureOpenBotApiGlobal();
  return (globalThis as { __T3_OPENBOT_API_URL__?: string }).__T3_OPENBOT_API_URL__!;
}

function ensureOpenBotApiGlobal(): void {
  (globalThis as { __T3_OPENBOT_API_URL__?: string }).__T3_OPENBOT_API_URL__ ??= OPENBOT_API_PROXY;
}

interface OpenBotContextValue {
  readonly bridge: OpenBotBridge | null;
  readonly loadError: string | null;
  readonly loading: boolean;
}

const OpenBotContext = createContext<OpenBotContextValue>({
  bridge: null,
  loadError: null,
  loading: true,
});

let embedModule: Awaited<ReturnType<typeof loadOpenBotEmbed>> | null = null;

async function loadEmbedModule() {
  if (embedModule) return embedModule;
  embedModule = await loadOpenBotEmbed();
  return embedModule;
}

const LOADING_SNAPSHOT: OpenBotSnapshot = {
  status: "loading",
  error: null,
  offline: false,
  userEmail: null,
  login: { status: "loading" },
  hosts: [],
  activeHostId: null,
  activeHostName: null,
  folders: [],
  agents: [],
  channels: [],
  models: [],
  activeChat: null,
  activeChannel: null,
  pendingPrompts: [],
  pendingApprovals: [],
  pendingTakeovers: [],
  capabilities: null,
  changes: {
    routines: 0,
    memories: 0,
    skills: 0,
    files: 0,
    browser: 0,
    queue: 0,
    pins: 0,
    workflows: 0,
    dashboard: 0,
    email: 0,
  },
  totalUnread: 0,
  activeView: { kind: "sign-in" },
};

let cachedLoadError: string | null = null;
let cachedLoadErrorSnapshot: OpenBotSnapshot | null = null;

function loadErrorSnapshot(error: string): OpenBotSnapshot {
  if (cachedLoadError === error && cachedLoadErrorSnapshot) return cachedLoadErrorSnapshot;
  cachedLoadError = error;
  cachedLoadErrorSnapshot = { ...LOADING_SNAPSHOT, status: "failed", error };
  return cachedLoadErrorSnapshot;
}

export function OpenBotProvider({
  children,
  bridge: providedBridge,
}: {
  readonly children: ReactNode;
  readonly bridge?: OpenBotBridge;
}) {
  const [bridge, setBridge] = useState<OpenBotBridge | null>(providedBridge ?? null);
  const [loading, setLoading] = useState(!providedBridge);
  const [loadError, setLoadError] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the OpenBot embed bundle once at app startup
  useEffect(() => {
    if (providedBridge) {
      setBridge(providedBridge);
      setLoading(false);
      setLoadError(null);
      return;
    }
    let disposed = false;
    let activeBridge: OpenBotBridge | null = null;
    void (async () => {
      try {
        ensureOpenBotApiGlobal();
        const mod = await loadEmbedModule();
        if (disposed) return;
        const nextBridge = mod.createOpenBotBridge();
        activeBridge = nextBridge;
        // Published before it connects, so the sidebar can show each step.
        setBridge(nextBridge);
        setLoading(false);
        setLoadError(null);
        await nextBridge.start();
      } catch (error) {
        if (!disposed) {
          setLoading(false);
          setLoadError(
            error instanceof Error ? error.message : msg("OpenBot embed failed to load"),
          );
        }
      }
    })();
    return () => {
      disposed = true;
      if (activeBridge) activeBridge.dispose();
    };
  }, [providedBridge]);

  const contextValue: OpenBotContextValue = {
    bridge,
    loadError,
    loading,
  };

  return <OpenBotContext.Provider value={contextValue}>{children}</OpenBotContext.Provider>;
}

export function useOpenBot(): OpenBotContextValue {
  return useContext(OpenBotContext);
}

export function useOpenBotSnapshot(): OpenBotSnapshot {
  const { bridge, loading, loadError } = useOpenBot();
  const subscribe = useCallback(
    (listener: () => void) => (bridge ? bridge.subscribe(listener) : () => undefined),
    [bridge],
  );
  return useSyncExternalStore(
    subscribe,
    () => {
      if (loadError) return loadErrorSnapshot(loadError);
      if (loading || !bridge) return LOADING_SNAPSHOT;
      return bridge.getSnapshot();
    },
    () => LOADING_SNAPSHOT,
  );
}

/**
 * Subscribes only to the selected slice of `OpenBotSnapshot`.
 * Components using this do not re-render when unrelated slices (such as `activeChat` deltas) change.
 */
export function useOpenBotSelector<T>(
  select: (snapshot: OpenBotSnapshot) => T,
  isEqual: (left: T, right: T) => boolean = Object.is,
): T {
  const { bridge, loading, loadError } = useOpenBot();
  const subscribe = useCallback(
    (listener: () => void) => (bridge ? bridge.subscribe(listener) : () => undefined),
    [bridge],
  );
  const getSnapshot = useMemo(() => {
    let hasValue = false;
    let prevRaw: OpenBotSnapshot | null = null;
    let prevSelected!: T;
    return () => {
      const raw = loadError
        ? loadErrorSnapshot(loadError)
        : loading || !bridge
          ? LOADING_SNAPSHOT
          : bridge.getSnapshot();
      if (hasValue && raw === prevRaw) return prevSelected;
      const next = select(raw);
      if (hasValue && isEqual(prevSelected, next)) {
        prevRaw = raw;
        return prevSelected;
      }
      hasValue = true;
      prevRaw = raw;
      prevSelected = next;
      return next;
    };
  }, [bridge, loading, loadError, select, isEqual]);
  const getServerSnapshot = useMemo(() => () => select(LOADING_SNAPSHOT), [select]);
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

export interface OpenBotSidebarSnapshot {
  readonly status: OpenBotSnapshot["status"];
  readonly error: OpenBotSnapshot["error"];
  readonly offline: OpenBotSnapshot["offline"];
  readonly activeHostName: OpenBotSnapshot["activeHostName"];
  readonly folders: OpenBotSnapshot["folders"];
  readonly agents: OpenBotSnapshot["agents"];
  readonly channels: OpenBotSnapshot["channels"];
  readonly capabilities: OpenBotSnapshot["capabilities"];
}

function selectSidebarSnapshot(snapshot: OpenBotSnapshot): OpenBotSidebarSnapshot {
  return {
    status: snapshot.status,
    error: snapshot.error,
    offline: snapshot.offline,
    activeHostName: snapshot.activeHostName,
    folders: snapshot.folders,
    agents: snapshot.agents,
    channels: snapshot.channels,
    capabilities: snapshot.capabilities,
  };
}

function sameSidebarSnapshot(
  left: OpenBotSidebarSnapshot,
  right: OpenBotSidebarSnapshot,
): boolean {
  return (
    left.status === right.status &&
    left.error === right.error &&
    left.offline === right.offline &&
    left.activeHostName === right.activeHostName &&
    left.folders === right.folders &&
    left.agents === right.agents &&
    left.channels === right.channels &&
    left.capabilities === right.capabilities
  );
}

/** Sidebar-only subscription: ignores active chat opens, streaming deltas, models and change counters. */
export function useOpenBotSidebarSnapshot(): OpenBotSidebarSnapshot {
  return useOpenBotSelector(selectSidebarSnapshot, sameSidebarSnapshot);
}

export function useOpenBotBridge(): OpenBotBridge | null {
  return useOpenBot().bridge;
}
