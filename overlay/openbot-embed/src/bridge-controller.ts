import { avatarHeadColor } from "@openbot/brand/bloub-avatar";
import type {
  AgentApproval,
  AttachmentSummary,
  BrowserTakeoverRequest,
  CentralAuthState,
  ChannelSummary,
  ClientAgentSummary,
  ConversationMessage,
} from "@openbot/contracts/ipc";
import {
  canAdministerServer,
  isAvatarHue,
  isConversationWithReadState,
} from "@openbot/contracts/ipc";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import { runTeamEffect } from "@openbot/team-client";
import {
  agentTaskControl,
  interruptAgentTurn,
  listAgentTasks,
  readPendingApproval,
  respondToApproval,
  respondToBrowserTakeover,
  teamChannelsApi,
} from "@openbot/team-client/team-api-requests";
import type { RemoteTeamHost } from "@openbot/team-client/remote-directory";
import type { RemoteTeamEvent } from "@openbot/team-client/remote-peer";
import { createEffect, createRoot, flush, snapshot } from "solid-js";
import {
  endSession,
  readAccount,
  SignInIssue,
  startEmailSignIn,
  verifyEmailCode as verifyEmailSignInCode,
} from "@openbot-ext/account";
import {
  clearSession,
  forgetHostList,
  readServerId,
  readSession,
  saveServerId,
  saveSession,
  type ExtensionSession,
} from "@openbot-ext/extension-storage";
import { createHostConnection, type HostConnection } from "@openbot-ext/host-connection";
import { hostProblem } from "@openbot-ext/host-connection-error";
import { createReconnectLoop } from "@openbot-ext/reconnect-loop";
import { createWorkspace, isChatMessage, type Workspace } from "@openbot-ext/workspace";

import { AgentThreadsController } from "./agent-threads";
import { ChannelPictures } from "./channel-pictures";
import { createFeatures, readCapabilities } from "./features";
import { HostReconnects } from "./host-reconnects";
import type {
  OpenBotActiveChannel,
  OpenBotActiveChat,
  OpenBotActiveView,
  OpenBotAttachment,
  OpenBotAgentSummary,
  OpenBotBridge,
  OpenBotCapabilities,
  OpenBotChangeTopic,
  OpenBotChannelSummary,
  OpenBotChatMessage,
  OpenBotConnectionStatus,
  OpenBotFolderSummary,
  OpenBotHostSummary,
  OpenBotLoginState,
  OpenBotModelOption,
  OpenBotPendingApproval,
  OpenBotPendingPrompt,
  OpenBotPendingTakeover,
  OpenBotSnapshot,
} from "./types";
import { VoiceDesktop } from "./voice-desktop";

const DEFAULT_API = "http://127.0.0.1:28425";
const PROXY_RETRY_MS = 5_000;
const DEFAULT_CHANNEL_ICON_HUE = 215;
const EMAIL_START_KEY_LIFE_MS = 10 * 60_000;
const CONV_CACHE_KEY = "t3-openbot:conv-cache-v1";
const MAX_MEMORY_CACHE_ENTRIES = 32;
const MAX_PERSISTED_CHATS = 12;
const MAX_PERSISTED_CHANNELS = 6;
const MAX_PERSISTED_MESSAGES = 30;
const MAX_PERSISTED_TEXT_CHARS = 4_000;
const PERSIST_DEBOUNCE_MS = 250;
const PREFETCH_TTL_MS = 15_000;
const MAX_CONCURRENT_PREFETCH = 2;

const avatarColorCache = new Map<string, string>();
function cachedAvatarHeadColor(
  seed: Parameters<typeof avatarHeadColor>[0],
  hue: Parameters<typeof avatarHeadColor>[1],
  color: Parameters<typeof avatarHeadColor>[2],
): string {
  const key = `${seed ?? ""}|${hue ?? ""}|${color ?? ""}`;
  const hit = avatarColorCache.get(key);
  if (hit !== undefined) return hit;
  const computed = avatarHeadColor(seed, hue, color);
  if (avatarColorCache.size > 256) avatarColorCache.clear();
  avatarColorCache.set(key, computed);
  return computed;
}

interface CachedChatEntry {
  readonly hostId: string;
  readonly agentId: string;
  readonly taskId: string | null;
  readonly threadId: string | null;
  readonly threads: OpenBotActiveChat["threads"];
  readonly takesFiles: boolean;
  readonly messages: readonly OpenBotChatMessage[];
  readonly routineRunErrors: Readonly<Record<string, string>>;
  readonly fetchedAt: number;
  readonly agentUpdatedAt: string | null;
  readonly unreadCount: number;
}

interface CachedChannelEntry {
  readonly hostId: string;
  readonly channelId: string;
  readonly messages: readonly OpenBotChatMessage[];
  readonly fetchedAt: number;
  readonly channelUpdatedAt: string | null;
  readonly unreadCount: number;
}

interface PersistedCachePayload {
  readonly version: 1;
  readonly lastHostId: string | null;
  readonly chats: readonly CachedChatEntry[];
  readonly channels: readonly CachedChannelEntry[];
}

function chatCacheKey(hostId: string, agentId: string, taskId: string | null): string {
  return `${hostId}\u0000agent\u0000${agentId}\u0000${taskId ?? ""}`;
}

function channelCacheKey(hostId: string, channelId: string): string {
  return `${hostId}\u0000channel\u0000${channelId}`;
}

function trimMessageForStorage(message: OpenBotChatMessage): OpenBotChatMessage {
  const text =
    message.text.length > MAX_PERSISTED_TEXT_CHARS
      ? `${message.text.slice(0, MAX_PERSISTED_TEXT_CHARS)}…`
      : message.text;
  const attachments = message.attachments?.map((file) => ({ ...file, url: null }));
  return {
    ...message,
    text,
    ...(attachments ? { attachments } : {}),
  };
}

