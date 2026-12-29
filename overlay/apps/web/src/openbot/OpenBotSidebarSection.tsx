import { useOpenBotData } from "./useOpenBotData";
import {
  shortcutDrag,
  Shortcuts,
  emptyShortcuts,
  shortcutKey,
  draggedShortcut,
} from "./sidebarShortcuts";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import {
  GripVerticalIcon,
  BotIcon,
  MessageSquareIcon,
  XIcon,
  CalendarClockIcon,
  LayoutDashboardIcon,
  MailIcon,
  SettingsIcon,
  StoreIcon,
  ChevronDownIcon,
  Hash,
  Plus,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-react";
import { memo, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { formatCompactRelativeTime } from "@t3tools/client-runtime/relative-time";
import { T, useGT, useMessages } from "gt-react";

import { cn } from "../lib/utils";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useNowMinute } from "../hooks/useNowMinute";
import { Button } from "../components/ui/button";
import { Spinner } from "../components/ui/spinner";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../components/ui/menu";
import { PreviewCard, PreviewCardPopup, PreviewCardTrigger } from "../components/ui/preview-card";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { SidebarGroup } from "../components/ui/sidebar";
import { OpenBotAvatar } from "./OpenBotAvatar";
import { OpenBotChannelIcon } from "./OpenBotChannelIcon";
import {
  type OpenBotSidebarSnapshot,
  useOpenBotBridge,
  useOpenBotSidebarSnapshot,
} from "./OpenBotProvider";
import type {
  OpenBotAgentSummary,
  OpenBotAgentThreads,
  OpenBotBridge,
  OpenBotChannelSummary,
  OpenBotConnectionStatus,
} from "./openbot-api.types";
import {
  activeThreadListed,
  hasMoreSidebarThreads,
  resolveActiveThreadId,
  sidebarBotIsCurrent,
  visibleSidebarAgentIds,
  visibleSidebarThreads,
} from "./sidebarThreads";
import { observeResize } from "~/lib/observeResize";
import { TILE_GAP, tileRowSizes } from "./tileRows";
import { useBotsInThreads } from "./useBotsInThreads";

const COLLAPSED_KEY = "t3-openbot:sidebar-collapsed";
const COLLAPSED_FOLDERS_KEY = "t3-openbot:collapsed-folders";
const EXPANDED_AGENTS_KEY = "t3-openbot:expanded-agents";
const HIDDEN_ITEMS_KEY = "t3-openbot:hidden-items";
const LAYOUT_KEY = "t3-openbot:sidebar-layout";
const TILE_NAMES_KEY = "t3-openbot:tile-names";
const HOVER_PREFETCH_DELAY_MS = 60;

const HiddenItems = Schema.Array(Schema.String);
const Layout = Schema.Literals(["list", "tiles"]);
const NOTHING_HIDDEN: readonly string[] = [];

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function readCollapsedFolders(): ReadonlySet<string> {
  try {
    const raw = localStorage.getItem(COLLAPSED_FOLDERS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? new Set(parsed.filter((entry): entry is string => typeof entry === "string"))
      : new Set();
  } catch {
    return new Set();
  }
}

function writeCollapsedFolders(next: ReadonlySet<string>): void {
  try {
    localStorage.setItem(COLLAPSED_FOLDERS_KEY, JSON.stringify([...next]));
  } catch {
    /* ignore */
  }
}

function readExpandedAgents(): ReadonlySet<string> {
  try {
    const raw = localStorage.getItem(EXPANDED_AGENTS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? new Set(parsed.filter((entry): entry is string => typeof entry === "string"))
      : new Set();
  } catch {
    return new Set();
  }
}

function writeExpandedAgents(next: ReadonlySet<string>): void {
  try {
    localStorage.setItem(EXPANDED_AGENTS_KEY, JSON.stringify([...next]));
  } catch {
    /* ignore */
  }
}

function statusDotClass(status: OpenBotConnectionStatus, offline: boolean): string | null {
  if (status === "proxy_offline" || status === "failed") return "bg-destructive";
  if (status === "ready" && !offline) return null;
  return "bg-warning animate-pulse";
}

function stripPreviewMarkdown(value: string): string {
  return value
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`+/g, "")
    .replace(/\*\*|__|~~/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

type SidebarItem =
  | { readonly kind: "agent"; readonly agent: OpenBotAgentSummary }
  | { readonly kind: "channel"; readonly channel: OpenBotChannelSummary };

function itemKey(item: SidebarItem): string {
  return item.kind === "agent" ? `agent:${item.agent.id}` : `channel:${item.channel.id}`;
}

function itemName(item: SidebarItem): string {
  return item.kind === "agent" ? item.agent.name : item.channel.name;
}

function itemTime(item: SidebarItem): string {
  return (item.kind === "agent" ? item.agent.updatedAt : item.channel.updatedAt) ?? "";
}

function itemUnread(item: SidebarItem): number {
  return item.kind === "agent" ? item.agent.unreadCount : item.channel.unreadCount;
}

function itemFolderId(item: SidebarItem): string | null {
  return item.kind === "agent" ? item.agent.folderId : item.channel.folderId;
}

function itemPinned(item: SidebarItem): boolean {
  return item.kind === "agent" ? item.agent.pinned : item.channel.pinned;
}

function useHoverPrefetch(onPrefetch: (() => void) | undefined) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops a pending prefetch when the row goes away
  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );
  const schedule = () => {
    if (!onPrefetch) return;
    cancel();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      onPrefetch();
    }, HOVER_PREFETCH_DELAY_MS);
  };
  const immediate = (event: { readonly button: number }) => {
    if (event.button !== 0 || !onPrefetch) return;
    cancel();
    onPrefetch();
  };
  return {
    onPointerEnter: schedule,
    onPointerLeave: cancel,
    onFocus: schedule,
    onBlur: cancel,
    onPointerDown: immediate,
  };
}

type OpenBotSidebarBridge = Pick<
  OpenBotBridge,
  | "openSignIn"
  | "openAgent"
  | "openChannel"
  | "retry"
  | "loadAgentThreads"
  | "prefetchAgent"
  | "prefetchChannel"
> & {
  readonly features: Pick<OpenBotBridge["features"], "listDashboardPages">;
};

interface OpenBotSidebarBotsInThreads {
  readonly available: boolean;
  readonly enabled: boolean;
  readonly setEnabled: (next: boolean) => void;
}

interface OpenBotSidebarRowProps {
  readonly icon: ReactNode;
  readonly name: string;
  readonly subtitle: string;
  readonly updatedAt: string | null;
  readonly unreadCount: number;
  readonly active: boolean;
  /** Working, or waiting for an answer. */
  readonly needsAttention: boolean;
  readonly onOpen: () => void;
  readonly onPrefetch?: () => void;
  readonly expanded?: boolean;
  readonly onToggleExpanded?: () => void;
  readonly expandLabel?: string;
  readonly threadsId?: string;
}

const OpenBotSidebarRow = memo(function OpenBotSidebarRow(props: OpenBotSidebarRowProps) {
  const m = useMessages();
  const nowMinute = useNowMinute();
  const prefetchHandlers = useHoverPrefetch(props.onPrefetch);
  const unread = props.unreadCount > 0;
  // As in SidebarThreadRow: rows that are idle and read recede; the rest stand out.
  const recede = !props.active && !unread && !props.needsAttention;
  const time =
    props.updatedAt && !Number.isNaN(Date.parse(props.updatedAt))
      ? formatCompactRelativeTime(props.updatedAt, m, Date.parse(`${nowMinute}:00.000Z`))
      : "";
  return (
    <div
      className={cn(
        "group/sidebar-row flex w-full items-stretch rounded-md transition-colors",
        props.active
          ? "bg-sidebar-row-active light:ring-1 light:ring-inset light:ring-sidebar-border/70"
          : "hover:bg-sidebar-row-hover",
      )}
    >
      <button
        type="button"
        onClick={props.onOpen}
        {...prefetchHandlers}
        aria-current={props.active ? "page" : undefined}
        className="group/sidebar-row flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {props.icon}
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2">
            <span
              className={cn(
                "truncate text-sm leading-tight",
                recede
                  ? "font-normal text-sidebar-foreground/75 group-hover/sidebar-row:text-sidebar-foreground group-focus-visible/sidebar-row:text-sidebar-foreground"
                  : "font-medium text-sidebar-foreground",
              )}
            >
              {props.name}
            </span>
            <span
              className={cn(
                "shrink-0 text-xs tabular-nums",
                recede ? "text-sidebar-muted-foreground/75" : "text-sidebar-muted-foreground",
              )}
            >
              {time}
            </span>
          </span>
          <span className="mt-0.5 flex items-center justify-between gap-2">
            <span
              className={cn(
                "truncate text-xs leading-tight",
                recede
                  ? "text-sidebar-muted-foreground/75 group-hover/sidebar-row:text-sidebar-muted-foreground"
                  : "text-sidebar-muted-foreground",
              )}
            >
              {props.subtitle || "\u00a0"}
            </span>
            {unread ? (
              <span className="shrink-0 rounded-full bg-primary px-1.5 text-3xs font-semibold text-primary-foreground tabular-nums">
                {Math.min(props.unreadCount, 99)}
              </span>
            ) : null}
          </span>
        </span>
      </button>
      {props.onToggleExpanded ? (
        <button
          type="button"
          onClick={props.onToggleExpanded}
          aria-expanded={props.expanded}
          aria-controls={props.expanded ? props.threadsId : undefined}
          aria-label={props.expandLabel}
          className="flex w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground outline-none transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 transition-transform",
              props.expanded ? "" : "-rotate-90",
            )}
          />
        </button>
      ) : null}
    </div>
  );
});

function OpenBotAgentThreadsPanel({
  agent,
  threads,
  bridge,
  activeThreadId,
  threadsId,
  online,
  offline,
  onOpenThread,
}: {
  readonly agent: OpenBotAgentSummary;
  readonly threads: OpenBotAgentThreads | undefined;
  readonly bridge: OpenBotSidebarBridge | null;
  readonly activeThreadId: string | null;
  readonly threadsId: string;
  readonly online: boolean;
  readonly offline: boolean;
  readonly onOpenThread: (taskId: string) => void;
}) {
  const gt = useGT();
  const [showAll, setShowAll] = useState(false);
  const [focusThreadId, setFocusThreadId] = useState<string | null>(null);
  const firstNewThread = useRef<HTMLButtonElement | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves focus to the first thread Show more revealed
  useEffect(() => {
    if (!focusThreadId) return;
    firstNewThread.current?.focus();
  }, [focusThreadId]);

  const available =
    threads !== undefined && threads.status !== "failed" && threads.threads.length > 0;
  if (!online && !available) {
    const message = offline
      ? gt`Offline: threads will load when connected`
      : gt`Waiting for connection…`;
    return (
      <p
        id={threadsId}
        role="status"
        className="ms-6 px-1.5 py-1 text-xs wrap-anywhere text-sidebar-muted-foreground"
      >
        {message}
      </p>
    );
  }
  if (threads?.status === "failed") {
    const failure = threads.error?.trim() ? threads.error : gt`Could not load threads`;
    return (
      <div
        id={threadsId}
        role="alert"
        className="ms-6 flex items-start gap-2 px-1.5 py-1 text-xs text-sidebar-muted-foreground"
      >
        <span className="min-w-0 flex-1 wrap-anywhere">{failure}</span>
        <button
          type="button"
          onClick={() => void bridge?.loadAgentThreads(agent.id)}
          aria-label={gt`Retry loading threads for ${{ name: agent.name }}`}
          className="shrink-0 cursor-pointer rounded-sm px-1 font-medium text-sidebar-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <T>Retry</T>
        </button>
      </div>
    );
  }
  if (
    !threads ||
    ((threads.status === "loading" || threads.status === "reloading") &&
      threads.threads.length === 0)
  ) {
    return (
      <p
        id={threadsId}
        role="status"
        className="ms-6 flex items-center gap-1.5 px-1.5 py-1 text-xs text-sidebar-muted-foreground"
      >
        <Spinner size="xs" role="presentation" aria-label={undefined} aria-hidden="true" />
        <T>Loading threads…</T>
      </p>
    );
  }
  if (threads.threads.length === 0) {
    return (
      <p id={threadsId} className="ms-6 px-1.5 py-1 text-xs text-sidebar-muted-foreground">
        <T>No open threads</T>
      </p>
    );
  }
  const shown = visibleSidebarThreads(threads.threads, showAll, activeThreadId);
  const more = hasMoreSidebarThreads(threads.threads, showAll, activeThreadId);
  const showMore = () => {
    const visibleIds = new Set(shown.map((thread) => thread.id));
    const firstHidden = threads.threads.find((thread) => !visibleIds.has(thread.id));
    setFocusThreadId(firstHidden?.id ?? null);
    setShowAll(true);
  };
  return (
    <ul
      id={threadsId}
      aria-label={gt`Threads for ${{ name: agent.name }}`}
      className="ms-6 flex flex-col gap-0.5 border-s border-sidebar-border/60 ps-2"
    >
      {shown.map((thread) => {
        const active = thread.id === activeThreadId;
        return (
          <li key={thread.id}>
            <SharedTooltipTrigger
              label={thread.title}
              render={
                <button
                  ref={thread.id === focusThreadId ? firstNewThread : undefined}
                  type="button"
                  onClick={() => onOpenThread(thread.id)}
                  aria-current={active ? "page" : undefined}
                  aria-label={thread.working ? gt`${{ title: thread.title }}, working` : undefined}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    active
                      ? "bg-sidebar-row-active font-medium text-sidebar-foreground light:ring-1 light:ring-inset light:ring-sidebar-border/70"
                      : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
                  )}
                />
              }
            >
              <span className="min-w-0 flex-1 truncate">{thread.title}</span>
              {thread.working ? (
                <Spinner
                  size="xs"
                  tone="muted"
                  role="presentation"
                  aria-label={undefined}
                  aria-hidden="true"
                  className="shrink-0"
                />
              ) : null}
            </SharedTooltipTrigger>
          </li>
        );
      })}
      {more ? (
        <li>
          <button
            type="button"
            onClick={showMore}
            className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs text-sidebar-muted-foreground outline-none transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <ChevronDownIcon aria-hidden className="size-3 shrink-0" />
            <T>Show more</T>
          </button>
        </li>
      ) : null}
    </ul>
  );
}

function OpenBotAgentRow({
  agent,
  bridge,
  activeAgent,
  activeThreadId,
  threadsSupported,
  expanded,
  threads,
  online,
  offline,
  onToggleExpanded,
  onOpenAgent,
  onOpenThread,
  onPrefetch,
}: {
  readonly agent: OpenBotAgentSummary;
  readonly bridge: OpenBotSidebarBridge | null;
  readonly activeAgent: boolean;
  readonly activeThreadId: string | null;
  readonly threadsSupported: boolean;
  readonly expanded: boolean;
  readonly threads: OpenBotAgentThreads | undefined;
  readonly online: boolean;
  readonly offline: boolean;
  readonly onToggleExpanded: () => void;
  readonly onOpenAgent: () => void;
  readonly onOpenThread: (taskId: string) => void;
  readonly onPrefetch: () => void;
}) {
  const gt = useGT();
  const threadsId = useId();
  const working = agent.status === "working";
  const threadListed = activeThreadListed(threads, activeThreadId);
  const current = sidebarBotIsCurrent(activeAgent, threadsSupported && expanded, threadListed);
  const expandProps = threadsSupported
    ? {
        expanded,
        onToggleExpanded,
        threadsId,
        expandLabel: expanded
          ? gt`Collapse threads for ${{ name: agent.name }}`
          : gt`Expand threads for ${{ name: agent.name }}`,
      }
    : {};
  return (
    <div className="flex flex-col gap-0.5">
      <OpenBotSidebarRow
        icon={<OpenBotAvatar agent={agent} size={38} />}
        name={agent.name}
        subtitle={
          working ? gt`Working…` : stripPreviewMarkdown(agent.preview) || (agent.title ?? "").trim()
        }
        updatedAt={agent.updatedAt}
        unreadCount={agent.unreadCount}
        active={current}
        needsAttention={agent.pendingPromptCount > 0 || working}
        onOpen={onOpenAgent}
        onPrefetch={onPrefetch}
        {...expandProps}
      />
      {threadsSupported && expanded ? (
        <OpenBotAgentThreadsPanel
          agent={agent}
          threads={threads}
          bridge={bridge}
          activeThreadId={activeThreadId}
          threadsId={threadsId}
          online={online}
          offline={offline}
          onOpenThread={onOpenThread}
        />
      ) : null}
    </div>
  );
}

function ChannelIcon() {
  return (
    <span className="flex size-[38px] shrink-0 items-center justify-center rounded-xl border border-border/60 bg-secondary text-sidebar-muted-foreground">
      <Hash className="size-4" />
    </span>
  );
}

/** What a tile leaves out: who it is and what it said last. */
function TileCard({ item }: { readonly item: SidebarItem }) {
  const gt = useGT();
  const m = useMessages();
  const nowMinute = useNowMinute();
  const updatedAt = itemTime(item);
  const time = Number.isNaN(Date.parse(updatedAt))
    ? ""
    : formatCompactRelativeTime(updatedAt, m, Date.parse(`${nowMinute}:00.000Z`));
  const agent = item.kind === "agent" ? item.agent : null;
  const working =
    item.kind === "agent" ? item.agent.status === "working" : item.channel.activeTasks > 0;
  const text = working
    ? gt`Working…`
    : stripPreviewMarkdown(item.kind === "agent" ? item.agent.preview : item.channel.preview);
  return (
    <div className="flex flex-col gap-2 p-3">
      <div className="flex items-center gap-2.5">
        {agent ? (
          <OpenBotAvatar agent={agent} size={32} showStatusBadge={false} />
        ) : item.kind === "channel" ? (
          <OpenBotChannelIcon
            channel={item.channel}
            size={32}
            fallback={<Hash className="size-4 shrink-0 text-muted-foreground" />}
          />
        ) : null}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{itemName(item)}</span>
          {agent?.title ? (
            <span className="block truncate text-xs text-muted-foreground">{agent.title}</span>
          ) : null}
        </span>
        <span className="shrink-0 self-start text-xs text-muted-foreground tabular-nums">
          {time}
        </span>
      </div>
      {text ? (
        <p className="line-clamp-3 text-xs wrap-anywhere text-muted-foreground">{text}</p>
      ) : null}
    </div>
  );
}

/** One agent or channel as an icon, like a pinned tab in Arc. */
const OpenBotTile = memo(function OpenBotTile({
  item,
  active,
  showName,
  perRow,
  onOpen,
  onPrefetch,
}: {
  readonly item: SidebarItem;
  readonly active: boolean;
  readonly showName: boolean;
  readonly perRow: number;
  readonly onOpen: () => void;
  readonly onPrefetch?: () => void;
}) {
  const gt = useGT();
  const [previewOpen, setPreviewOpen] = useState(false);
  const prefetchHandlers = useHoverPrefetch(onPrefetch);
  const name = itemName(item);
  const unread = itemUnread(item);
  const count = Math.min(unread, 99);
  const handleClick = () => {
    setPreviewOpen(false);
    onOpen();
  };
  return (
    <PreviewCard open={previewOpen} onOpenChange={setPreviewOpen}>
      <PreviewCardTrigger
        delay={350}
        closeDelay={80}
        render={
          <button
            type="button"
            onClick={handleClick}
            {...prefetchHandlers}
            aria-current={active ? "page" : undefined}
            aria-label={unread > 0 ? gt`${{ name }}, unread: ${{ count }}` : name}
            className="group/tile flex min-w-0 grow cursor-pointer flex-col gap-1 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            // A hair under the exact share, so rounding never wraps a tile early.
            style={{ flexBasis: `calc((100% - ${(perRow - 1) * TILE_GAP}px) / ${perRow} - 0.5px)` }}
          />
        }
      >
        <span
          className={cn(
            "relative flex h-12 w-full items-center justify-center rounded-xl transition-colors",
            active
              ? "bg-sidebar-row-active ring-1 ring-inset ring-sidebar-border"
              : "bg-sidebar-foreground/5 group-hover/tile:bg-sidebar-row-hover",
          )}
        >
          {item.kind === "agent" ? (
            <OpenBotAvatar agent={item.agent} size={28} />
          ) : (
            <OpenBotChannelIcon
              channel={item.channel}
              size={28}
              fallback={<Hash className="size-4 text-sidebar-muted-foreground" />}
            />
          )}
          {unread > 0 ? (
            <span className="absolute top-1 right-1 rounded-full bg-primary px-1.5 text-3xs font-semibold text-primary-foreground tabular-nums">
              {count}
            </span>
          ) : null}
        </span>
        {showName ? (
          <span
            className={cn(
              "w-full truncate text-center text-2xs",
              active ? "text-sidebar-foreground" : "text-sidebar-muted-foreground",
            )}
          >
            {name}
          </span>
        ) : null}
      </PreviewCardTrigger>
      <PreviewCardPopup side="right" align="start" sideOffset={10} className="w-64">
        <TileCard item={item} />
      </PreviewCardPopup>
    </PreviewCard>
  );
});

interface OpenBotSidebarSectionProps {
  readonly hidden?: boolean;
}

export function OpenBotSidebarSection({ hidden }: OpenBotSidebarSectionProps) {
  const botsInThreads = useBotsInThreads();
  const snapshot = useOpenBotSidebarSnapshot();
  const bridge = useOpenBotBridge();
  return (
    <OpenBotSidebarView
      hidden={hidden ?? false}
      snapshot={snapshot}
      bridge={bridge}
      botsInThreads={botsInThreads}
    />
  );
}

export interface OpenBotSidebarViewProps {
  readonly hidden: boolean;
  readonly snapshot: OpenBotSidebarSnapshot;
  readonly bridge: OpenBotSidebarBridge | null;
  readonly botsInThreads: OpenBotSidebarBotsInThreads;
}

export function OpenBotSidebarView({
  hidden,
  snapshot,
  bridge,
  botsInThreads,
}: OpenBotSidebarViewProps) {
  const gt = useGT();
  const navigate = useNavigate();
  const header = useRef<HTMLDivElement>(null);
  const host = snapshot.activeHostId;
  const [shortcuts, setShortcuts] = useLocalStorage(
    `t3-openbot:shortcuts:${host}`,
    emptyShortcuts,
    Shortcuts,
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const pages = useOpenBotData(
    menuOpen && snapshot.capabilities?.dashboardPages && bridge ? host : null,
    snapshot.changes.dashboard,
    async () => bridge?.features.listDashboardPages() ?? [],
  );
  const chat = snapshot.activeChat;
  const [over, setOver] = useState(false);
  const activeShortcut = useRouterState({
    select: (state): string | null => {
      if (state.location.pathname !== "/openbot") return null;
      const search = state.location.search as Record<string, unknown>;
      const id = search.view === "dashboard" ? search.id : search.task;
      return typeof id === "string" ? id : null;
    },
  });
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [collapsedFolders, setCollapsedFolders] =
    useState<ReadonlySet<string>>(readCollapsedFolders);
  const [expandedAgents, setExpandedAgents] = useState<ReadonlySet<string>>(readExpandedAgents);
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [hiddenItems, setHiddenItems] = useLocalStorage(
    HIDDEN_ITEMS_KEY,
    NOTHING_HIDDEN,
    HiddenItems,
  );
  const [layout, setLayout] = useLocalStorage(LAYOUT_KEY, "list", Layout);
  const [tileNames, setTileNames] = useLocalStorage(TILE_NAMES_KEY, false, Schema.Boolean);
  const activeRoute = useRouterState({
    select: (state) => {
      if (state.location.pathname !== "/openbot") return "";
      const s = state.location.search as Record<string, unknown>;
      if ((s.kind === "agent" || s.kind === "channel") && typeof s.id === "string") {
        return `${s.kind}:${s.id}`;
      }
      if (typeof s.view === "string") return `view:${s.view}`;
      return "home";
    },
  });

  const activeAgentId = activeRoute.startsWith("agent:") ? activeRoute.slice(6) : null;
  const activeChannelId = activeRoute.startsWith("channel:") ? activeRoute.slice(8) : null;
  const isUtilityRoute = activeRoute.startsWith("view:");
  const activeThreadId = resolveActiveThreadId(
    activeAgentId,
    activeAgentId ? activeShortcut : null,
    snapshot.activeChat,
  );

  const toggleCollapsed = () => {
    setCollapsed((value) => {
      const next = !value;
      try {
        localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const toggleFolder = (folderId: string) => {
    setCollapsedFolders((current) => {
      const next = new Set(current);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      writeCollapsedFolders(next);
      return next;
    });
  };

  const toggleExpanded = (agentId: string) => {
    setExpandedAgents((current) => {
      const next = new Set(current);
      if (next.has(agentId)) next.delete(agentId);
      else next.add(agentId);
      writeExpandedAgents(next);
      return next;
    });
  };

  const everyItem: SidebarItem[] = [
    ...snapshot.agents.map((agent): SidebarItem => ({ kind: "agent", agent })),
    ...snapshot.channels.map((channel): SidebarItem => ({ kind: "channel", channel })),
  ];
  const combinedItems = everyItem.filter((item) => !hiddenItems.includes(itemKey(item)));
  const totalUnread = combinedItems.reduce((sum, item) => sum + itemUnread(item), 0);
  // Tiles keep their places, so they are not sorted by time.
  const tiles = combinedItems.toSorted(
    (left, right) =>
      Number(itemPinned(right)) - Number(itemPinned(left)) ||
      itemName(left).localeCompare(itemName(right)),
  );
  const [tilesWidth, setTilesWidth] = useState(0);
  const tilesRef = (element: HTMLDivElement | null) => {
    if (!element) return;
    const syncWidth = () => setTilesWidth(element.clientWidth);
    syncWidth();
    return observeResize(element, syncWidth);
  };
  const rowSizes = tileRowSizes(tiles.length, tilesWidth);
  const allItems = (
    filter === "unread" ? combinedItems.filter((item) => itemUnread(item) > 0) : combinedItems
  ).toSorted((left, right) => itemTime(right).localeCompare(itemTime(left)));

  const folderIds = new Set(snapshot.folders.map((folder) => folder.id));
  const visibleAgentIdsKey = visibleSidebarAgentIds(
    allItems.map((item) => ({
      kind: item.kind,
      id: item.kind === "agent" ? item.agent.id : item.channel.id,
      pinned: itemPinned(item),
      folderId: itemFolderId(item),
    })),
    folderIds,
    collapsedFolders,
  )
    .sort()
    .join(",");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the OpenBot bridge to load threads for expanded bots the sidebar shows
  useEffect(() => {
    if (
      !bridge ||
      hidden ||
      collapsed ||
      layout !== "list" ||
      snapshot.status !== "ready" ||
      !snapshot.threadsSupported ||
      !snapshot.online
    ) {
      return;
    }
    const visible = new Set(visibleAgentIdsKey ? visibleAgentIdsKey.split(",") : []);
    for (const agentId of expandedAgents) {
      if (!visible.has(agentId)) continue;
      const threads = snapshot.agentThreads[agentId];
      if (threads && threads.status !== "reloading") continue;
      void bridge.loadAgentThreads(agentId);
    }
  }, [
    bridge,
    hidden,
    collapsed,
    layout,
    snapshot.status,
    snapshot.threadsSupported,
    snapshot.online,
    snapshot.agentThreads,
    expandedAgents,
    visibleAgentIdsKey,
  ]);

  const pinnedItems = allItems.filter((item) => itemPinned(item));
  const folderGroups = snapshot.folders
    .map((folder) => ({
      folder,
      items: allItems.filter((item) => !itemPinned(item) && itemFolderId(item) === folder.id),
    }))
    .filter((group) => filter === "all" || group.items.length > 0);
  const unfiledItems = allItems.filter((item) => {
    if (itemPinned(item)) return false;
    const folderId = itemFolderId(item);
    return !folderId || !folderIds.has(folderId);
  });

  if (hidden) return null;

  const goOpenBot = (searchParams: Record<string, string>) => {
    void navigate({
      to: "/openbot",
      search: searchParams,
    });
  };

  const openSignIn = () => {
    bridge?.openSignIn();
    goOpenBot({ view: "sign-in" });
  };

  const openAgent = (agentId: string) => {
    // From an embedded shadow utility screen, let the route change open the chat so its close-back effect cannot race with navigate().
    if (isUtilityRoute) void bridge?.prefetchAgent?.(agentId);
    else bridge?.openAgent(agentId);
    goOpenBot({ kind: "agent", id: agentId });
  };

  const openThread = (agentId: string, taskId: string) => {
    bridge?.openAgent(agentId, taskId);
    goOpenBot({ kind: "agent", id: agentId, task: taskId });
  };

  const openChannel = (channelId: string) => {
    if (isUtilityRoute) void bridge?.prefetchChannel?.(channelId);
    else bridge?.openChannel(channelId);
    goOpenBot({ kind: "channel", id: channelId });
  };

  const prefetchAgent = (agentId: string) => {
    void bridge?.prefetchAgent?.(agentId);
  };

  const prefetchChannel = (channelId: string) => {
    void bridge?.prefetchChannel?.(channelId);
  };

  const renderItem = (item: SidebarItem) => {
    if (item.kind === "agent") {
      const { agent } = item;
      const activeAgent = activeAgentId === agent.id;
      return (
        <OpenBotAgentRow
          key={`agent:${agent.id}`}
          agent={agent}
          bridge={bridge}
          activeAgent={activeAgent}
          activeThreadId={activeAgent ? activeThreadId : null}
          threadsSupported={snapshot.threadsSupported}
          expanded={expandedAgents.has(agent.id)}
          threads={snapshot.agentThreads[agent.id]}
          online={snapshot.online}
          offline={snapshot.offline}
          onToggleExpanded={() => toggleExpanded(agent.id)}
          onOpenAgent={() => openAgent(agent.id)}
          onOpenThread={(taskId) => openThread(agent.id, taskId)}
          onPrefetch={() => prefetchAgent(agent.id)}
        />
      );
    }
    const { channel } = item;
    const working = channel.activeTasks > 0;
    return (
      <OpenBotSidebarRow
        key={`channel:${channel.id}`}
        icon={<OpenBotChannelIcon channel={channel} size={38} fallback={<ChannelIcon />} />}
        name={channel.name}
        subtitle={working ? gt`Working…` : stripPreviewMarkdown(channel.preview)}
        updatedAt={channel.updatedAt}
        unreadCount={channel.unreadCount}
        active={activeChannelId === channel.id}
        needsAttention={working}
        onOpen={() => openChannel(channel.id)}
        onPrefetch={() => prefetchChannel(channel.id)}
      />
    );
  };

  const dotClass = statusDotClass(snapshot.status, snapshot.offline);

  return (
    <SidebarGroup
      role="presentation"
      onDragOver={(event) => {
        if (!draggedShortcut(host, event.dataTransfer)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setOver(true);
      }}
      onDragLeave={(event) => {
        if (!(
          event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)
        ))
          setOver(false);
      }}
      onDrop={(event) => {
        setOver(false);
        const item = draggedShortcut(host, event.dataTransfer);
        if (!item) return;
        event.preventDefault();
        event.stopPropagation();
        setMenuOpen(false);
        setShortcuts([
          item,
          ...shortcuts.filter((entry) => shortcutKey(entry) !== shortcutKey(item)),
        ]);
        if (collapsed) toggleCollapsed();
      }}
    >
      {over ? (
        <div className="pointer-events-none absolute inset-0 rounded-lg ring-1 ring-inset ring-primary" />
      ) : null}
      <div
        ref={header}
        className="flex h-8 items-center gap-1 px-2 text-xs font-medium text-sidebar-muted-foreground"
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
          onClick={toggleCollapsed}
          aria-expanded={!collapsed}
        >
          {dotClass ? <span className={cn("size-1.5 shrink-0 rounded-full", dotClass)} /> : null}
          <span className="truncate">
            <T>OpenBot</T>
          </span>
          {snapshot.activeHostName ? (
            <span className="truncate rounded-md bg-accent px-1.5 py-0.5 text-3xs font-medium text-sidebar-muted-foreground">
              {snapshot.activeHostName}
            </span>
          ) : null}
          {totalUnread > 0 && collapsed ? (
            <span className="ml-auto rounded-full bg-primary px-1.5 text-3xs font-semibold text-primary-foreground tabular-nums">
              {totalUnread}
            </span>
          ) : null}
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
              !(totalUnread > 0 && collapsed) && "ml-auto",
              collapsed && "-rotate-90",
            )}
          />
        </button>
        {snapshot.status === "ready" && everyItem.length > 0 ? (
          <Menu modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
            <MenuTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Sidebar view`}
                />
              }
            >
              <SlidersHorizontal className="size-3.5" />
            </MenuTrigger>
            <MenuPopup side="right" anchor={header} sideOffset={10} align="start" className="w-56">
              {snapshot.capabilities?.dashboard ? (
                <MenuItem onClick={() => goOpenBot({ view: "dashboard" })}>
                  <LayoutDashboardIcon />
                  <T>Dashboard</T>
                </MenuItem>
              ) : null}
              {pages.data?.map((page) => (
                <MenuItem
                  key={page.id}
                  className="cursor-grab"
                  {...shortcutDrag(host, { id: page.id, title: page.title, agentId: null })}
                  onClick={() => goOpenBot({ view: "dashboard", id: page.id })}
                >
                  <GripVerticalIcon />
                  <span className="truncate">{page.title}</span>
                </MenuItem>
              ))}
              {chat && chat.threads?.length ? (
                <MenuGroup>
                  <MenuGroupLabel>
                    <T>Threads</T>
                  </MenuGroupLabel>
                  {chat.threads.map((thread) => (
                    <MenuItem
                      key={thread.id}
                      className="cursor-grab"
                      {...shortcutDrag(host, {
                        id: thread.id,
                        title: thread.title,
                        agentId: chat.agentId,
                      })}
                      onClick={() => {
                        bridge?.openAgent(chat.agentId, thread.id);
                        goOpenBot({ kind: "agent", id: chat.agentId, task: thread.id });
                      }}
                    >
                      <GripVerticalIcon />
                      <span className="truncate">{thread.title}</span>
                    </MenuItem>
                  ))}
                </MenuGroup>
              ) : null}
              {snapshot.capabilities?.email ? (
                <MenuItem onClick={() => goOpenBot({ view: "email" })}>
                  <MailIcon />
                  <T>Email</T>
                </MenuItem>
              ) : null}
              {snapshot.capabilities?.calendar || snapshot.capabilities?.workflows ? (
                <MenuItem onClick={() => goOpenBot({})}>
                  <CalendarClockIcon />
                  <T>Up next and workflows</T>
                </MenuItem>
              ) : null}
              {snapshot.capabilities?.apps ||
              snapshot.capabilities?.installAgents ||
              snapshot.capabilities?.installSkills ? (
                <MenuItem onClick={() => goOpenBot({ view: "marketplace" })}>
                  <StoreIcon />
                  <T>Marketplace</T>
                </MenuItem>
              ) : null}
              <MenuItem onClick={() => goOpenBot({ view: "settings" })}>
                <SettingsIcon />
                <T>OpenBot settings</T>
              </MenuItem>
              <MenuSeparator />
              <MenuRadioGroup
                value={layout}
                onValueChange={(value) => setLayout(value === "tiles" ? "tiles" : "list")}
              >
                <MenuRadioItem value="list">
                  <T>List</T>
                </MenuRadioItem>
                <MenuRadioItem value="tiles">
                  <T>Tiles</T>
                </MenuRadioItem>
              </MenuRadioGroup>
              {layout === "tiles" ? (
                <MenuCheckboxItem
                  checked={tileNames}
                  onCheckedChange={(checked) => setTileNames(checked)}
                >
                  <T>Names under tiles</T>
                </MenuCheckboxItem>
              ) : null}
              {botsInThreads.available ? (
                <>
                  <MenuSeparator />
                  <MenuCheckboxItem
                    checked={botsInThreads.enabled}
                    onCheckedChange={botsInThreads.setEnabled}
                  >
                    <T>@ bots in threads</T>
                  </MenuCheckboxItem>
                </>
              ) : null}
              <MenuSeparator />
              <MenuGroup>
                <MenuGroupLabel>
                  <T>Show in sidebar</T>
                </MenuGroupLabel>
                {everyItem.map((item) => {
                  const key = itemKey(item);
                  return (
                    <MenuCheckboxItem
                      key={key}
                      checked={!hiddenItems.includes(key)}
                      onCheckedChange={(checked) =>
                        setHiddenItems((current) =>
                          checked
                            ? current.filter((entry) => entry !== key)
                            : [...current.filter((entry) => entry !== key), key],
                        )
                      }
                    >
                      <span className="block truncate">{itemName(item)}</span>
                    </MenuCheckboxItem>
                  );
                })}
              </MenuGroup>
            </MenuPopup>
          </Menu>
        ) : null}
        {snapshot.status === "ready" ? (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`New in OpenBot`}
                />
              }
            >
              <Plus className="size-3.5" />
            </MenuTrigger>
            <MenuPopup side="right" anchor={header} sideOffset={10} align="start">
              <MenuItem onClick={() => goOpenBot({ view: "new-agent" })}>
                <BotIcon />
                <T>New agent</T>
              </MenuItem>
              {snapshot.capabilities?.channels ? (
                <MenuItem onClick={() => goOpenBot({ view: "new-channel" })}>
                  <Hash />
                  <T>New channel</T>
                </MenuItem>
              ) : null}
            </MenuPopup>
          </Menu>
        ) : null}
      </div>

      {!collapsed && snapshot.status === "ready" && host
        ? shortcuts.map((item) => {
            const agentId = item.agentId;
            const Icon = agentId ? MessageSquareIcon : LayoutDashboardIcon;
            const active = agentId
              ? activeAgentId === agentId && activeShortcut === item.id
              : activeRoute === "view:dashboard" && activeShortcut === item.id;
            return (
              <div
                key={shortcutKey(item)}
                className={cn(
                  "group/shortcut mx-1 flex items-center rounded-md hover:bg-sidebar-row-hover",
                  active && "bg-accent",
                )}
              >
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1 text-sm"
                  onClick={() => {
                    if (agentId) {
                      bridge?.openAgent(agentId, item.id);
                      goOpenBot({ kind: "agent", id: agentId, task: item.id });
                    } else goOpenBot({ view: "dashboard", id: item.id });
                  }}
                >
                  <Icon className="size-3.5 shrink-0" />
                  <span className="truncate">{item.title}</span>
                </button>
                <div className="opacity-0 group-hover/shortcut:opacity-100 focus-within:opacity-100">
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt`Unpin ${{ title: item.title }}`}
                    onClick={() =>
                      setShortcuts(
                        shortcuts.filter((entry) => shortcutKey(entry) !== shortcutKey(item)),
                      )
                    }
                  >
                    <XIcon />
                  </Button>
                </div>
              </div>
            );
          })
        : null}
      {!collapsed ? (
        <div className="mt-0.5 flex flex-col gap-1.5 px-1">
          {snapshot.status === "failed" || snapshot.status === "proxy_offline" ? (
            <div className="flex items-center gap-2 px-2 py-1 text-xs text-sidebar-muted-foreground">
              <span className="min-w-0 flex-1 wrap-anywhere">
                {snapshot.status === "proxy_offline"
                  ? gt`The OpenBot connector is not running. Trying again…`
                  : (snapshot.error ?? gt`Could not connect to OpenBot`)}
              </span>
              {bridge ? (
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Try again`}
                  onClick={() => void bridge.retry()}
                >
                  <RefreshCw className="size-3" />
                </Button>
              ) : null}
            </div>
          ) : null}

          {snapshot.status === "loading" ||
          snapshot.status === "listing" ||
          snapshot.status === "connecting" ? (
            <p role="status" className="px-2 py-1 text-xs text-sidebar-muted-foreground">
              {gt`Connecting…`}
            </p>
          ) : null}

          {snapshot.status === "signed_out" || snapshot.status === "empty" ? (
            <button
              type="button"
              onClick={snapshot.status === "empty" ? () => goOpenBot({}) : openSignIn}
              className="flex w-full cursor-pointer items-center rounded-md px-2 py-1.5 text-left text-sm font-medium text-sidebar-foreground outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              {snapshot.status === "empty" ? gt`No OpenBot server yet` : gt`Connect OpenBot`}
            </button>
          ) : null}

          {snapshot.status === "ready" && layout === "tiles" ? (
            <div ref={tilesRef} className="flex flex-wrap pt-0.5" style={{ gap: TILE_GAP }}>
              {tiles.map((item, index) => (
                <OpenBotTile
                  key={itemKey(item)}
                  item={item}
                  showName={tileNames}
                  perRow={rowSizes[index] ?? 1}
                  active={
                    item.kind === "agent"
                      ? item.agent.id === activeAgentId
                      : item.channel.id === activeChannelId
                  }
                  onOpen={() =>
                    item.kind === "agent" ? openAgent(item.agent.id) : openChannel(item.channel.id)
                  }
                  onPrefetch={() =>
                    item.kind === "agent"
                      ? prefetchAgent(item.agent.id)
                      : prefetchChannel(item.channel.id)
                  }
                />
              ))}
            </div>
          ) : null}

          {snapshot.status === "ready" && layout === "list" ? (
            <>
              <div className="flex items-center gap-3 border-b border-sidebar-border/60 px-2 pb-1 text-xs">
                <button
                  type="button"
                  onClick={() => setFilter("all")}
                  className={cn(
                    "-mb-1 cursor-pointer border-b-2 pb-1 font-medium transition-colors",
                    filter === "all"
                      ? "border-sidebar-foreground text-sidebar-foreground"
                      : "border-transparent text-sidebar-muted-foreground hover:text-sidebar-foreground",
                  )}
                >
                  <T>All</T>
                </button>
                <button
                  type="button"
                  onClick={() => setFilter("unread")}
                  className={cn(
                    "-mb-1 cursor-pointer border-b-2 pb-1 font-medium transition-colors",
                    filter === "unread"
                      ? "border-sidebar-foreground text-sidebar-foreground"
                      : "border-transparent text-sidebar-muted-foreground hover:text-sidebar-foreground",
                  )}
                >
                  <T>Unread</T>
                  {totalUnread > 0 ? ` (${totalUnread})` : ""}
                </button>
              </div>

              {pinnedItems.length > 0 ? (
                <div className="flex flex-col gap-0.5">{pinnedItems.map(renderItem)}</div>
              ) : null}

              {folderGroups.map(({ folder, items }) => {
                const isFolderClosed = collapsedFolders.has(folder.id);
                const hasActiveChild = items.some((entry) =>
                  entry.kind === "agent"
                    ? entry.agent.id === activeAgentId
                    : entry.channel.id === activeChannelId,
                );
                const hasAttention =
                  isFolderClosed &&
                  items.some(
                    (entry) => entry.kind === "agent" && (entry.agent.pendingPromptCount ?? 0) > 0,
                  );
                const hasFailed =
                  isFolderClosed &&
                  items.some((entry) => entry.kind === "agent" && entry.agent.status === "failed");
                const hasUnread = isFolderClosed && items.some((entry) => itemUnread(entry) > 0);
                const hasWorking =
                  isFolderClosed &&
                  items.some((entry) =>
                    entry.kind === "agent"
                      ? entry.agent.status === "working"
                      : entry.channel.activeTasks > 0,
                  );
                const folderDotClass = hasAttention
                  ? "bg-warning"
                  : hasFailed
                    ? "bg-error"
                    : hasUnread
                      ? "bg-success"
                      : hasWorking
                        ? "bg-info"
                        : null;
                // Matches T3 Code's SidebarThreadGroup header + SidebarThreadRow outline connector verbatim.
                return (
                  <div
                    key={folder.id}
                    className="flex flex-col"
                    style={folder.depth > 0 ? { paddingLeft: folder.depth * 12 } : undefined}
                  >
                    <div className="group/thread-group relative flex h-8 shrink-0 items-center pt-0.5">
                      <button
                        type="button"
                        aria-expanded={!isFolderClosed}
                        onClick={() => toggleFolder(folder.id)}
                        className={cn(
                          "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md ps-1.5 pe-2.5 text-left text-sm font-medium outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                          hasActiveChild
                            ? "text-sidebar-foreground"
                            : "text-sidebar-foreground/75 hover:text-sidebar-foreground",
                        )}
                      >
                        <ChevronDownIcon
                          aria-hidden
                          className={cn(
                            "size-3 shrink-0 text-icon-muted transition-transform",
                            isFolderClosed && "-rotate-90",
                          )}
                        />
                        <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                        {folderDotClass ? (
                          <span className={cn("size-1.5 shrink-0 rounded-full", folderDotClass)} />
                        ) : null}
                        {items.length > 0 ? (
                          <span className="flex min-w-3 justify-center text-xs font-normal text-secondary-label tabular-nums">
                            {items.length}
                          </span>
                        ) : null}
                      </button>
                    </div>

                    {!isFolderClosed && items.length > 0 ? (
                      <ul className="flex flex-col">
                        {items.map((entry, idx) => {
                          const isLast = idx === items.length - 1;
                          return (
                            <li
                              key={
                                entry.kind === "agent"
                                  ? `folder-agent:${entry.agent.id}`
                                  : `folder-channel:${entry.channel.id}`
                              }
                              className="relative list-none ps-5"
                            >
                              <span
                                aria-hidden
                                className={cn(
                                  "pointer-events-none absolute start-3 -top-px bottom-0 w-2 text-sidebar-foreground",
                                  hasActiveChild ? "opacity-40" : "opacity-20",
                                )}
                              >
                                {isLast ? null : (
                                  <span className="absolute inset-y-0 start-0 w-px bg-current" />
                                )}
                                <span className="absolute start-0 top-0 h-[calc(--spacing(5)+1px)] w-full rounded-es border-s border-b border-current" />
                              </span>
                              {renderItem(entry)}
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                  </div>
                );
              })}

              {unfiledItems.length > 0 ? (
                <div className="flex flex-col gap-0.5">{unfiledItems.map(renderItem)}</div>
              ) : null}

              {allItems.length === 0 && filter === "unread" ? (
                <p className="px-2 py-2 text-xs text-sidebar-muted-foreground">
                  <T>All caught up.</T>
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      <div className="mx-3 mt-2 border-b border-sidebar-border" />
    </SidebarGroup>
  );
}
