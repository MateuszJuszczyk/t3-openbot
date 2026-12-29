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
import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatCompactRelativeTime } from "@t3tools/client-runtime/relative-time";
import { T, useGT, useMessages } from "gt-react";

import { cn } from "../lib/utils";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useNowMinute } from "../hooks/useNowMinute";
import { Button } from "../components/ui/button";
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
import { SidebarGroup } from "../components/ui/sidebar";
import { OpenBotAvatar } from "./OpenBotAvatar";
import { useOpenBotBridge, useOpenBotSelector, useOpenBotSidebarSnapshot } from "./OpenBotProvider";
import type {
  OpenBotAgentSummary,
  OpenBotChannelSummary,
  OpenBotConnectionStatus,
} from "./openbot-api.types";
import { observeResize } from "~/lib/observeResize";
import { TILE_GAP, tileRowSizes } from "./tileRows";
import { useBotsInThreads } from "./useBotsInThreads";

const COLLAPSED_KEY = "t3-openbot:sidebar-collapsed";
const COLLAPSED_FOLDERS_KEY = "t3-openbot:collapsed-folders";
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
  const cancel = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);
  useEffect(() => cancel, [cancel]);
  const schedule = useCallback(() => {
    if (!onPrefetch) return;
    cancel();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      onPrefetch();
    }, HOVER_PREFETCH_DELAY_MS);
  }, [cancel, onPrefetch]);
  const immediate = useCallback(
    (event: { readonly button: number }) => {
      if (event.button !== 0 || !onPrefetch) return;
      cancel();
      onPrefetch();
    },
    [cancel, onPrefetch],
  );
  return {
    onPointerEnter: schedule,
    onPointerLeave: cancel,
    onFocus: schedule,
    onBlur: cancel,
    onPointerDown: immediate,
  };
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
    <button
      type="button"
      onClick={props.onOpen}
      {...prefetchHandlers}
      aria-current={props.active ? "page" : undefined}
      className={cn(
        "group/sidebar-row flex w-full cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        props.active
          ? "bg-sidebar-row-active light:ring-1 light:ring-inset light:ring-sidebar-border/70"
          : "hover:bg-sidebar-row-hover",
      )}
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
  );
});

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
        ) : (
          <Hash className="size-4 shrink-0 text-muted-foreground" />
        )}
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
            <Hash className="size-4 text-sidebar-muted-foreground" />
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
  const gt = useGT();
  const snapshot = useOpenBotSidebarSnapshot();
  const bridge = useOpenBotBridge();
  const navigate = useNavigate();
  const header = useRef<HTMLDivElement>(null);
  const host = useOpenBotSelector(s=>s.activeHostId);
  const [shortcuts, setShortcuts] = useLocalStorage(
    `t3-openbot:shortcuts:${host}`,
    emptyShortcuts,
    Shortcuts,
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const pages = useOpenBotData(
    menuOpen && snapshot.capabilities?.dashboardPages && bridge ? host : null,
    useOpenBotSelector(s=>s.changes.dashboard),
    async () => bridge?.features.listDashboardPages() ?? [],
  );
  const chat = useOpenBotSelector(s=>menuOpen ? s.activeChat : null);
  const [over, setOver] = useState(false);
  const activeShortcut = useRouterState({select: state=>{
    if(state.location.pathname!=="/openbot")return null;
    const search=state.location.search as Record<string,unknown>;
    return search.view==="dashboard" ? search.id : search.task;
  }});
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [collapsedFolders, setCollapsedFolders] =
    useState<ReadonlySet<string>>(readCollapsedFolders);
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

  const everyItem = useMemo<SidebarItem[]>(
    () => [
      ...snapshot.agents.map((agent): SidebarItem => ({ kind: "agent", agent })),
      ...snapshot.channels.map((channel): SidebarItem => ({ kind: "channel", channel })),
    ],
    [snapshot.agents, snapshot.channels],
  );
  const combinedItems = useMemo(
    () => everyItem.filter((item) => !hiddenItems.includes(itemKey(item))),
    [everyItem, hiddenItems],
  );
  const totalUnread = useMemo(
    () => combinedItems.reduce((sum, item) => sum + itemUnread(item), 0),
    [combinedItems],
  );
  // Tiles keep their places, so they are not sorted by time.
  const tiles = useMemo(
    () =>
      combinedItems.toSorted(
        (left, right) =>
          Number(itemPinned(right)) - Number(itemPinned(left)) ||
          itemName(left).localeCompare(itemName(right)),
      ),
    [combinedItems],
  );
  const [tilesWidth, setTilesWidth] = useState(0);
  const tilesRef = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const syncWidth = () =>
      setTilesWidth((current) =>
        current === element.clientWidth ? current : element.clientWidth,
      );
    syncWidth();
    return observeResize(element, syncWidth);
  }, []);
  const rowSizes = useMemo(() => tileRowSizes(tiles.length, tilesWidth), [tiles.length, tilesWidth]);
  const allItems = useMemo(
    () =>
      (filter === "unread" ? combinedItems.filter((item) => itemUnread(item) > 0) : combinedItems).toSorted(
        (left, right) => itemTime(right).localeCompare(itemTime(left)),
      ),
    [combinedItems, filter],
  );

  const { pinnedItems, folderGroups, unfiledItems } = useMemo(() => {
    const folderIds = new Set(snapshot.folders.map((folder) => folder.id));
    const pinned = allItems.filter((item) => itemPinned(item));
    const groups = snapshot.folders
      .map((folder) => ({
        folder,
        items: allItems.filter((item) => !itemPinned(item) && itemFolderId(item) === folder.id),
      }))
      .filter((group) => filter === "all" || group.items.length > 0);
    const unfiled = allItems.filter((item) => {
      if (itemPinned(item)) return false;
      const folderId = itemFolderId(item);
      return !folderId || !folderIds.has(folderId);
    });
    return { pinnedItems: pinned, folderGroups: groups, unfiledItems: unfiled };
  }, [allItems, filter, snapshot.folders]);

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
      const working = agent.status === "working";
      return (
        <OpenBotSidebarRow
          key={`agent:${agent.id}`}
          icon={<OpenBotAvatar agent={agent} size={38} />}
          name={agent.name}
          subtitle={
            working
              ? gt`Working…`
              : stripPreviewMarkdown(agent.preview) || (agent.title ?? "").trim()
          }
          updatedAt={agent.updatedAt}
          unreadCount={agent.unreadCount}
          active={activeAgentId === agent.id}
          needsAttention={agent.pendingPromptCount > 0 || working}
          onOpen={() => openAgent(agent.id)}
          onPrefetch={() => prefetchAgent(agent.id)}
        />
      );
    }
    const { channel } = item;
    const working = channel.activeTasks > 0;
    return (
      <OpenBotSidebarRow
        key={`channel:${channel.id}`}
        icon={<ChannelIcon />}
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
