import type { OpenBotAgentThreads } from "./openbot-api.types";
import { expect, it } from "vite-plus/test";

import {
  SIDEBAR_THREAD_LIMIT,
  activeThreadListed,
  hasMoreSidebarThreads,
  resolveActiveThreadId,
  sidebarBotIsCurrent,
  visibleSidebarAgentIds,
  visibleSidebarThreads,
} from "./sidebarThreads";

const threads = Array.from({ length: 8 }, (_, index) => ({
  id: `thread-${index + 1}`,
  title: `Thread ${index + 1}`,
  working: false,
}));
const thread = (id: string) => ({ id, title: id, working: false });

it("shows six threads at a time and then all of them", () => {
  expect(SIDEBAR_THREAD_LIMIT).toBe(6);
  expect(visibleSidebarThreads(threads, false)).toEqual(threads.slice(0, 6));
  expect(visibleSidebarThreads(threads, true)).toEqual(threads);
  expect(hasMoreSidebarThreads(threads, false)).toBe(true);
  expect(hasMoreSidebarThreads(threads, true)).toBe(false);
});

it("keeps the open thread visible past the first six", () => {
  expect(visibleSidebarThreads(threads, false, "thread-8").map((entry) => entry.id)).toEqual([
    "thread-1",
    "thread-2",
    "thread-3",
    "thread-4",
    "thread-5",
    "thread-6",
    "thread-8",
  ]);
  expect(hasMoreSidebarThreads(threads.slice(0, 7), false, "thread-7")).toBe(false);
  expect(hasMoreSidebarThreads(threads, false, "thread-8")).toBe(true);
});

it("shows no more button when all threads fit", () => {
  expect(visibleSidebarThreads(threads.slice(0, 6), false)).toHaveLength(6);
  expect(hasMoreSidebarThreads(threads.slice(0, 6), false)).toBe(false);
  expect(hasMoreSidebarThreads([], false)).toBe(false);
});

it("prefers activeChat for the active bot, including drafts and new threads", () => {
  const chat = (
    overrides: Partial<{ agentId: string; taskId: string | null; draftThread: boolean }>,
  ) => ({
    agentId: "bot-a",
    taskId: "task-1",
    draftThread: false,
    ...overrides,
  });
  // Open t1, then New thread: the URL still says t1.
  expect(resolveActiveThreadId("bot-a", "task-1", chat({ draftThread: true }))).toBeNull();
  // After the first message creates t2, the URL still says t1.
  expect(resolveActiveThreadId("bot-a", "task-1", chat({ taskId: "task-2" }))).toBe("task-2");
  // Switching threads: activeChat may lead or lag the URL; activeChat wins.
  expect(resolveActiveThreadId("bot-a", "task-1", chat({ taskId: "task-2" }))).toBe("task-2");
  expect(resolveActiveThreadId("bot-a", "task-2", chat({ taskId: "task-1" }))).toBe("task-1");
  expect(resolveActiveThreadId("bot-a", "task-1", chat({ taskId: "task-1" }))).toBe("task-1");
  // Main chat of the active bot ignores a stale URL task.
  expect(resolveActiveThreadId("bot-a", "task-1", chat({ taskId: null }))).toBeNull();
  // URL is used only when activeChat is missing or belongs to another bot.
  expect(resolveActiveThreadId("bot-a", "task-url", chat({ agentId: "bot-b" }))).toBe("task-url");
  expect(resolveActiveThreadId("bot-a", "task-url", null)).toBe("task-url");
  expect(resolveActiveThreadId(null, "task-url", chat({}))).toBeNull();
});

it("keeps only the listed thread current, otherwise the bot row", () => {
  const listed: OpenBotAgentThreads = {
    status: "ready",
    threads: [thread("task-1"), thread("task-2")],
    error: null,
  };
  expect(activeThreadListed(listed, "task-1")).toBe(true);
  expect(activeThreadListed(listed, "missing")).toBe(false);
  expect(activeThreadListed(undefined, "task-1")).toBe(false);
  expect(activeThreadListed({ ...listed, status: "loading" }, "task-1")).toBe(true);
  expect(activeThreadListed({ ...listed, status: "reloading" }, "task-1")).toBe(true);
  expect(activeThreadListed({ ...listed, status: "failed" }, "task-1")).toBe(false);

  expect(sidebarBotIsCurrent(true, true, true)).toBe(false);
  expect(sidebarBotIsCurrent(true, false, false)).toBe(true);
  expect(sidebarBotIsCurrent(true, true, false)).toBe(true);
  expect(sidebarBotIsCurrent(false, false, false)).toBe(false);
});

it("selects only visible bot rows and keeps pinned folder bots", () => {
  const items = [
    { kind: "agent" as const, id: "pinned-folder", pinned: true, folderId: "closed" },
    { kind: "agent" as const, id: "hidden-folder", pinned: false, folderId: "closed" },
    { kind: "agent" as const, id: "open-folder", pinned: false, folderId: "open" },
    { kind: "agent" as const, id: "unfiled", pinned: false, folderId: null },
    { kind: "agent" as const, id: "missing-folder", pinned: false, folderId: "gone" },
    { kind: "channel" as const, id: "channel", pinned: false, folderId: "open" },
  ];
  const folderIds = new Set(["closed", "open"]);
  const collapsed = new Set(["closed"]);
  expect(visibleSidebarAgentIds(items, folderIds, collapsed)).toEqual([
    "pinned-folder",
    "open-folder",
    "unfiled",
    "missing-folder",
  ]);
  expect(visibleSidebarAgentIds(items, folderIds, new Set())).toContain("hidden-folder");
});