function readPersistedCache(): PersistedCachePayload | null {
  try {
    const raw = globalThis.localStorage?.getItem(CONV_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedCachePayload>;
    if (parsed?.version !== 1) return null;
    const chats = Array.isArray(parsed.chats)
      ? parsed.chats.filter(
          (entry): entry is CachedChatEntry =>
            Boolean(entry) &&
            typeof entry.hostId === "string" &&
            typeof entry.agentId === "string" &&
            Array.isArray(entry.messages),
        )
      : [];
    const channels = Array.isArray(parsed.channels)
      ? parsed.channels.filter(
          (entry): entry is CachedChannelEntry =>
            Boolean(entry) &&
            typeof entry.hostId === "string" &&
            typeof entry.channelId === "string" &&
            Array.isArray(entry.messages),
        )
      : [];
    return {
      version: 1,
      lastHostId: typeof parsed.lastHostId === "string" ? parsed.lastHostId : null,
      chats,
      channels,
    };
  } catch {
    return null;
  }
}

function writePersistedCache(payload: PersistedCachePayload): void {
  try {
    globalThis.localStorage?.setItem(CONV_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

function clearPersistedCache(): void {
  try {
    globalThis.localStorage?.removeItem(CONV_CACHE_KEY);
  } catch {
    /* ignore */
  }
}

function setLru<K, V>(map: Map<K, V>, key: K, value: V, maxSize: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

type PushedScreen =
  | { kind: "chat" | "channel" | "new-agent" | "new-channel" | "settings" }
  | { kind: "agent-settings"; agentId: string };

interface ServerViewState {
  hosts: RemoteTeamHost[];
  hostId: string | null;
  status: "listing" | "connecting" | "ready" | "failed" | "empty";
  message: string | null;
  offline: boolean;
}

const NO_CHANGES: Readonly<Record<OpenBotChangeTopic, number>> = {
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
};

/** Which open screens an event makes out of date. */
const CHANGED_BY: Readonly<Record<string, readonly OpenBotChangeTopic[]>> = {
  "routines-changed": ["routines"],
  "channel-routines-changed": ["routines"],
  "memories-changed": ["memories"],
  "channel-memories-changed": ["memories"],
  "skills-changed": ["skills"],
  "browser-changed": ["browser"],
  "queue-changed": ["queue"],
  "queue-invalidated": ["queue"],
  "message-pins-changed": ["pins"],
  "workflows-changed": ["workflows"],
  "dashboard-changed": ["dashboard"],
  "dashboard-pages-changed": ["dashboard"],
  "email-changed": ["email"],
  "turn-started": ["queue"],
  "turn-completed": ["queue", "files"],
  "runtime-snapshot": ["queue"],
};

function mapHosts(hosts: RemoteTeamHost[]): OpenBotHostSummary[] {
  return hosts.map((host) => ({
    hostId: host.hostId,
    name: host.name,
    hosted: host.hosted,
    role: host.role,
  }));
}

function mapAgents(
  agents: ClientAgentSummary[],
  workspace: Workspace | null,
  pins: ReadonlySet<string>,
  folderOf: Record<string, string>,
  statusOf: (agentId: string) => OpenBotAgentSummary["status"],
): OpenBotAgentSummary[] {
  const state = workspace?.state;
  const promptCounts = new Map<string, number>();
  for (const prompt of state?.prompts ?? []) {
    promptCounts.set(prompt.agentId, (promptCounts.get(prompt.agentId) ?? 0) + 1);
  }
  return agents.map((agent) => {
    const unread = state?.unread[agent.id] ?? 0;
    const picture = state?.pictures[agent.id];
    const color = state?.colors[agent.id] ?? null;
    const colorHex = cachedAvatarHeadColor(agent.avatarSeed, agent.avatarHue, color);
    const prompts = promptCounts.get(agent.id) ?? 0;
    const avatarUrl = picture && picture.source === agent.avatarUrl ? picture.url : null;
    return {
      id: agent.id,
      name: agent.name,
      title: agent.title,
      provider: String(agent.provider ?? ""),
      model: String(agent.model ?? ""),
      reasoningEffort: String(agent.reasoningEffort ?? ""),
      status: statusOf(agent.id),
      preview: agent.preview ?? "",
      updatedAt: agent.updatedAt ?? null,
      unreadCount: unread,
      pinned: pins.has(agent.id),
      folderId: folderOf[agent.id] ?? null,
      avatarUrl,
      avatarSeed: agent.avatarSeed ?? null,
      color,
      colorHex,
      pendingPromptCount: prompts,
    };
  });
}

function mapChannels(
  channels: ChannelSummary[],
  pictures: ChannelPictures | null,
  pins: ReadonlySet<string>,
  folderOf: Record<string, string>,
): OpenBotChannelSummary[] {
  return channels.map((channel) => ({
    id: channel.id,
    name: channel.name,
    preview: channel.lastMessage?.text ?? "",
    updatedAt: channel.lastMessage?.at ?? channel.createdAt ?? null,
    unreadCount: channel.unreadCount ?? 0,
    activeTasks: channel.activeTasks ?? 0,
    pinned: pins.has(channel.id),
    folderId: folderOf[channel.id] ?? null,
    pictureUrl: pictures?.url(channel) ?? null,
    icon: channel.icon
      ? {
          name: channel.icon.name,
          color: avatarHeadColor(
            channel.id,
            isAvatarHue(channel.icon.hue) ? channel.icon.hue : DEFAULT_CHANNEL_ICON_HUE,
          ),
        }
      : null,
  }));
}

function mapFolders(workspace: Workspace | null): OpenBotFolderSummary[] {
  return (workspace?.state.folders ?? []).map((folder) => ({
    id: folder.id,
    name: folder.name,
    depth: folder.depth,
  }));
}

const SHOWN_SYSTEM_ITEM_PREFIXES = [
  "routine-run-event:",
  "routine-event:",
  "model-switch:",
  "sign-in-failure:",
] as const;

const SHOWN_SYSTEM_ITEM_TYPES = new Set([
  "context-reset",
  "no-answer-notice",
  "turn-failure-notice",
  "plan-continuation",
  "channel-change",
  "vault-change",
]);

function isSystemTimelineNotice(message: {
  author: string;
  itemType?: string | undefined;
}): boolean {
  if (message.author !== "system") return false;
  const itemType = message.itemType;
  if (!itemType) return false;
  return (
    SHOWN_SYSTEM_ITEM_TYPES.has(itemType) ||
    SHOWN_SYSTEM_ITEM_PREFIXES.some((prefix) => itemType.startsWith(prefix))
  );
}

type AttachmentMapper = (attachment: AttachmentSummary) => OpenBotAttachment;

interface CachedMappedMessage {
  readonly text: string;
  readonly status: ConversationMessage["status"];
  readonly itemType: string | undefined;
  readonly traceSteps: number;
  readonly urlKey: string;
  readonly mapped: OpenBotChatMessage;
}

function shouldShowChatMessage(message: ConversationMessage): boolean {
  return (
    message.routine !== undefined ||
    message.source === "routine" ||
    isSystemTimelineNotice(message) ||
    isChatMessage(message)
  );
}

function mapMessage(
  message: ConversationMessage,
  attachment: AttachmentMapper,
  cache?: WeakMap<ConversationMessage, CachedMappedMessage>,
  urlOf?: (id: string) => string | null,
): OpenBotChatMessage {
  const rawAttachments = message.attachments;
  let urlKey = "";
  if (rawAttachments?.length) {
    urlKey = rawAttachments.map((file) => `${file.id}:${urlOf?.(file.id) ?? ""}`).join("|");
  }
  const traceSteps = message.trace?.steps.length ?? 0;
  const hit = cache?.get(message);
  if (
    hit &&
    hit.text === message.text &&
    hit.status === message.status &&
    hit.itemType === message.itemType &&
    hit.traceSteps === traceSteps &&
    hit.urlKey === urlKey
  ) {
    return hit.mapped;
  }
  const mapped: OpenBotChatMessage = {
    id: message.id,
    author: message.author,
    ...(message.source !== undefined ? { source: message.source } : {}),
    ...(message.itemType !== undefined ? { itemType: message.itemType } : {}),
    ...(message.routine !== undefined
      ? {
          routine: {
            routineId: message.routine.routineId,
            runId: message.routine.runId,
            name: message.routine.name,
            scheduledFor: message.routine.scheduledFor,
          },
        }
      : {}),
    ...(message.trace !== undefined
      ? {
          trace: {
            startedAt: message.trace.startedAt,
            endedAt: message.trace.endedAt,
            steps: message.trace.steps.map((step) => ({
              id: step.id,
              kind: step.kind,
              ...(step.text ? { text: step.text } : {}),
              ...(step.command ? { command: step.command } : {}),
              ...(step.error ? { error: step.error } : {}),
              ...(step.failed ? { failed: true } : {}),
            })),
          },
        }
      : {}),
    ...(rawAttachments?.length ? { attachments: rawAttachments.map(attachment) } : {}),
    text: message.text,
    createdAt: message.createdAt,
    status: message.status,
  };
  cache?.set(message, {
    text: message.text,
    status: message.status,
    itemType: message.itemType,
    traceSteps,
    urlKey,
    mapped,
  });
  return mapped;
}

type OpenChat = NonNullable<Workspace["state"]["chat"]>;

/** Only the main chat can repeat an answer, and only its newest one. */
function failedTurnId(chat: OpenChat): string | null {
  if (chat.taskId !== null || chat.draftThread || chat.activeTurnId || chat.sending) return null;
  const last = chat.messages.findLast((message) => message.turnId !== undefined);
  const later = last ? chat.messages.indexOf(last) + 1 : 0;
  if (chat.messages.slice(later).some((message) => message.author === "user")) return null;
  return last?.status === "failed" ? (last.turnId ?? null) : null;
}

function mapApproval(approval: AgentApproval): OpenBotPendingApproval {
  const { requestId, agentId, threadId, kind, command, cwd, reason } = approval;
  return { requestId, agentId, threadId, kind, command, cwd, reason };
}

function mapActiveChat(
  workspace: Workspace | null,
  attachments: AttachmentMapper,
  routineRunErrors: Readonly<Record<string, string>>,
  messageCache: WeakMap<ConversationMessage, CachedMappedMessage>,
  urlOf: (id: string) => string | null,
): OpenBotActiveChat | null {
  const chat = workspace?.state.chat;
  if (!chat) return null;
  const messages: OpenBotChatMessage[] = [];
  for (const message of chat.messages) {
    if (shouldShowChatMessage(message)) {
      messages.push(mapMessage(message, attachments, messageCache, urlOf));
    }
  }
  return {
    agentId: chat.agentId,
    taskId: chat.taskId,
    draftThread: chat.draftThread,
    threads: workspace.threadsAvailable()
      ? (workspace.state.threads[chat.agentId] ?? [])
          .filter((task) => task.state !== "closed")
          .map((task) => ({
            id: task.id,
            title: task.title,
            working: task.state === "running",
          }))
      : null,
    takesFiles: workspace.chatTakesImages(chat),
    threadId: chat.threadId,
    status: chat.status,
    messages,
    routineRunErrors,
    activeTurnId: chat.activeTurnId,
    failedTurnId: failedTurnId(chat),
    sending: chat.sending,
    error: chat.error,
  };
}

function mapActiveChannel(
  workspace: Workspace | null,
  attachments: AttachmentMapper,
  messageCache: WeakMap<ConversationMessage, CachedMappedMessage>,
  urlOf: (id: string) => string | null,
): OpenBotActiveChannel | null {
  const channel = workspace?.state.channel;
  if (!channel) return null;
  const agentsById = new Map(workspace.state.agents.map((candidate) => [candidate.id, candidate]));
  const memberId = workspace.state.memberId ?? "";
  const messages: OpenBotChatMessage[] = channel.messages.map((entry) => {
    const { author } = entry;
    const mine = author.kind === "member" && author.id === memberId;
    const agent = author.kind === "agent" ? agentsById.get(author.id) : undefined;
    return {
      ...mapMessage(entry.message, attachments, messageCache, urlOf),
      id: entry.id,
      author: mine ? "user" : "assistant",
      ...(mine ? {} : { authorName: agent?.name ?? author.name }),
      ...(agent ? { authorAgentId: agent.id } : {}),
    };
  });
  return {
    channelId: channel.channelId,
    status: channel.status,
    messages,
    sending: channel.sending,
    error: channel.error,
  };
}

function mapPendingPrompts(workspace: Workspace | null): OpenBotPendingPrompt[] {
  return (workspace?.state.prompts ?? []).map((prompt) => ({
    requestId: prompt.requestId,
    agentId: prompt.agentId,
    threadId: prompt.threadId,
    questions: (prompt.questions ?? []).map((q) => ({
      id: q.id,
      ...(q.header ? { header: q.header } : {}),
      question: q.question,
      ...(q.options
        ? {
            options: q.options.map((opt) => ({
              label: opt.label,
              ...(opt.description ? { description: opt.description } : {}),
            })),
          }
        : {}),
      ...(q.multiSelect ? { multiSelect: q.multiSelect } : {}),
    })),
  }));
}

export class BridgeController implements OpenBotBridge {
  private listeners = new Set<() => void>();
  private snapshot: OpenBotSnapshot;
  private started = false;
  private disposed = false;
  private proxyOffline = false;
  private session: ExtensionSession | null = null;
  private login: CentralAuthState = { status: "loading" };
  private server: ServerViewState = {
    hosts: [],
    hostId: null,
    status: "listing",
    message: null,
    offline: false,
  };
  private workspace: Workspace | null = null;
  private readonly threads = new AgentThreadsController();
  private models: OpenBotModelOption[] = [];
  private routineRunErrors: Record<string, string> = {};
  private lookedUpRoutineRuns = new Set<string>();
  private disposeWorkspaceSync: (() => void) | null = null;
  private screen: PushedScreen = { kind: "chat" };
  private pushed = false;
  private activeView: OpenBotActiveView = { kind: "sign-in" };
  /** What the user last asked for; opened once a server is ready, and again after a reconnect. */
  private wanted: OpenBotActiveView | null = null;
  private activeTurns = new Map<string, string>();
  private failedAgents = new Set<string>();
  private granted: readonly string[] = [];
  private capabilities: OpenBotCapabilities | null = null;
  private changes = NO_CHANGES;
  private approvals: readonly OpenBotPendingApproval[] = [];
  private takeovers: readonly OpenBotPendingTakeover[] = [];
  private attachments = new Map<string, AttachmentSummary>();
  private proxyTimer: ReturnType<typeof setTimeout> | null = null;
  private connection: HostConnection | null = null;
  private attempt = 0;
  private emailStart: { email: string; key: string; at: number } | null = null;
  private readonly apiBaseUrl: string;
  private disposeHooks: Array<() => void> = [];
  private readonly messageCache = new WeakMap<ConversationMessage, CachedMappedMessage>();
  private readonly chatCache = new Map<string, CachedChatEntry>();
  private readonly channelCache = new Map<string, CachedChannelEntry>();
  private readonly prefetchInFlight = new Map<string, Promise<void>>();
  private lastCachedHostId: string | null = null;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private publishQueued = false;
  private lastServerHosts: RemoteTeamHost[] | null = null;
  private lastLoginRef: CentralAuthState | null = null;
  private lastWorkspaceRef: Workspace | null = null;
  private cachedHosts: readonly OpenBotHostSummary[] = [];
  private cachedLogin: OpenBotLoginState = { status: "loading" };
  private cachedFolders: readonly OpenBotFolderSummary[] = [];
  private cachedAgents: readonly OpenBotAgentSummary[] = [];
  private cachedChannels: readonly OpenBotChannelSummary[] = [];
  private cachedPrompts: readonly OpenBotPendingPrompt[] = [];
  private cachedActiveChat: OpenBotActiveChat | null = null;
  private cachedActiveChannel: OpenBotActiveChannel | null = null;
  private cachedTotalUnread = 0;
  private dirtyFolders = true;
  private dirtyAgents = true;
  private dirtyChannels = true;
  private dirtyPrompts = true;
  private dirtyChat = true;
  private dirtyChannel = true;
  private lastRoutineScanKey = "";
  private readonly reconnects = new HostReconnects({
    createLoop: createReconnectLoop,
    hostProblem,
    ready: () => !this.disposed && this.server.status === "ready",
    connect: async (hostId) => {
      if (hostId !== this.server.hostId) return null;
      const target = this.server.hosts.find((entry) => entry.hostId === hostId);
      const { connection, attempt } = this;
      if (!target || !connection) return null;
      const granted = await connection.connect(target);
      return async () => {
        this.server = { ...this.server, offline: false };
        const opened = this.workspace;
        if (!opened) {
          await this.showWorkspace(connection, target, granted, attempt);
          return;
        }
        if (!this.threads.online) {
          this.threads.connection("online");
          this.publish();
        }
        if (opened.syncAvailable()) return;
        await opened.load();
        await opened.reloadChannel();
      };
    },
    fail: (hostId, error) => {
      const target = this.server.hosts.find((entry) => entry.hostId === hostId);
      this.server = {
        ...this.server,
        status: "failed",
        message:
          error instanceof Error ? error.message : `Could not reach ${target?.name ?? "server"}`,
      };
      this.publish();
    },
  });

  readonly features = createFeatures({
    connected: () => {
      if (!this.workspace) throw new Error("OpenBot is not connected.");
      return { workspace: this.workspace, granted: this.granted };
    },
    apiBaseUrl: () => this.apiBaseUrl,
    attachment: (file) => this.mapAttachment(file),
  });

  private channelPictures: ChannelPictures | null = null;

  /** What OpenBot's voice conversation needs from its desktop app. */
  readonly desktop: VoiceDesktop;

  constructor(apiBaseUrl?: string) {
    this.apiBaseUrl = apiBaseUrl ?? DEFAULT_API;
    this.desktop = new VoiceDesktop(this.apiBaseUrl, () => {
      const { workspace } = this;
      if (!workspace) throw new Error("OpenBot is not connected.");
      return {
        request: (...args) => workspace.request(...args),
        hostId: this.server.hostId ?? "",
        granted: this.granted,
        isMainThread: (agentId, threadId) => {
          const { chat } = workspace.state;
          return chat?.agentId === agentId && chat.taskId === null && chat.threadId === threadId;
        },
        reloadChat: () => workspace.reloadChat(),
      };
    });
    this.hydrateCache();
    this.snapshot = this.buildSnapshot();
  }

  private hydrateCache(): void {
    const persisted = readPersistedCache();
    if (!persisted) return;
    this.lastCachedHostId = persisted.lastHostId;
    for (const entry of persisted.chats) {
      setLru(
        this.chatCache,
        chatCacheKey(entry.hostId, entry.agentId, entry.taskId ?? null),
        entry,
        MAX_MEMORY_CACHE_ENTRIES,
      );
    }
    for (const entry of persisted.channels) {
      setLru(
        this.channelCache,
        channelCacheKey(entry.hostId, entry.channelId),
        entry,
        MAX_MEMORY_CACHE_ENTRIES,
      );
    }
  }

  private schedulePersistCache(): void {
    if (this.disposed || this.persistTimer !== null) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.flushPersistedCache();
    }, PERSIST_DEBOUNCE_MS);
  }

  private flushPersistedCache(): void {
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    const chats = [...this.chatCache.values()].slice(-MAX_PERSISTED_CHATS).map((entry) => ({
      ...entry,
      messages: entry.messages.slice(-MAX_PERSISTED_MESSAGES).map(trimMessageForStorage),
    }));
    const channels = [...this.channelCache.values()]
      .slice(-MAX_PERSISTED_CHANNELS)
      .map((entry) => ({
        ...entry,
        messages: entry.messages.slice(-MAX_PERSISTED_MESSAGES).map(trimMessageForStorage),
      }));
    writePersistedCache({
      version: 1,
      lastHostId: this.server.hostId ?? this.lastCachedHostId,
      chats,
      channels,
    });
  }

  private lookupCachedChat(agentId: string, taskId: string | null): CachedChatEntry | null {
    const hostId = this.server.hostId ?? this.lastCachedHostId;
    if (hostId) {
      const exact = this.chatCache.get(chatCacheKey(hostId, agentId, taskId));
      if (exact) return exact;
    }
    if (!this.server.hostId) {
      for (const entry of this.chatCache.values()) {
        if (entry.agentId === agentId && entry.taskId === taskId) return entry;
      }
    }
    return null;
  }

  private lookupCachedChannel(channelId: string): CachedChannelEntry | null {
    const hostId = this.server.hostId ?? this.lastCachedHostId;
    if (hostId) {
      const exact = this.channelCache.get(channelCacheKey(hostId, channelId));
      if (exact) return exact;
    }
    if (!this.server.hostId) {
      for (const entry of this.channelCache.values()) {
        if (entry.channelId === channelId) return entry;
      }
    }
    return null;
  }

  private recordChatCache(chat: OpenBotActiveChat): void {
    const hostId = this.server.hostId;
    if (!hostId || chat.draftThread || chat.status !== "ready" || chat.cached) return;
    const ws = this.workspace;
    const agent = ws?.state.agents.find((entry) => entry.id === chat.agentId);
    const key = chatCacheKey(hostId, chat.agentId, chat.taskId);
    const entry: CachedChatEntry = {
      hostId,
      agentId: chat.agentId,
      taskId: chat.taskId,
      threadId: chat.threadId,
      threads: chat.threads,
      takesFiles: chat.takesFiles,
      messages: chat.messages,
      routineRunErrors: chat.routineRunErrors,
      fetchedAt: Date.now(),
      agentUpdatedAt: agent?.updatedAt ?? null,
      unreadCount: ws?.state.unread[chat.agentId] ?? 0,
    };
    setLru(this.chatCache, key, entry, MAX_MEMORY_CACHE_ENTRIES);
    this.lastCachedHostId = hostId;
    this.schedulePersistCache();
  }

  private recordChannelCache(channel: OpenBotActiveChannel): void {
    const hostId = this.server.hostId;
    if (!hostId || channel.status !== "ready" || channel.cached) return;
    const ws = this.workspace;
    const summary = ws?.state.channels.find((entry) => entry.id === channel.channelId);
    const key = channelCacheKey(hostId, channel.channelId);
    const entry: CachedChannelEntry = {
      hostId,
      channelId: channel.channelId,
      messages: channel.messages,
      fetchedAt: Date.now(),
      channelUpdatedAt: summary?.lastMessage?.at ?? summary?.createdAt ?? null,
      unreadCount: summary?.unreadCount ?? 0,
    };
    setLru(this.channelCache, key, entry, MAX_MEMORY_CACHE_ENTRIES);
    this.lastCachedHostId = hostId;
    this.schedulePersistCache();
  }

  private markAllWorkspaceSlicesDirty(): void {
    this.dirtyFolders = true;
    this.dirtyAgents = true;
    this.dirtyChannels = true;
    this.dirtyPrompts = true;
    this.dirtyChat = true;
    this.dirtyChannel = true;
  }

  private schedulePublish(): void {
    if (this.publishQueued || this.disposed) return;
    this.publishQueued = true;
    queueMicrotask(() => {
      this.publishQueued = false;
      if (!this.disposed) this.publish();
    });
  }

  get connectorUrl(): string {
    return this.apiBaseUrl;
  }

  /** The connected server as OpenBot's settings pages use it, until closed. */
  settingsConnection() {
    const { connection, workspace, session } = this;
    const host = this.server.hosts.find((entry) => entry.hostId === this.server.hostId);
    if (!connection || !workspace || !session || !host)
      throw new Error("OpenBot is not connected.");
    const stops = new Set<() => void>();
    return {
      host,
      session,
      granted: [...this.granted],
      // The settings frame clones these, which fails on the store's live objects.
      agents: () => structuredClone(snapshot(workspace.state.agents)),
      request: (method: string, path: string, body?: unknown, upload?: unknown) =>
        // Data from the settings frame has that frame's types; this window's checks need its own.
        workspace.request(
          method,
          path,
          (value) => value,
          structuredClone(body) as never,
          structuredClone(upload) as never,
        ),
      download: (attachmentId: string) => connection.download(attachmentId),
      onHostEvent: (listener: Parameters<VoiceDesktop["onHostEvent"]>[0]) => {
        const stop = this.desktop.onHostEvent(listener);
        stops.add(stop);
        return stop;
      },
      close: () => {
        for (const stop of stops) stop();
      },
    };
  }

  /** Reads the server's name and picture again after they changed. */
  async refreshHosts(): Promise<void> {
    const hosts = await this.connection?.listHosts();
    if (!hosts?.length) return;
    this.server = { ...this.server, hosts };
    this.publish();
  }

  getSnapshot(): OpenBotSnapshot {
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private publish(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) listener();
  }

  private buildActiveChatSlice(
    ws: Workspace | null,
    attachment: AttachmentMapper,
    urlOf: (id: string) => string | null,
  ): OpenBotActiveChat | null {
    const live = mapActiveChat(ws, attachment, this.routineRunErrors, this.messageCache, urlOf);
    if (live) {
      if (live.status === "ready" && !live.draftThread) {
        this.recordChatCache(live);
        return live;
      }
      if (!live.draftThread && live.messages.length === 0) {
        const cached = this.lookupCachedChat(live.agentId, live.taskId);
        if (cached) {
          return {
            ...live,
            status: live.status === "failed" ? "failed" : "ready",
            messages: cached.messages,
            threadId: live.threadId ?? cached.threadId,
            threads: live.threads ?? cached.threads,
            takesFiles: live.takesFiles || cached.takesFiles,
            routineRunErrors:
              Object.keys(live.routineRunErrors).length > 0
                ? live.routineRunErrors
                : cached.routineRunErrors,
            cached: true,
          };
        }
      }
      return live;
    }
    if (this.wanted?.kind === "agent") {
      const cached = this.lookupCachedChat(this.wanted.agentId, this.wanted.taskId);
      if (cached) {
        return {
          agentId: this.wanted.agentId,
          taskId: this.wanted.taskId,
          draftThread: false,
          threads: cached.threads,
          takesFiles: false,
          threadId: cached.threadId,
          status: "ready",
          messages: cached.messages,
          routineRunErrors: cached.routineRunErrors,
          activeTurnId: null,
          failedTurnId: null,
          sending: false,
          error: null,
          cached: true,
        };
      }
    }
    return null;
  }

  private buildActiveChannelSlice(
    ws: Workspace | null,
    attachment: AttachmentMapper,
    urlOf: (id: string) => string | null,
  ): OpenBotActiveChannel | null {
    const live = mapActiveChannel(ws, attachment, this.messageCache, urlOf);
    if (live) {
      if (live.status === "ready") {
        this.recordChannelCache(live);
        return live;
      }
      if (live.messages.length === 0) {
        const cached = this.lookupCachedChannel(live.channelId);
        if (cached) {
          return {
            ...live,
            status: live.status === "failed" ? "failed" : "ready",
            messages: cached.messages,
            cached: true,
          };
        }
      }
      return live;
    }
    if (this.wanted?.kind === "channel") {
      const cached = this.lookupCachedChannel(this.wanted.channelId);
      if (cached) {
        return {
          channelId: this.wanted.channelId,
          status: "ready",
          messages: cached.messages,
          sending: false,
          error: null,
          cached: true,
        };
      }
    }
    return null;
  }

  private buildSnapshot(): OpenBotSnapshot {
    const connectionStatus = this.deriveConnectionStatus();
    const ws = this.workspace;
    if (ws !== this.lastWorkspaceRef) {
      this.lastWorkspaceRef = ws;
      this.markAllWorkspaceSlicesDirty();
    }
    if (this.server.hosts !== this.lastServerHosts) {
      this.lastServerHosts = this.server.hosts;
      this.cachedHosts = mapHosts(this.server.hosts);
    }
    if (this.login !== this.lastLoginRef) {
      this.lastLoginRef = this.login;
      this.cachedLogin = this.mapLoginState();
    }
    if (this.dirtyFolders) {
      this.cachedFolders = mapFolders(ws);
      this.dirtyFolders = false;
    }
    let pinIds: ReadonlySet<string> | null = null;
    const getPinIds = () => (pinIds ??= new Set((ws?.state.pins ?? []).map((pin) => pin.id)));
    const folderOf = ws?.state.folderOf ?? {};
    let unreadDirty = false;
    if (this.dirtyAgents) {
      this.cachedAgents = mapAgents(ws?.state.agents ?? [], ws, getPinIds(), folderOf, (id) =>
        this.activeTurns.has(id) ? "working" : this.failedAgents.has(id) ? "failed" : "idle",
      );
      this.dirtyAgents = false;
      unreadDirty = true;
    }
    if (this.dirtyChannels) {
      this.cachedChannels = mapChannels(
        ws?.state.channels ?? [],
        ws ? this.channelPictures : null,
        getPinIds(),
        folderOf,
      );
      this.dirtyChannels = false;
      unreadDirty = true;
    }
    if (unreadDirty) {
      let total = 0;
      for (const a of this.cachedAgents) total += a.unreadCount;
      for (const c of this.cachedChannels) total += c.unreadCount;
      this.cachedTotalUnread = total;
    }
    if (this.dirtyPrompts) {
      this.cachedPrompts = mapPendingPrompts(ws);
      this.dirtyPrompts = false;
    }
    const urlOf = (id: string) => ws?.media.url(id) ?? null;
    const attachment = (file: AttachmentSummary) => this.mapAttachment(file);
    if (this.dirtyChat) {
      this.cachedActiveChat = this.buildActiveChatSlice(ws, attachment, urlOf);
      this.dirtyChat = false;
    }
    if (this.dirtyChannel) {
      this.cachedActiveChannel = this.buildActiveChannelSlice(ws, attachment, urlOf);
      this.dirtyChannel = false;
    }
    const activeHost = this.server.hosts.find((h) => h.hostId === this.server.hostId);
    return {
      status: connectionStatus,
      error: this.server.message,
      offline: this.server.offline,
      online: this.threads.online,
      userEmail: this.session?.user.email ?? null,
      login: this.cachedLogin,
      hosts: this.cachedHosts,
      activeHostId: this.server.hostId,
      activeHostName: activeHost?.name ?? null,
      folders: this.cachedFolders,
      agents: this.cachedAgents,
      channels: this.cachedChannels,
      models: this.models,
      activeChat: this.cachedActiveChat,
      activeChannel: this.cachedActiveChannel,
      threadsSupported: ws?.threadsAvailable() ?? false,
      agentThreads: this.threads.snapshot(),
      pendingPrompts: this.cachedPrompts,
      pendingApprovals: this.approvals,
      pendingTakeovers: this.takeovers,
      capabilities: ws ? this.capabilities : null,
      changes: this.changes,
      totalUnread: this.cachedTotalUnread,
      activeView: this.activeView,
    };
  }

  private mapAttachment(file: AttachmentSummary): OpenBotAttachment {
    this.attachments.set(file.id, file);
    return {
      id: file.id,
      name: file.name,
      size: file.size,
      mimeType: file.mimeType,
      kind: file.kind,
      url: this.workspace?.media.url(file.id) ?? null,
      ...(file.width ? { width: file.width } : {}),
      ...(file.height ? { height: file.height } : {}),
    };
  }

  private mapLoginState(): OpenBotLoginState {
    const login = this.login;
    if (login.status === "loading" || login.status === "signed_out") {
      return { status: login.status };
    }
    if (login.status === "code_sent") {
      return {
        status: "code_sent",
        challengeId: login.challengeId,
        email: login.email,
        expiresAt: login.expiresAt,
        resendAvailableAt: login.resendAvailableAt,
        ...(login.issue
          ? {
              issue: {
                code: login.issue.code,
                message: login.issue.message,
                ...(login.issue.suggestion ? { suggestion: login.issue.suggestion } : {}),
                ...(login.issue.retryAfterSeconds
                  ? { retryAfterSeconds: login.issue.retryAfterSeconds }
                  : {}),
              },
            }
          : {}),
      };
    }
    if (login.status === "error") {
      return {
        status: "error",
        issue: {
          code: login.issue.code,
          message: login.issue.message,
          ...(login.issue.suggestion ? { suggestion: login.issue.suggestion } : {}),
          ...(login.issue.retryAfterSeconds
            ? { retryAfterSeconds: login.issue.retryAfterSeconds }
            : {}),
        },
      };
    }
    return { status: "signed_out" };
  }

  private deriveConnectionStatus(): OpenBotConnectionStatus {
    if (this.proxyOffline) return "proxy_offline";
    if (!this.session && this.login.status === "loading") return "loading";
    if (!this.session) return "signed_out";
    if (this.server.status === "empty") return "empty";
    if (this.server.status === "failed") return "failed";
    if (this.server.status === "listing" || this.server.status === "connecting")
      return "connecting";
    if (this.server.status === "ready") return "ready";
    return "listing";
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    (globalThis as { __T3_OPENBOT_API_URL__?: string }).__T3_OPENBOT_API_URL__ = this.apiBaseUrl;
    const proxyOk = await this.checkProxy();
    if (this.disposed) return;
    this.proxyOffline = !proxyOk;
    if (!proxyOk) {
      // Not started, so both Retry and the timer below can try again.
      this.started = false;
      this.activeView = { kind: "sign-in" };
      this.publish();
      if (this.proxyTimer) clearTimeout(this.proxyTimer);
      this.proxyTimer = setTimeout(() => void this.start(), PROXY_RETRY_MS);
      return;
    }
    this.wireLifecycle();
    await this.checkSession();
  }

  async retry(): Promise<void> {
    if (!this.started) return this.start();
    if (!this.session) return this.checkSession();
    await this.retryHost();
  }

  async selectHost(hostId: string): Promise<void> {
    await this.open(hostId);
  }

  openAgent(agentId: string, taskId: string | null = null): void {
    this.show({ kind: "agent", agentId, taskId });
  }

  async loadAgentThreads(agentId: string): Promise<void> {
    const ws = this.workspace;
    if (!ws?.threadsAvailable()) return;
    await this.threads.load(
      agentId,
      async () => (await runTeamEffect(listAgentTasks(ws.request, agentId))).tasks,
      () => this.publish(),
    );
  }

  openChannel(channelId: string): void {
    this.show({ kind: "channel", channelId });
  }

  /** Prefetches an agent's main conversation without sending any read receipt or touching `activeChat`. */
  async prefetchAgent(agentId: string): Promise<void> {
    const ws = this.workspace;
    const connection = this.connection;
    const hostId = this.server.hostId;
    if (!ws || !connection || !hostId || this.server.status !== "ready" || this.server.offline) {
      return;
    }
    const open = ws.state.chat;
    if (
      open &&
      open.agentId === agentId &&
      open.taskId === null &&
      !open.draftThread &&
      open.status === "ready"
    ) {
      return;
    }
    const key = chatCacheKey(hostId, agentId, null);
    const existing = this.prefetchInFlight.get(key);
    if (existing) return existing;
    const agent = ws.state.agents.find((entry) => entry.id === agentId);
    const unread = ws.state.unread[agentId] ?? 0;
    const cached = this.chatCache.get(key);
    if (
      cached &&
      Date.now() - cached.fetchedAt < PREFETCH_TTL_MS &&
      cached.agentUpdatedAt === (agent?.updatedAt ?? null) &&
      cached.unreadCount === unread
    ) {
      return;
    }
    if (this.prefetchInFlight.size >= MAX_CONCURRENT_PREFETCH) return;
    const started = this.attempt;
    const path = this.granted.includes("conversation-pagination")
      ? `${TEAM_API_ROUTES.agent.conversationPage(agentId)}?limit=50`
      : TEAM_API_ROUTES.agent.conversation(agentId);
    const job = connection
      .request("GET", path, (value) => value)
      .then((value) => {
        if (this.disposed || started !== this.attempt || this.workspace !== ws) return;
        if (!isConversationWithReadState(value)) return;
        const urlOf = (id: string) => ws.media.url(id) ?? null;
        const attachment = (file: AttachmentSummary) => this.mapAttachment(file);
        const messages: OpenBotChatMessage[] = [];
        for (const msg of value.messages) {
          if (shouldShowChatMessage(msg)) {
            messages.push(mapMessage(msg, attachment, this.messageCache, urlOf));
          }
        }
        const prev = this.chatCache.get(key);
        setLru(
          this.chatCache,
          key,
          {
            hostId,
            agentId,
            taskId: null,
            threadId: value.threadId,
            threads: prev?.threads ?? null,
            takesFiles: true,
            messages,
            routineRunErrors: prev?.routineRunErrors ?? {},
            fetchedAt: Date.now(),
            agentUpdatedAt: agent?.updatedAt ?? null,
            unreadCount: ws.state.unread[agentId] ?? unread,
          },
          MAX_MEMORY_CACHE_ENTRIES,
        );
        this.lastCachedHostId = hostId;
        this.schedulePersistCache();
        // If the user already clicked this bot while prefetch was in flight and live load is still waiting, paint immediately.
        const currentChat = ws.state.chat;
        if (
          this.wanted?.kind === "agent" &&
          this.wanted.agentId === agentId &&
          this.wanted.taskId === null &&
          currentChat?.agentId === agentId &&
          currentChat.taskId === null &&
          currentChat.status === "loading" &&
          currentChat.messages.length === 0
        ) {
          this.dirtyChat = true;
          this.schedulePublish();
        }
      })
      .catch(() => undefined)
      .finally(() => {
        this.prefetchInFlight.delete(key);
      });
    this.prefetchInFlight.set(key, job);
    return job;
  }

  /** Prefetches a channel's messages without sending any read receipt or touching `activeChannel`. */
  async prefetchChannel(channelId: string): Promise<void> {
    const ws = this.workspace;
    const connection = this.connection;
    const hostId = this.server.hostId;
    if (
      !ws ||
      !connection ||
      !hostId ||
      this.server.status !== "ready" ||
      this.server.offline ||
      !ws.channelsAvailable()
    ) {
      return;
    }
    const open = ws.state.channel;
    if (open && open.channelId === channelId && open.status === "ready") return;
    const key = channelCacheKey(hostId, channelId);
    const existing = this.prefetchInFlight.get(key);
    if (existing) return existing;
    const summary = ws.state.channels.find((entry) => entry.id === channelId);
    const updatedAt = summary?.lastMessage?.at ?? summary?.createdAt ?? null;
    const unread = summary?.unreadCount ?? 0;
    const cached = this.channelCache.get(key);
    if (
      cached &&
      Date.now() - cached.fetchedAt < PREFETCH_TTL_MS &&
      cached.channelUpdatedAt === updatedAt &&
      cached.unreadCount === unread
    ) {
      return;
    }
    if (this.prefetchInFlight.size >= MAX_CONCURRENT_PREFETCH) return;
    const started = this.attempt;
    const api = teamChannelsApi(connection.request);
    const job = api
      .readChannel({ channelId })
      .then((page) => {
        if (this.disposed || started !== this.attempt || this.workspace !== ws) return;
        const urlOf = (id: string) => ws.media.url(id) ?? null;
        const attachment = (file: AttachmentSummary) => this.mapAttachment(file);
        const agentsById = new Map(ws.state.agents.map((candidate) => [candidate.id, candidate]));
        const memberId = ws.state.memberId ?? "";
        const messages: OpenBotChatMessage[] = page.messages.map((entry) => {
          const { author } = entry;
          const mine = author.kind === "member" && author.id === memberId;
          const agent = author.kind === "agent" ? agentsById.get(author.id) : undefined;
          return {
            ...mapMessage(entry.message, attachment, this.messageCache, urlOf),
            id: entry.id,
            author: mine ? "user" : "assistant",
            ...(mine ? {} : { authorName: agent?.name ?? author.name }),
            ...(agent ? { authorAgentId: agent.id } : {}),
          };
        });
        setLru(
          this.channelCache,
          key,
          {
            hostId,
            channelId,
            messages,
            fetchedAt: Date.now(),
            channelUpdatedAt: updatedAt,
            unreadCount: unread,
          },
          MAX_MEMORY_CACHE_ENTRIES,
        );
        this.lastCachedHostId = hostId;
        this.schedulePersistCache();
        const currentChannel = ws.state.channel;
        if (
          this.wanted?.kind === "channel" &&
          this.wanted.channelId === channelId &&
          currentChannel?.channelId === channelId &&
          currentChannel.status === "loading" &&
          currentChannel.messages.length === 0
        ) {
          this.dirtyChannel = true;
          this.schedulePublish();
        }
      })
      .catch(() => undefined)
      .finally(() => {
        this.prefetchInFlight.delete(key);
      });
    this.prefetchInFlight.set(key, job);
    return job;
  }

  openAgentSettings(agentId: string): void {
    this.show({ kind: "agent-settings", agentId });
  }

  openNewAgent(): void {
    this.show({ kind: "new-agent" });
  }

  openNewChannel(): void {
    this.show({ kind: "new-channel" });
  }

  openSettings(): void {
    this.show({ kind: "settings" });
  }

  newThread(agentId: string): void {
    if (!this.workspace) return;
    this.wanted = { kind: "agent", agentId, taskId: null };
    this.activeView = this.wanted;
    this.screen = { kind: "chat" };
    this.workspace.newThread(agentId);
    this.dirtyChat = true;
    this.publish();
  }

  closeConversation(expected?: {
    readonly kind: "agent" | "channel";
    readonly id: string;
    readonly taskId?: string | null;
  }): void {
    if (expected) {
      const current = this.wanted;
      if (expected.kind === "agent") {
        if (
          current &&
          (current.kind !== "agent" ||
            current.agentId !== expected.id ||
            (expected.taskId !== undefined && current.taskId !== expected.taskId))
        ) {
          return;
        }
      } else if (current && (current.kind !== "channel" || current.channelId !== expected.id)) {
        return;
      }
    }
    this.wanted = null;
    const ws = this.workspace;
    let changed = false;
    if (ws?.state.chat) {
      ws.closeChat();
      this.dirtyChat = true;
      changed = true;
    } else if (this.cachedActiveChat !== null) {
      this.dirtyChat = true;
      changed = true;
    }
    if (ws?.state.channel) {
      ws.closeChannel();
      this.dirtyChannel = true;
      changed = true;
    } else if (this.cachedActiveChannel !== null) {
      this.dirtyChannel = true;
      changed = true;
    }
    if (changed && ws) flush();
    if (this.activeView.kind !== "sign-in" && this.activeView.kind !== "connecting") {
      if (this.activeView.kind !== "home") changed = true;
      this.activeView = { kind: "home" };
    }
    if (changed) this.publish();
  }

  /** Remembers the view, and opens it now when a server is ready. */
  private show(view: OpenBotActiveView): void {
    this.wanted = view;
    this.dirtyChat = true;
    this.dirtyChannel = true;
    if (this.workspace && this.server.status === "ready") this.applyWanted(this.workspace);
    this.publish();
  }

  private applyWanted(ws: Workspace): void {
    const view = this.wanted ?? { kind: "home" };
    this.activeView = view;
    this.pushed = view.kind !== "home";
    if (view.kind === "agent") {
      this.screen = { kind: "chat" };
      if (ws.state.channel) {
        ws.closeChannel();
        this.dirtyChannel = true;
      }
      const chat = ws.state.chat;
      if (
        chat?.agentId !== view.agentId ||
        chat.taskId !== view.taskId ||
        chat.draftThread ||
        chat.status === "failed"
      ) {
        ws.openChat(view.agentId, view.taskId);
        this.dirtyChat = true;
      }
      if (this.failedAgents.delete(view.agentId)) {
        this.dirtyAgents = true;
      }
    } else if (view.kind === "channel") {
      this.screen = { kind: "channel" };
      if (ws.state.chat) {
        ws.closeChat();
        this.dirtyChat = true;
      }
      const channel = ws.state.channel;
      if (channel?.channelId !== view.channelId || channel.status === "failed") {
        ws.openChannel(view.channelId);
        this.dirtyChannel = true;
      }
    } else if (view.kind === "agent-settings") {
      this.screen = view;
    } else if (
      view.kind === "new-agent" ||
      view.kind === "new-channel" ||
      view.kind === "settings"
    ) {
      this.screen = { kind: view.kind };
    }
  }

  openSignIn(): void {
    if (this.activeView.kind === "sign-in") return;
    this.activeView = { kind: "sign-in" };
    this.publish();
  }

  async sendMessage(text: string, attachmentIds: readonly string[]): Promise<boolean> {
    const ws = this.workspace;
    if (!ws?.state.chat || ws.state.chat.sending) return false;
    return this.sent(ws.send(text, this.pickAttachments(attachmentIds)));
  }

  async sendChannelMessage(text: string, attachmentIds: readonly string[]): Promise<boolean> {
    const ws = this.workspace;
    if (!ws?.state.channel || ws.state.channel.sending) return false;
    return this.sent(ws.sendToChannel(text, this.pickAttachments(attachmentIds)));
  }

  /** The workspace puts the reason in `chat.error`, so a failure only needs to be reported. */
  private async sent(sending: Promise<void>): Promise<boolean> {
    try {
      await sending;
      return true;
    } catch {
      return false;
    } finally {
      this.dirtyChat = true;
      this.dirtyChannel = true;
      this.publish();
    }
  }

  private pickAttachments(ids: readonly string[]): AttachmentSummary[] {
    return ids.flatMap((id) => this.attachments.get(id) ?? []);
  }

  async uploadFile(file: File): Promise<string> {
    if (!this.workspace) throw new Error("OpenBot is not connected.");
    // The server refuses a file without a type, which browsers leave empty for ones they do not know.
    const typed = file.type
      ? file
      : new File([file], file.name, { type: "application/octet-stream" });
    const attachment = await this.workspace.uploadImage(typed);
    this.attachments.set(attachment.id, { ...attachment, previewUrl: null });
    return attachment.id;
  }

  discardFile(attachmentId: string): void {
    this.attachments.delete(attachmentId);
    this.workspace?.discardImage(attachmentId);
  }

  async loadAttachment(attachmentId: string): Promise<boolean> {
    const file = this.attachments.get(attachmentId);
    if (!file || !this.workspace) return false;
    return this.workspace.media.load(file, "generated");
  }

  attachmentUrl(attachmentId: string): string | null {
    return this.workspace?.media.url(attachmentId) ?? null;
  }

  async saveAttachment(attachmentId: string): Promise<void> {
    const file = this.attachments.get(attachmentId);
    if (!file || !this.workspace) throw new Error("OpenBot is not connected.");
    await this.workspace.media.save(file);
  }

  async stopTurn(): Promise<void> {
    const ws = this.workspace;
    const chat = ws?.state.chat;
    if (!ws || !chat?.activeTurnId) return;
    await runTeamEffect(
      chat.taskId === null
        ? interruptAgentTurn(ws.request, chat.agentId, chat.activeTurnId)
        : agentTaskControl(ws.request, "stop", { agentId: chat.agentId, taskId: chat.taskId }),
    );
    await ws.reloadChat();
  }

  async setAgentModel(
    agentId: string,
    provider: string,
    model: string,
    reasoningEffort?: string,
  ): Promise<void> {
    if (!this.workspace) return;
    const agent = this.workspace.state.agents.find((entry) => entry.id === agentId);
    const nextEffort = reasoningEffort ?? agent?.reasoningEffort;
    await this.workspace.settings.updateAgent({
      agentId,
      provider: provider as Parameters<Workspace["settings"]["updateAgent"]>[0]["provider"],
      model,
      ...(nextEffort
        ? {
            reasoningEffort: nextEffort as Parameters<
              Workspace["settings"]["updateAgent"]
            >[0]["reasoningEffort"],
          }
        : {}),
    });
    await this.workspace.load();
    this.dirtyAgents = true;
    this.publish();
  }

  async answerPrompt(
    requestId: string | number,
    answers: Record<string, string[]>,
  ): Promise<boolean> {
    if (!this.workspace) return false;
    const ok = await this.workspace.answerPrompt(requestId, answers);
    this.dirtyPrompts = true;
    this.dirtyAgents = true;
    this.publish();
    return ok;
  }

  async answerApproval(requestId: string | number, accept: boolean): Promise<boolean> {
    const ws = this.workspace;
    if (!ws) return false;
    try {
      await runTeamEffect(
        respondToApproval(ws.request, { requestId, decision: accept ? "accept" : "decline" }),
      );
    } catch {
      return false;
    }
    this.approvals = this.approvals.filter((entry) => entry.requestId !== requestId);
    this.publish();
    return true;
  }

  async answerTakeover(requestId: string | number, done: boolean): Promise<boolean> {
    const ws = this.workspace;
    if (!ws) return false;
    try {
      await runTeamEffect(
        respondToBrowserTakeover(ws.request, { requestId, decision: done ? "complete" : "cancel" }),
      );
    } catch {
      return false;
    }
    this.takeovers = this.takeovers.filter((entry) => entry.requestId !== requestId);
    this.publish();
    return true;
  }

  clearChatError(): void {
    this.workspace?.clearChatError();
    this.dirtyChat = true;
    this.publish();
  }

  clearChannelError(): void {
    this.workspace?.clearChannelError();
    this.dirtyChannel = true;
    this.publish();
  }

  async signOut(): Promise<void> {
    const current = this.session;
    this.session = null;
    // Work still running for the old session must not reconnect or show a workspace.
    this.attempt += 1;
    this.reconnects.stop();
    this.login = { status: "signed_out" };
    await clearSession();
    if (current) await endSession(current.token);
    this.wanted = null;
    this.chatCache.clear();
    this.channelCache.clear();
    this.prefetchInFlight.clear();
    this.lastCachedHostId = null;
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    clearPersistedCache();
    this.clearWorkspace();
    this.connection?.dispose();
    this.connection = null;
    this.server = { hosts: [], hostId: null, status: "listing", message: null, offline: false };
    this.activeView = { kind: "sign-in" };
    this.markAllWorkspaceSlicesDirty();
    this.publish();
  }

  dispose(): void {
    this.disposed = true;
    if (this.proxyTimer) clearTimeout(this.proxyTimer);
    if (this.persistTimer !== null) {
      this.flushPersistedCache();
    }
    for (const hook of this.disposeHooks) hook();
    this.disposeHooks = [];
    this.disposeWorkspaceSync?.();
    this.disposeWorkspaceSync = null;
    this.reconnects.stop();
    this.workspace?.dispose();
    void this.connection?.dispose();
    this.listeners.clear();
  }

  // --- Auth (used by EmbedApp) ---

  getLogin(): CentralAuthState {
    return this.login;
  }

  async requestEmailCode(email: string): Promise<void> {
    const attempt =
      this.emailStart?.email === email && Date.now() - this.emailStart.at < EMAIL_START_KEY_LIFE_MS
        ? this.emailStart
        : { email, key: crypto.randomUUID(), at: Date.now() };
    this.emailStart = attempt;
    try {
      const challenge = await startEmailSignIn(email, attempt.key);
      this.emailStart = null;
      this.login = {
        status: "code_sent",
        challengeId: challenge.challengeId,
        email,
        expiresAt: challenge.expiresAt,
        resendAvailableAt: challenge.resendAt,
        ...(challenge.developmentCode ? { developmentCode: challenge.developmentCode } : {}),
      };
      this.publish();
    } catch (error) {
      this.showAuthIssue(error);
    }
  }

  async verifyEmailCode(challengeId: string, code: string, referralCode?: string): Promise<void> {
    try {
      const session = await verifyEmailSignInCode(challengeId, code, referralCode);
      await forgetHostList();
      await saveSession(session);
      this.session = session;
      this.login = { status: "signed_out" };
      await this.bootServerView();
      this.publish();
    } catch (error) {
      this.showAuthIssue(error);
    }
  }

  async resetSignIn(): Promise<void> {
    this.emailStart = null;
    this.login = { status: "signed_out" };
    this.publish();
  }

  getSession(): ExtensionSession | null {
    return this.session;
  }

  getServerState(): ServerViewState {
    return this.server;
  }

  getWorkspace(): Workspace | null {
    return this.workspace;
  }

  getScreen(): PushedScreen {
    return this.screen;
  }

  isPushed(): boolean {
    return this.pushed;
  }

  /** Leaving a settings or create screen returns to the open conversation, if there is one. */
  back(): void {
    const chat = this.workspace?.state.chat;
    const channel = this.workspace?.state.channel;
    if (chat) this.show({ kind: "agent", agentId: chat.agentId, taskId: chat.taskId });
    else if (channel) this.show({ kind: "channel", channelId: channel.channelId });
    else {
      this.wanted = null;
      this.show({ kind: "home" });
    }
  }

  // --- internals ---

  private async checkProxy(): Promise<boolean> {
    try {
      const response = await fetch(`${this.apiBaseUrl}/healthz`, {
        signal: AbortSignal.timeout(4000),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  private showAuthIssue(error: unknown): void {
    const issue =
      error instanceof SignInIssue
        ? error.issue
        : {
            code: "sign_in_failed",
            message: error instanceof Error ? error.message : "Sign-in failed. Please try again.",
          };
    const current = this.login;
    this.login =
      current.status === "code_sent" ? { ...current, issue } : { status: "error", issue };
    this.publish();
  }

  private async checkSession(): Promise<void> {
    this.login = { status: "loading" };
    this.publish();
    const saved = await readSession();
    if (!saved) {
      this.login = { status: "signed_out" };
      this.activeView = { kind: "sign-in" };
      this.publish();
      return;
    }
    try {
      const user = await readAccount(saved.token);
      if (!user) {
        await clearSession();
        this.login = { status: "signed_out" };
        this.activeView = { kind: "sign-in" };
        this.publish();
        return;
      }
      this.session = { token: saved.token, user };
      await saveSession(this.session);
      await this.bootServerView();
    } catch (error) {
      this.login = {
        status: "error",
        issue:
          error instanceof SignInIssue
            ? error.issue
            : { code: "auth_api_unavailable", message: "OpenBot sign-in is unreachable." },
      };
      this.activeView = { kind: "sign-in" };
      this.publish();
      // The saved sign-in is still there: try it again unless the person starts a new one.
      if (this.proxyTimer) clearTimeout(this.proxyTimer);
      this.proxyTimer = setTimeout(() => {
        if (!this.disposed && !this.session && this.login.status === "error")
          void this.checkSession();
      }, PROXY_RETRY_MS);
    }
  }

  private async bootServerView(): Promise<void> {
    if (!this.session) return;
    this.activeView = { kind: "connecting" };
    this.publish();
    await this.startConnection();
  }

  private wireLifecycle(): void {
    if (this.disposeHooks.length > 0) return;
    const networkBack = () => {
      // A start without network leaves the saved session unchecked.
      if (!this.session && this.login.status === "error") void this.checkSession();
      else this.reconnects.networkRestored(this.server.hostId);
    };
    const leave = () => void this.connection?.abandon();
    window.addEventListener("online", networkBack);
    window.addEventListener("pagehide", leave);
    this.disposeHooks.push(() => {
      window.removeEventListener("online", networkBack);
      window.removeEventListener("pagehide", leave);
    });
  }

  private clearWorkspace(): void {
    this.desktop.connectionLost();
    this.disposeWorkspaceSync?.();
    this.disposeWorkspaceSync = null;
    this.threads.newWorkspace();
    this.threads.connection("connecting");
    this.workspace?.dispose();
    this.workspace = null;
    this.pushed = false;
  }

  handleHostEvent(event: RemoteTeamEvent): void {
    const turnsChanged = this.trackTurns(event);
    const requestsChanged = this.trackRequests(event);
    const changesChanged = this.trackChanges(event);
    const threadsChanged =
      event.type === "agent-tasks-changed" &&
      this.threads.applyChanged(event.snapshot.agentId, event.snapshot.tasks);
    if (turnsChanged) this.dirtyAgents = true;
    this.workspace?.handleEvent(event);
    if (this.workspace) this.desktop.handleEvent(event);
    if (turnsChanged || requestsChanged || changesChanged || threadsChanged) {
      this.schedulePublish();
    }
  }

  private async startConnection(): Promise<void> {
    if (!this.session) return;
    try {
      this.connection = await createHostConnection(this.session, {
        event: (event) => this.handleHostEvent(event),
        sync: (message) => this.workspace?.receiveSync(message),
        state: (update) => {
          if (update.hostId !== this.server.hostId) return;
          this.workspace?.connection(update);
          this.threads.connection(update.state, update.resync === true);
          this.server = { ...this.server, offline: update.state === "offline" };
          if (update.state === "offline") this.desktop.connectionLost();
          this.reconnects.update(update);
          if (update.state === "online") void this.workspace?.reloadChat();
          this.publish();
        },
        sessionEnded: () => void this.signOut(),
      });
      await this.listServers(this.connection);
    } catch (error) {
      this.server = {
        ...this.server,
        status: "failed",
        message: error instanceof Error ? error.message : "Connection failed",
      };
      this.activeView = { kind: "connecting" };
      this.publish();
    }
  }

  /** Agents carry no status of their own; working and failed come from turn events. */
  private trackTurns(event: RemoteTeamEvent): boolean {
    if (event.type === "runtime-snapshot") {
      this.activeTurns = new Map(
        event.snapshot.activeTurns.map((turn) => [turn.agentId, turn.turnId]),
      );
      this.failedAgents = new Set(event.snapshot.failedTurns.map((turn) => turn.agentId));
      return true;
    } else if (event.type === "turn-started") {
      const changed =
        this.activeTurns.get(event.agentId) !== event.turnId ||
        this.failedAgents.has(event.agentId);
      this.activeTurns.set(event.agentId, event.turnId);
      this.failedAgents.delete(event.agentId);
      return changed;
    } else if (event.type === "turn-completed") {
      let changed = false;
      if (this.activeTurns.get(event.agentId) === event.turnId) {
        this.activeTurns.delete(event.agentId);
        changed = true;
      }
      if (event.status === "failed" && !this.failedAgents.has(event.agentId)) {
        this.failedAgents.add(event.agentId);
        changed = true;
      }
      return changed;
    }
    return false;
  }

  private trackRequests(event: RemoteTeamEvent): boolean {
    const same = (requestId: string | number) => (entry: { requestId: string | number }) =>
      String(entry.requestId) === String(requestId);
    const takeover = (request: BrowserTakeoverRequest): OpenBotPendingTakeover => ({
      requestId: request.requestId,
      agentId: request.agentId,
      threadId: request.threadId,
      tabId: request.tabId,
    });
    if (event.type === "runtime-snapshot") {
      const known = this.approvals;
      this.approvals = event.snapshot.pendingApprovals.map(
        // The snapshot shortens long commands; keep the full text that is already here.
        (entry) => known.find(same(entry.requestId)) ?? mapApproval(entry),
      );
      this.takeovers = event.snapshot.pendingBrowserTakeovers.map(takeover);
      for (const entry of event.snapshot.pendingApprovals) {
        if (entry.truncated && !known.some(same(entry.requestId))) this.readFullApproval(entry);
      }
      return true;
    } else if (event.type === "approval") {
      const { approval } = event;
      this.approvals = [
        ...this.approvals.filter((entry) => !same(approval.requestId)(entry)),
        mapApproval(approval),
      ];
      return true;
    } else if (event.type === "agent-input-resolved" && event.kind === "approval") {
      const next = this.approvals.filter((entry) => !same(event.requestId)(entry));
      if (next.length === this.approvals.length) return false;
      this.approvals = next;
      return true;
    } else if (event.type === "browser-takeover-requested") {
      const { request } = event;
      this.takeovers = [
        ...this.takeovers.filter((entry) => !same(request.requestId)(entry)),
        takeover(request),
      ];
      return true;
    } else if (event.type === "browser-takeover-resolved") {
      const next = this.takeovers.filter((entry) => !same(event.requestId)(entry));
      if (next.length === this.takeovers.length) return false;
      this.takeovers = next;
      return true;
    }
    return false;
  }

  /** Nobody should approve a command they can only see the start of. */
  private readFullApproval(entry: AgentApproval): void {
    const ws = this.workspace;
    const { agentId, requestId } = entry;
    // Hidden until the whole text is here.
    this.approvals = this.approvals.filter((known) => known.requestId !== requestId);
    if (!ws) return;
    void runTeamEffect(readPendingApproval(ws.request, { agentId, requestId }))
      .then((approval) => {
        if (this.workspace !== ws) return;
        this.approvals = [
          ...this.approvals.filter((known) => known.requestId !== requestId),
          mapApproval(approval),
        ];
        this.publish();
      })
      .catch(() => undefined);
  }

  private trackChanges(event: RemoteTeamEvent): boolean {
    const topics = CHANGED_BY[event.type];
    if (!topics) return false;
    const next = { ...this.changes };
    for (const topic of topics) next[topic] += 1;
    this.changes = next;
    return true;
  }

  private async listServers(current: HostConnection): Promise<void> {
    await forgetHostList();
    const hosts = await current.listHosts();
    this.server = { ...this.server, hosts, status: hosts.length ? "connecting" : "empty" };
    this.publish();
    if (!hosts.length) return;
    const saved = await readServerId();
    const shown = hosts.filter((entry) => entry.hidden !== true);
    const initial = shown.find((entry) => entry.hostId === saved) ?? shown[0] ?? hosts[0];
    if (initial) await this.openFirstServer(initial, shown);
  }

  private async openFirstServer(initial: RemoteTeamHost, shown: RemoteTeamHost[]): Promise<void> {
    if ((await this.open(initial.hostId)) !== "off") return;
    const others = shown.filter((entry) => entry.hostId !== initial.hostId);
    for (const entry of others) {
      const result = await this.open(entry.hostId, "fallback");
      if (result === "open" || result === "stale") return;
    }
    this.server = {
      ...this.server,
      hostId: initial.hostId,
      status: "failed",
      offline: true,
      message: this.server.message,
    };
    const current = this.attempt;
    await this.connection?.disconnect();
    // The user may have opened another server or signed out meanwhile.
    if (current !== this.attempt) return;
    this.reconnects.waitForServer(initial.hostId);
    this.publish();
  }

  private async open(
    hostId: string,
    choice: "chosen" | "fallback" = "chosen",
  ): Promise<"open" | "off" | "failed" | "stale"> {
    if (!this.session) return "failed";
    const current = ++this.attempt;
    this.reconnects.restart();
    const target = this.server.hosts.find((entry) => entry.hostId === hostId);
    if (!target || !this.connection) return "failed";
    this.clearWorkspace();
    this.activeTurns.clear();
    this.failedAgents.clear();
    this.attachments.clear();
    this.approvals = [];
    this.takeovers = [];
    this.server = {
      ...this.server,
      hostId,
      status: "connecting",
      message: null,
      offline: false,
    };
    this.activeView = { kind: "connecting" };
    this.publish();
    if (choice === "chosen") await saveServerId(hostId);
    if (current !== this.attempt) return "stale";
    try {
      this.reconnects.connecting();
      const granted = await this.connection.connect(target);
      if (current !== this.attempt) return "stale";
      this.server = { ...this.server, offline: this.reconnects.loss !== null };
      return await this.showWorkspace(this.connection, target, granted, current);
    } catch (error) {
      if (current !== this.attempt) return "stale";
      this.server = {
        ...this.server,
        status: "failed",
        message: error instanceof Error ? error.message : "Offline",
      };
      const off = hostProblem(error) === "server_off";
      if (off && choice === "chosen") this.reconnects.waitForServer(hostId);
      this.publish();
      return off ? "off" : "failed";
    }
  }

  private async showWorkspace(
    current: HostConnection,
    target: RemoteTeamHost,
    granted: readonly string[],
    started: number,
  ): Promise<"open" | "stale"> {
    const next = createWorkspace(current.request, granted, current.download, current.transcribe, {
      role: target.role,
      send: current.sendSync,
    });
    // Lost before this workspace existed: tell it, so its sync starts again once online.
    if (this.reconnects.loss) next.connection(this.reconnects.loss);
    this.threads.openWorkspace(this.server.offline);
    this.workspace = next;
    this.granted = granted;
    this.channelPictures = new ChannelPictures(next.request, granted, () => {
      if (this.workspace !== next) return;
      this.dirtyChannels = true;
      this.publish();
    });
    this.capabilities = {
      ...readCapabilities(granted, canAdministerServer(target.role)),
      channels: next.channelsAvailable(),
    };
    this.models = [];
    this.routineRunErrors = {};
    this.lookedUpRoutineRuns.clear();
    this.lastRoutineScanKey = "";
    this.disposeWorkspaceSync?.();
    const queueWorkspacePublish = () => {
      if (this.workspace === next) this.schedulePublish();
    };
    this.disposeWorkspaceSync = createRoot((dispose) => {
      // Split reactive subscriptions by domain so chat deltas never rebuild sidebar slices.
      createEffect(
        () => {
          const state = next.state;
          return [
            state.status,
            state.agents
              .map(
                (a) =>
                  `${a.id}:${a.name}:${a.title}:${a.provider}:${a.model}:${a.reasoningEffort}:${a.updatedAt ?? ""}:${a.preview ?? ""}:${a.avatarUrl ?? ""}`,
              )
              .join(","),
            Object.entries(state.folderOf)
              .map(([k, v]) => `${k}=${v}`)
              .join(","),
            state.pins.map((p) => `${p.kind}:${p.id}`).join(","),
            Object.values(state.pictures)
              .map((picture) => picture.url)
              .join(","),
            JSON.stringify(state.colors),
            Object.entries(state.unread)
              .map(([k, v]) => `${k}=${v}`)
              .join(","),
          ].join("||");
        },
        () => {
          this.dirtyAgents = true;
          queueWorkspacePublish();
        },
      );
      createEffect(
        () => next.state.folders.map((f) => `${f.id}:${f.name}:${f.depth}`).join(","),
        () => {
          this.dirtyFolders = true;
          queueWorkspacePublish();
        },
      );
      createEffect(
        () => {
          const state = next.state;
          return [
            state.channels
              .map(
                (c) =>
                  `${c.id}:${c.name}:${c.unreadCount}:${c.activeTasks}:${c.lastMessage?.at ?? ""}:${c.imageUrl ?? ""}:${c.icon?.name ?? ""}:${c.icon?.hue ?? ""}`,
              )
              .join(","),
            state.pins.map((p) => `${p.kind}:${p.id}`).join(","),
            Object.entries(state.folderOf)
              .map(([k, v]) => `${k}=${v}`)
              .join(","),
          ].join("||");
        },
        () => {
          this.dirtyChannels = true;
          queueWorkspacePublish();
        },
      );
      createEffect(
        () => next.state.prompts.map((prompt) => `${prompt.requestId}:${prompt.agentId}`).join(","),
        () => {
          this.dirtyPrompts = true;
          this.dirtyAgents = true;
          queueWorkspacePublish();
        },
      );
      createEffect(
        () => {
          const state = next.state;
          const chat = state.chat;
          if (!chat) return "";
          const lastMsg = chat.messages.at(-1);
          let attachKey = "";
          for (const msg of chat.messages) {
            if (!msg.attachments?.length) continue;
            for (const file of msg.attachments) {
              attachKey += `${file.id}:${next.media.url(file.id) ?? ""},`;
            }
          }
          const threads = (state.threads[chat.agentId] ?? [])
            .map((task) => `${task.id}:${task.title}:${task.state}`)
            .join(",");
          return `${chat.draftThread}:${chat.agentId}:${chat.taskId ?? ""}:${chat.status}:${chat.revision}:${chat.sending}:${chat.activeTurnId ?? ""}:${chat.error ?? ""}:${chat.messages.length}:${lastMsg?.text.length ?? 0}:${lastMsg?.status ?? ""}||${threads}||${attachKey}`;
        },
        () => {
          this.dirtyChat = true;
          const chat = next.state.chat;
          if (chat) {
            const scanKey = `${chat.agentId}:${chat.taskId ?? ""}:${chat.status}:${chat.messages.length}`;
            if (scanKey !== this.lastRoutineScanKey) {
              this.lastRoutineScanKey = scanKey;
              this.loadRoutineRunErrors(current, next, started);
            }
          }
          queueWorkspacePublish();
        },
      );
      createEffect(
        () => {
          const channel = next.state.channel;
          if (!channel) return "";
          const lastChMsg = channel.messages.at(-1);
          let attachKey = "";
          for (const entry of channel.messages) {
            if (!entry.message.attachments?.length) continue;
            for (const file of entry.message.attachments) {
              attachKey += `${file.id}:${next.media.url(file.id) ?? ""},`;
            }
          }
          return `${channel.channelId}:${channel.status}:${channel.sending}:${channel.error ?? ""}:${channel.messages.length}:${lastChMsg?.id ?? ""}||${attachKey}`;
        },
        () => {
          this.dirtyChannel = true;
          queueWorkspacePublish();
        },
      );
      return dispose;
    });
    this.server = { ...this.server, status: "ready", message: null };
    this.reconnects.recover();
    await next.load();
    if (started !== this.attempt) return "stale";
    void next.settings
      .catalog()
      .then(({ models }) => {
        if (started !== this.attempt) return;
        this.models = models.map((m) => ({
          id: m.id,
          name: m.name,
          provider: String(m.provider),
          defaultReasoningEffort: String(m.defaultReasoningEffort),
          supportedReasoningEfforts: (m.supportedReasoningEfforts ?? []).map(String),
        }));
        this.publish();
      })
      .catch(() => undefined);
    this.applyWanted(next);
    this.publish();
    return "open";
  }

  private loadRoutineRunErrors(
    connection: HostConnection,
    workspace: Workspace,
    started: number,
  ): void {
    const chat = workspace.state.chat;
    if (!chat) return;
    const routinesToFetch = new Map<string, string[]>();
    for (const message of chat.messages) {
      if (
        message.author !== "system" ||
        !message.itemType?.startsWith("routine-run-event:failed:")
      ) {
        continue;
      }
      const [, routineId, runId] = message.itemType.slice("routine-run-event:".length).split(":");
      if (!routineId || !runId) continue;
      if (this.lookedUpRoutineRuns.has(runId)) continue;
      this.lookedUpRoutineRuns.add(runId);
      const list = routinesToFetch.get(routineId) ?? [];
      list.push(runId);
      routinesToFetch.set(routineId, list);
    }
    const agentId = chat.agentId;
    for (const [routineId, runIds] of routinesToFetch) {
      const path = `/v1/agents/${encodeURIComponent(agentId)}/routines/${encodeURIComponent(routineId)}/runs?limit=50`;
      void connection
        .request("GET", path, (value) => value)
        .then((payload) => {
          if (started !== this.attempt || this.workspace !== workspace || !Array.isArray(payload)) {
            return;
          }
          let changed = false;
          for (const entry of payload) {
            if (
              entry &&
              typeof entry === "object" &&
              "id" in entry &&
              "status" in entry &&
              "error" in entry &&
              typeof entry.id === "string" &&
              entry.status === "failed" &&
              typeof entry.error === "string" &&
              entry.error.trim().length > 0 &&
              this.routineRunErrors[entry.id] !== entry.error
            ) {
              this.routineRunErrors = { ...this.routineRunErrors, [entry.id]: entry.error };
              changed = true;
            }
          }
          if (changed) {
            this.dirtyChat = true;
            this.publish();
          }
        })
        .catch(() => {
          if (started === this.attempt) {
            for (const runId of runIds) this.lookedUpRoutineRuns.delete(runId);
          }
        });
    }
  }

  async retryHost(): Promise<void> {
    const hostId = this.server.hostId;
    if (hostId) await this.open(hostId);
    else if (this.connection) await this.listServers(this.connection);
    else await this.bootServerView();
  }

  listServersAgain(): Promise<void> {
    return this.connection ? this.listServers(this.connection) : this.bootServerView();
  }

  touch(): void {
    this.markAllWorkspaceSlicesDirty();
    this.publish();
  }
}

export function createOpenBotBridge(options?: { readonly apiBaseUrl?: string }): OpenBotBridge {
  return new BridgeController(options?.apiBaseUrl);
}
