import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { msg } from "gt-react";

import type { OpenBotActiveChat, OpenBotBridge, OpenBotSnapshot } from "./openbot-api.types";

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
  online: false,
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
  threadsSupported: false,
  agentThreads: {},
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
  const [bridge, setBridge] = useState<OpenBotBridge | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the OpenBot embed bundle once at app startup
  useEffect(() => {
    if (providedBridge) return;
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
    bridge: providedBridge ?? bridge,
    loadError,
    loading: !providedBridge && loading,
  };

  return <OpenBotContext.Provider value={contextValue}>{children}</OpenBotContext.Provider>;
}

export function useOpenBot(): OpenBotContextValue {
  return useContext(OpenBotContext);
}

export function useOpenBotSnapshot(): OpenBotSnapshot {
  const { bridge, loading, loadError } = useOpenBot();
  const subscribe = (listener: () => void) =>
    bridge ? bridge.subscribe(listener) : () => undefined;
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

/** Reads a slice and returns the previous one while it is equal, so subscribers skip renders. */
function selectedSnapshotReader<T>(
  read: () => OpenBotSnapshot,
  select: (snapshot: OpenBotSnapshot) => T,
  isEqual: (left: T, right: T) => boolean,
): () => T {
  let last: { raw: OpenBotSnapshot; selected: T } | null = null;
  return () => {
    const raw = read();
    if (last?.raw === raw) return last.selected;
    const next = select(raw);
    const selected = last && isEqual(last.selected, next) ? last.selected : next;
    last = { raw, selected };
    return selected;
  };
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
  const subscribe = (listener: () => void) =>
    bridge ? bridge.subscribe(listener) : () => undefined;
  const getSnapshot = selectedSnapshotReader(
    () => {
      if (loadError) return loadErrorSnapshot(loadError);
      return loading || !bridge ? LOADING_SNAPSHOT : bridge.getSnapshot();
    },
    select,
    isEqual,
  );
  const getServerSnapshot = () => select(LOADING_SNAPSHOT);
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
  readonly online: OpenBotSnapshot["online"];
  readonly activeHostId: OpenBotSnapshot["activeHostId"];
  readonly threadsSupported: OpenBotSnapshot["threadsSupported"];
  readonly agentThreads: OpenBotSnapshot["agentThreads"];
  readonly changes: Pick<OpenBotSnapshot["changes"], "dashboard">;
  readonly activeChat: Pick<
    OpenBotActiveChat,
    "agentId" | "taskId" | "draftThread" | "threads"
  > | null;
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
    online: snapshot.online,
    activeHostId: snapshot.activeHostId,
    threadsSupported: snapshot.threadsSupported,
    agentThreads: snapshot.agentThreads,
    changes: snapshot.changes,
    activeChat: snapshot.activeChat,
  };
}

/** Which chat is open and its thread names; streamed messages do not matter to the sidebar. */
function sameSidebarChat(
  left: OpenBotSidebarSnapshot["activeChat"],
  right: OpenBotSidebarSnapshot["activeChat"],
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.agentId === right.agentId &&
    left.taskId === right.taskId &&
    left.draftThread === right.draftThread &&
    left.threads?.length === right.threads?.length &&
    (left.threads ?? []).every((thread, index) => {
      const other = right.threads?.[index];
      return thread.id === other?.id && thread.title === other.title;
    })
  );
}

function sameSidebarSnapshot(left: OpenBotSidebarSnapshot, right: OpenBotSidebarSnapshot): boolean {
  return (
    left.status === right.status &&
    left.error === right.error &&
    left.offline === right.offline &&
    left.activeHostName === right.activeHostName &&
    left.folders === right.folders &&
    left.agents === right.agents &&
    left.channels === right.channels &&
    left.capabilities === right.capabilities &&
    left.online === right.online &&
    left.activeHostId === right.activeHostId &&
    left.threadsSupported === right.threadsSupported &&
    left.agentThreads === right.agentThreads &&
    left.changes.dashboard === right.changes.dashboard &&
    sameSidebarChat(left.activeChat, right.activeChat)
  );
}

/** Sidebar-only subscription: ignores streaming deltas, models and change counters. */
export function useOpenBotSidebarSnapshot(): OpenBotSidebarSnapshot {
  return useOpenBotSelector(selectSidebarSnapshot, sameSidebarSnapshot);
}

export function useOpenBotBridge(): OpenBotBridge | null {
  return useOpenBot().bridge;
}
