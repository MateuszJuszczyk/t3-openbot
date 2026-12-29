import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { SharedTooltipProvider } from "../components/ui/shared-tooltip";
import { render } from "../../test/render";
import { OpenBotSidebarView } from "./OpenBotSidebarSection";
import type {
  OpenBotActiveChat,
  OpenBotAgentSummary,
  OpenBotAgentThreads,
  OpenBotCapabilities,
  OpenBotDashboardPage,
  OpenBotSnapshot,
} from "./openbot-api.types";

const EXPANDED_KEY = "t3-openbot:expanded-agents";

const agent = (overrides: Partial<OpenBotAgentSummary> = {}): OpenBotAgentSummary => ({
  id: "bot-a",
  name: "Atlas",
  title: null,
  provider: "openbot",
  model: "model",
  reasoningEffort: "medium",
  status: "idle",
  preview: "",
  updatedAt: null,
  unreadCount: 0,
  pinned: false,
  folderId: null,
  avatarUrl: null,
  avatarSeed: null,
  color: null,
  colorHex: "#6366f1",
  pendingPromptCount: 0,
  ...overrides,
});

const capabilities = (overrides: Partial<OpenBotCapabilities> = {}): OpenBotCapabilities => ({
  routinesOnce: false,
  skills: false,
  files: false,
  channelFiles: false,
  pins: false,
  search: false,
  workflows: false,
  workflowPause: false,
  calendar: false,
  dictation: false,
  retry: false,
  threads: true,
  threadBranches: false,
  channels: false,
  dashboard: true,
  dashboardPages: true,
  email: false,
  emailDrafts: false,
  emailFiles: false,
  emailSuggest: false,
  emailBcc: false,
  apps: false,
  installAgents: false,
  installSkills: false,
  ...overrides,
});

const activeChat = (overrides: Partial<OpenBotActiveChat> = {}): OpenBotActiveChat => ({
  agentId: "bot-a",
  taskId: null,
  draftThread: false,
  threads: [],
  takesFiles: false,
  threadId: "thread-1",
  status: "ready",
  messages: [],
  routineRunErrors: {},
  activeTurnId: null,
  failedTurnId: null,
  sending: false,
  error: null,
  ...overrides,
});

const snapshot = (overrides: Partial<OpenBotSnapshot> = {}): OpenBotSnapshot => ({
  status: "ready",
  error: null,
  offline: false,
  online: true,
  userEmail: null,
  login: { status: "signed_out" },
  hosts: [],
  activeHostId: "host-1",
  activeHostName: "Studio",
  folders: [],
  agents: [],
  channels: [],
  models: [],
  activeChat: null,
  activeChannel: null,
  threadsSupported: true,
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
  activeView: { kind: "home" },
  ...overrides,
});

function fakeBridge(pages: OpenBotDashboardPage[] = []) {
  const calls = {
    load: [] as string[],
    openAgent: [] as string[],
    listDashboardPages: 0,
  };
  const bridge = {
    features: {
      listDashboardPages: async () => {
        calls.listDashboardPages += 1;
        return pages;
      },
    },
    openSignIn: () => {},
    openAgent: (agentId: string) => {
      calls.openAgent.push(agentId);
    },
    openChannel: () => {},
    retry: async () => {},
    loadAgentThreads: async (agentId: string) => {
      calls.load.push(agentId);
    },
  };
  return { bridge, calls };
}

function renderSidebar(
  bridge: ReturnType<typeof fakeBridge>["bridge"],
  value: OpenBotSnapshot,
  path = "/",
) {
  return render(
    <SharedTooltipProvider>
      <OpenBotSidebarView
        hidden={false}
        snapshot={value}
        bridge={bridge}
        botsInThreads={{ available: false, enabled: false, setEnabled: () => {} }}
      />
    </SharedTooltipProvider>,
    { router: path },
  );
}

const readyThreads = (ids: string[], working: string[] = []): OpenBotAgentThreads => ({
  status: "ready",
  threads: ids.map((id) => ({
    id,
    title: id.replace("task-", "Thread "),
    working: working.includes(id),
  })),
  error: null,
});

