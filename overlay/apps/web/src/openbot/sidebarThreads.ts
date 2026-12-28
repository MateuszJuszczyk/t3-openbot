import type { OpenBotAgentThreads } from "./openbot-api.types";

export const SIDEBAR_THREAD_LIMIT = 6;

/**
 * The threads shown under a bot before "Show more" is pressed. The open thread
 * stays visible even when it is past the first six.
 */
export function visibleSidebarThreads<T extends { readonly id: string }>(
  threads: readonly T[],
  showAll: boolean,
  activeThreadId: string | null = null,
): readonly T[] {
  if (showAll) return threads;
  const visible = threads.slice(0, SIDEBAR_THREAD_LIMIT);
  if (!activeThreadId || visible.some((thread) => thread.id === activeThreadId)) return visible;
  return threads.filter(
    (thread, index) => index < SIDEBAR_THREAD_LIMIT || thread.id === activeThreadId,
  );
}

export function hasMoreSidebarThreads<T extends { readonly id: string }>(
  threads: readonly T[],
  showAll: boolean,
  activeThreadId: string | null = null,
): boolean {
  return !showAll && visibleSidebarThreads(threads, false, activeThreadId).length < threads.length;
}

export interface SidebarActiveChat {
  readonly agentId: string;
  readonly taskId: string | null;
  readonly draftThread: boolean;
}

/** The open thread of the active bot, including new threads not yet in the URL. */
export function resolveActiveThreadId(
  activeAgentId: string | null,
  searchThreadId: string | null,
  activeChat: SidebarActiveChat | null,
): string | null {
  if (!activeAgentId) return null;
  if (activeChat && activeChat.agentId === activeAgentId) {
    return activeChat.draftThread ? null : activeChat.taskId;
  }
  return searchThreadId;
}

/** The active thread is always listed (see visibleSidebarThreads). */
export function activeThreadListed(
  threads: OpenBotAgentThreads | undefined,
  threadId: string | null,
): boolean {
  if (!threadId || !threads || threads.status === "failed") return false;
  return threads.threads.some((thread) => thread.id === threadId);
}

/** Only the listed thread stays current; otherwise the bot row does. */
export function sidebarBotIsCurrent(
  activeAgent: boolean,
  expanded: boolean,
  threadListed: boolean,
): boolean {
  return activeAgent && !(expanded && threadListed);
}

export interface SidebarVisibilityItem {
  readonly kind: "agent" | "channel";
  readonly id: string;
  readonly pinned: boolean;
  readonly folderId: string | null;
}

/** Bots whose rows are visible, so hidden or collapsed-folder bots load nothing. */
export function visibleSidebarAgentIds(
  items: readonly SidebarVisibilityItem[],
  folderIds: ReadonlySet<string>,
  collapsedFolders: ReadonlySet<string>,
): string[] {
  return items.flatMap((item) => {
    if (item.kind !== "agent") return [];
    if (item.pinned) return [item.id];
    if (item.folderId && folderIds.has(item.folderId) && collapsedFolders.has(item.folderId)) {
      return [];
    }
    return [item.id];
  });
}