describe("OpenBotSidebarView", () => {
  it("starts collapsed, loads nothing until expanded, and remembers expansion", async () => {
    localStorage.clear();
    const { bridge, calls } = fakeBridge();
    const value = snapshot({ agents: [agent()] });
    {
      await using screen = await renderSidebar(bridge, value);
      const expand = screen.getByRole("button", { name: "Expand threads for Atlas" });
      await expect.element(expand).toHaveAttribute("aria-expanded", "false");
      expect(expand.element().getAttribute("aria-controls")).toBeNull();
      expect(calls.load).toEqual([]);

      await userEvent.click(screen.getByRole("button", { name: "Atlas", exact: true }));
      expect(calls.openAgent).toEqual(["bot-a"]);
      expect(calls.load).toEqual([]);

      await userEvent.click(expand);
      await expect
        .element(screen.getByRole("button", { name: "Collapse threads for Atlas" }))
        .toHaveAttribute("aria-expanded", "true");
      expect(calls.load).toEqual(["bot-a"]);
      expect(JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? "[]")).toContain("bot-a");
    }
    {
      await using screen = await renderSidebar(bridge, value);
      expect(
        screen
          .getByRole("button", { name: "Collapse threads for Atlas" })
          .element()
          .getAttribute("aria-expanded"),
      ).toBe("true");
      await vi.waitFor(() => expect(calls.load).toEqual(["bot-a", "bot-a"]));
    }
  });

  it("shows loading, empty and failed states and retries", async () => {
    localStorage.clear();
    localStorage.setItem(EXPANDED_KEY, JSON.stringify(["bot-a"]));
    const { bridge, calls } = fakeBridge();
    const base = snapshot({ agents: [agent()] });

    {
      await using screen = await renderSidebar(bridge, {
        ...base,
        agentThreads: {
          "bot-a": { status: "loading", threads: [], error: null },
        },
      });
      await expect.element(screen.getByText("Loading threads…")).toBeVisible();
      expect(screen.getByRole("status").element().textContent).toContain("Loading threads…");
      const spinner = screen.getByRole("status").element().querySelector("svg");
      expect(spinner?.getAttribute("aria-hidden")).toBe("true");
      expect(spinner?.getAttribute("role")).toBe("presentation");
      expect(spinner?.getAttribute("aria-label")).toBeNull();
    }
    {
      await using screen = await renderSidebar(bridge, {
        ...base,
        agentThreads: { "bot-a": readyThreads([]) },
      });
      await expect.element(screen.getByText("No open threads")).toBeVisible();
    }
    {
      await using screen = await renderSidebar(bridge, {
        ...base,
        agentThreads: {
          "bot-a": { status: "failed", threads: [], error: "Server unreachable" },
        },
      });
      const failure = screen.getByText("Server unreachable");
      await expect.element(failure).toBeVisible();
      expect(failure.element().className).toContain("wrap-anywhere");
      await userEvent.click(
        screen.getByRole("button", { name: "Retry loading threads for Atlas" }),
      );
      expect(calls.load).toEqual(["bot-a"]);
    }
  });

  it("keeps known threads offline and explains when none are loaded", async () => {
    localStorage.clear();
    localStorage.setItem(EXPANDED_KEY, JSON.stringify(["bot-a"]));
    const { bridge } = fakeBridge();
    const base = snapshot({ agents: [agent()], online: false, offline: true });
    {
      await using screen = await renderSidebar(bridge, {
        ...base,
        agentThreads: { "bot-a": readyThreads(["task-1"]) },
      });
      await expect.element(screen.getByRole("button", { name: "Thread 1" })).toBeVisible();
    }
    {
      await using screen = await renderSidebar(bridge, { ...base, agentThreads: {} });
      await expect
        .element(screen.getByText("Offline: threads will load when connected"))
        .toBeVisible();
    }
  });

  it("highlights only the listed thread when expanded and falls back to activeChat", async () => {
    localStorage.clear();
    const { bridge } = fakeBridge();
    const value = snapshot({
      agents: [agent()],
      agentThreads: { "bot-a": readyThreads(["task-2", "task-3"]) },
      activeChat: activeChat({ taskId: "task-2" }),
    });

    localStorage.setItem(EXPANDED_KEY, JSON.stringify(["bot-a"]));
    {
      await using screen = await renderSidebar(bridge, value, "/openbot?kind=agent&id=bot-a");
      const thread = screen.getByRole("button", { name: "Thread 2" });
      await expect.element(thread).toHaveAttribute("aria-current", "page");
      expect(
        screen
          .getByRole("button", { name: "Atlas", exact: true })
          .element()
          .getAttribute("aria-current"),
      ).toBeNull();
    }

    localStorage.removeItem(EXPANDED_KEY);
    {
      await using screen = await renderSidebar(bridge, value, "/openbot?kind=agent&id=bot-a");
      await expect
        .element(screen.getByRole("button", { name: "Atlas", exact: true }))
        .toHaveAttribute("aria-current", "page");
      await expect
        .element(screen.getByRole("button", { name: "Thread 2" }))
        .not.toBeInTheDocument();
    }
  });

  it("shows an open thread past six, focuses the first revealed thread, and names working", async () => {
    localStorage.clear();
    localStorage.setItem(EXPANDED_KEY, JSON.stringify(["bot-a"]));
    const { bridge } = fakeBridge();
    const value = snapshot({
      agents: [agent()],
      agentThreads: {
        "bot-a": readyThreads(
          ["task-1", "task-2", "task-3", "task-4", "task-5", "task-6", "task-7", "task-8"],
          ["task-2"],
        ),
      },
      activeChat: activeChat({ taskId: "task-8" }),
    });
    await using screen = await renderSidebar(bridge, value, "/openbot?kind=agent&id=bot-a");
    await expect.element(screen.getByRole("button", { name: "Thread 8" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Thread 7" })).not.toBeInTheDocument();

    const working = screen.getByRole("button", { name: "Thread 2, working" });
    await expect.element(working).toBeVisible();
    expect(working.element().querySelector('[role="status"]')).toBeNull();
    expect(working.element().querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");

    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    await expect.element(screen.getByRole("button", { name: "Thread 7" })).toBeVisible();
    await vi.waitFor(() => expect(document.activeElement?.textContent).toContain("Thread 7"));
  });

  it("keeps old threads and highlight during a background reload, then shows failure", async () => {
    localStorage.clear();
    localStorage.setItem(EXPANDED_KEY, JSON.stringify(["bot-a"]));
    const { bridge, calls } = fakeBridge();
    const base = snapshot({
      agents: [agent()],
      activeChat: activeChat({ taskId: "task-2" }),
    });

    {
      await using screen = await renderSidebar(
        bridge,
        {
          ...base,
          agentThreads: {
            "bot-a": { ...readyThreads(["task-1", "task-2"]), status: "reloading" },
          },
        },
        "/openbot?kind=agent&id=bot-a",
      );
      await expect
        .element(screen.getByRole("button", { name: "Thread 2" }))
        .toHaveAttribute("aria-current", "page");
      await expect.element(screen.getByText("Thread 1")).toBeVisible();
      await vi.waitFor(() => expect(calls.load).toEqual(["bot-a"]));
    }
    {
      await using screen = await renderSidebar(
        bridge,
        {
          ...base,
          agentThreads: {
            "bot-a": { ...readyThreads(["task-1", "task-2"]), status: "loading" },
          },
        },
        "/openbot?kind=agent&id=bot-a",
      );
      await expect
        .element(screen.getByRole("button", { name: "Thread 2" }))
        .toHaveAttribute("aria-current", "page");
      await expect.element(screen.getByText("Loading threads…")).not.toBeInTheDocument();
    }
    {
      await using screen = await renderSidebar(
        bridge,
        {
          ...base,
          agentThreads: {
            "bot-a": { status: "failed", threads: [], error: "Reload failed" },
          },
        },
        "/openbot?kind=agent&id=bot-a",
      );
      await expect.element(screen.getByText("Reload failed")).toBeVisible();
      await expect
        .element(screen.getByRole("button", { name: "Thread 2" }))
        .not.toBeInTheDocument();
      await userEvent.click(
        screen.getByRole("button", { name: "Retry loading threads for Atlas" }),
      );
      expect(calls.load).toEqual(["bot-a", "bot-a"]);
    }
  });

  it("does not load a bot inside a collapsed folder until the folder opens", async () => {
    localStorage.clear();
    localStorage.setItem(EXPANDED_KEY, JSON.stringify(["bot-a"]));
    localStorage.setItem("t3-openbot:collapsed-folders", JSON.stringify(["folder-1"]));
    const { bridge, calls } = fakeBridge();
    const value = snapshot({
      folders: [{ id: "folder-1", name: "Engineering", depth: 0 }],
      agents: [agent({ folderId: "folder-1" })],
    });
    await using screen = await renderSidebar(bridge, value);
    expect(calls.load).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: /Engineering/ }));
    await vi.waitFor(() => expect(calls.load).toEqual(["bot-a"]));
  });

  it("keeps the pin menu and pinned items working with an expanded bot", async () => {
    localStorage.clear();
    localStorage.setItem(EXPANDED_KEY, JSON.stringify(["bot-a"]));
    localStorage.setItem(
      "t3-openbot:shortcuts:host-1",
      JSON.stringify([
        { id: "task-pin", title: "Pinned thread", agentId: "bot-a" },
        { id: "page-pin", title: "Pinned dashboard", agentId: null },
      ]),
    );
    const pages: OpenBotDashboardPage[] = [
      {
        id: "page-1",
        agentId: "bot-a",
        title: "Roadmap",
        main: true,
        sources: [],
        nextRefreshAt: null,
        publicUrl: null,
        updatedAt: "2026-12-01T00:00:00.000Z",
      },
    ];
    const { bridge, calls } = fakeBridge(pages);
    const value = snapshot({
      agents: [agent()],
      capabilities: capabilities(),
      activeChat: activeChat({
        threads: [{ id: "task-chat", title: "Chat thread", working: false }],
      }),
      agentThreads: { "bot-a": readyThreads(["task-1"]) },
    });

    await using screen = await renderSidebar(
      bridge,
      value,
      "/openbot?kind=agent&id=bot-a&task=task-pin",
    );

    const pinnedThread = screen.getByRole("button", { name: "Pinned thread" });
    await expect.element(pinnedThread).toBeVisible();
    expect(pinnedThread.element().parentElement?.className).toContain("bg-accent");
    await expect.element(screen.getByRole("button", { name: "Pinned dashboard" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Thread 1" })).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Sidebar view" }));
    await expect.element(screen.getByRole("menuitem", { name: "Dashboard" })).toBeVisible();
    await expect.element(screen.getByRole("menuitem", { name: "Roadmap" })).toBeVisible();
    await expect.element(screen.getByRole("menuitem", { name: "Chat thread" })).toBeVisible();
    await vi.waitFor(() => expect(calls.listDashboardPages).toBe(1));
  });
});
