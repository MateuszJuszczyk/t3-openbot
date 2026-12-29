/* oxlint-disable t3code/no-mock-soup-in-tests -- the views need a route and a bridge, which only the embed provides */
import { createElement } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

const routerMock = vi.hoisted(() => ({
  navigate: vi.fn(() => Promise.resolve()),
  pathname: "/openbot",
  search: {} as Record<string, unknown>,
}));

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => routerMock.navigate,
  useRouterState: (options?: { select?: (state: unknown) => unknown }) => {
    const state = {
      location: { pathname: routerMock.pathname, search: routerMock.search },
    };
    return options?.select ? options.select(state) : state;
  },
}));

vi.mock(import("./useBotsInThreads"), () => ({
  useBotsInThreads: () => ({
    available: false,
    enabled: false,
    untouched: false,
    setEnabled: () => {},
  }),
  OpenBotThreadLink: () => null,
}));

vi.mock(import("./OpenBotAvatar"), () => ({
  OpenBotAvatar: ({ agent }: { readonly agent: { readonly name: string } }) =>
    createElement("span", { "data-testid": "mock-avatar" }, agent.name.slice(0, 1)),
}));

vi.mock(import("./OpenBotChatView"), () => ({
  OpenBotChatView: ({
    bridge,
    snapshot,
    mode,
  }: {
    readonly bridge: OpenBotBridge | null;
    readonly snapshot: OpenBotSnapshot;
    readonly mode: "agent" | "channel";
  }) => {
    const msgs =
      mode === "agent"
        ? (snapshot.activeChat?.messages ?? [])
        : (snapshot.activeChannel?.messages ?? []);
    return createElement(
      "div",
      {
        "data-testid": "mock-chat-view",
        "data-readonly": bridge === null ? "true" : "false",
        "data-count": String(msgs.length),
      },
      msgs.map((m) => m.text).join(" | "),
    );
  },
}));

import { act, render } from "../../test/render";
import { OpenBotProvider, useOpenBotSidebarSnapshot } from "./OpenBotProvider";
import { OpenBotSidebarSection } from "./OpenBotSidebarSection";
import { OpenBotWorkspaceView } from "./OpenBotWorkspaceView";
import type { OpenBotAgentSummary, OpenBotBridge, OpenBotSnapshot } from "./openbot-api.types";

const AGENT_A: OpenBotAgentSummary = {
  id: "bot-a",
  name: "Alpha",
  title: "Ops",
  provider: "claude",
  model: "claude-sonnet-4-5",
  reasoningEffort: "medium",
  status: "idle",
  preview: "Last message A",
  updatedAt: "2026-12-27T20:00:00.000Z",
  unreadCount: 2,
  pinned: false,
  folderId: null,
  avatarUrl: null,
  avatarSeed: "a",
  color: null,
  colorHex: "#666",
  pendingPromptCount: 0,
};

const AGENT_B: OpenBotAgentSummary = {
  ...AGENT_A,
  id: "bot-b",
  name: "Beta",
  preview: "Last message B",
  updatedAt: "2026-12-27T19:00:00.000Z",
  unreadCount: 1,
};

const BASE_SNAPSHOT: OpenBotSnapshot = {
  status: "ready",
  error: null,
  offline: false,
  online: true,
  threadsSupported: false,
  agentThreads: {},
  userEmail: "user@example.com",
  login: { status: "signed_out" },
  hosts: [{ hostId: "h1", name: "Home", role: "owner" }],
  activeHostId: "h1",
  activeHostName: "Home",
  folders: [],
  agents: [AGENT_A, AGENT_B],
  channels: [],
  models: [],
  activeChat: null,
  activeChannel: null,
  pendingPrompts: [],
  pendingApprovals: [],
  pendingTakeovers: [],
  capabilities: {
    routinesOnce: false,
    skills: true,
    files: true,
    channelFiles: false,
    pins: true,
    search: true,
    workflows: false,
    workflowPause: false,
    calendar: false,
    dictation: false,
    retry: true,
    threads: true,
    threadBranches: true,
    channels: true,
    dashboard: false,
    dashboardPages: false,
    email: false,
    emailDrafts: false,
    emailFiles: false,
    emailSuggest: false,
    emailBcc: false,
    apps: false,
    installAgents: false,
    installSkills: false,
  },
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
  totalUnread: 3,
  activeView: { kind: "home" },
};

function createFakeBridge(initial: Partial<OpenBotSnapshot> = {}) {
  let snapshot: OpenBotSnapshot = { ...BASE_SNAPSHOT, ...initial };
  const listeners = new Set<() => void>();
  const openAgent = vi.fn((agentId: string, taskId: string | null = null) => {
    const keepCached =
      (snapshot.offline || snapshot.status !== "ready") &&
      snapshot.activeChat?.agentId === agentId &&
      snapshot.activeChat.taskId === taskId;
    snapshot = {
      ...snapshot,
      activeView: { kind: "agent", agentId, taskId },
      activeChat: keepCached
        ? snapshot.activeChat
        : {
            agentId,
            taskId,
            draftThread: false,
            threads: [],
            takesFiles: true,
            threadId: `t-${agentId}`,
            status: "ready",
            messages: [
              {
                id: `m-${agentId}`,
                author: "assistant",
                text: `Hello from ${agentId}`,
                createdAt: "2026-12-27T20:00:00.000Z",
                status: "completed",
              },
            ],
            routineRunErrors: {},
            activeTurnId: null,
            failedTurnId: null,
            sending: false,
            error: null,
          },
    };
    for (const listener of listeners) listener();
  });
  const prefetchAgent = vi.fn(async () => {});
  const prefetchChannel = vi.fn(async () => {});
  const closeConversation = vi.fn();
  const retry = vi.fn(async () => {});

  const bridge = {
    features: {} as OpenBotBridge["features"],
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start: vi.fn(async () => {}),
    retry,
    requestEmailCode: vi.fn(async () => {}),
    verifyEmailCode: vi.fn(async () => {}),
    resetSignIn: vi.fn(async () => {}),
    selectHost: vi.fn(async () => {}),
    openAgent,
    openChannel: vi.fn(),
    loadAgentThreads: vi.fn(async () => {}),
    prefetchAgent,
    prefetchChannel,
    openAgentSettings: vi.fn(),
    openNewAgent: vi.fn(),
    openNewChannel: vi.fn(),
    openSettings: vi.fn(),
    openSignIn: vi.fn(),
    closeConversation,
    newThread: vi.fn(),
    stopTurn: vi.fn(async () => {}),
    sendMessage: vi.fn(async () => true),
    sendChannelMessage: vi.fn(async () => true),
    uploadFile: vi.fn(async () => "f1"),
    discardFile: vi.fn(),
    loadAttachment: vi.fn(async () => true),
    attachmentUrl: vi.fn(() => null),
    saveAttachment: vi.fn(async () => {}),
    setAgentModel: vi.fn(async () => {}),
    answerPrompt: vi.fn(async () => true),
    answerApproval: vi.fn(async () => true),
    answerTakeover: vi.fn(async () => true),
    clearChatError: vi.fn(),
    clearChannelError: vi.fn(),
    signOut: vi.fn(async () => {}),
    dispose: vi.fn(),
  } satisfies OpenBotBridge;

  const update = (patch: Partial<OpenBotSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener();
  };

  return { bridge, update, openAgent, prefetchAgent, closeConversation, retry };
}

describe("OpenBot sidebar isolation, hover prefetch, single-click & offline workspace UI", () => {
  it("isolates sidebar subscribers from activeChat streaming updates", async () => {
    const { bridge, update } = createFakeBridge();
    let renders = 0;

    function SidebarSpy() {
      const snap = useOpenBotSidebarSnapshot();
      renders += 1;
      return createElement("div", { "data-testid": "spy" }, String(snap.agents.length));
    }

    const screen = await render(
      <OpenBotProvider bridge={bridge}>
        <SidebarSpy />
      </OpenBotProvider>,
    );
    await expect.element(screen.getByTestId("spy")).toHaveTextContent("2");
    // The open chat itself matters to the sidebar: it highlights the thread.
    await act(() => bridge.openAgent("bot-a"));
    const rendersAfterMount = renders;

    // 50 streaming deltas on activeChat with identical agents/channels/folders references
    for (let i = 0; i < 50; i++) {
      update({
        activeChat: {
          agentId: "bot-a",
          taskId: null,
          draftThread: false,
          threads: [],
          takesFiles: true,
          threadId: "t-a",
          status: "ready",
          messages: [
            {
              id: "m1",
              author: "assistant",
              text: `Stream ${i}`,
              createdAt: "2026-12-27T20:00:00.000Z",
              status: "streaming",
            },
          ],
          routineRunErrors: {},
          activeTurnId: "turn-1",
          failedTurnId: null,
          sending: false,
          error: null,
        },
      });
    }
    await act(() => update({ totalUnread: 4 }));
    expect(renders).toBe(rendersAfterMount);
  });

  it("prefetches on hover without calling openAgent, and opens reliably on a single click", async () => {
    routerMock.navigate.mockClear();
    routerMock.pathname = "/";
    routerMock.search = {};
    localStorage.setItem("t3-openbot:sidebar-layout", JSON.stringify("list"));
    localStorage.removeItem("t3-openbot:sidebar-collapsed");

    const { bridge, openAgent, prefetchAgent } = createFakeBridge();
    const screen = await render(
      <OpenBotProvider bridge={bridge}>
        <OpenBotSidebarSection />
      </OpenBotProvider>,
    );

    const alphaButton = screen.getByRole("button", { name: /Alpha/ });
    await userEvent.hover(alphaButton);
    await expect.poll(() => prefetchAgent.mock.calls).toEqual([["bot-a"]]);
    expect(openAgent).not.toHaveBeenCalled();

    await userEvent.click(alphaButton);
    expect(openAgent).toHaveBeenCalledTimes(1);
    expect(openAgent).toHaveBeenCalledWith("bot-a");
    expect(routerMock.navigate).toHaveBeenCalledWith({
      to: "/openbot",
      search: { kind: "agent", id: "bot-a" },
    });
  });

  it("cancels hover prefetch if pointer leaves before the intent delay and opens tiles in one click", async () => {
    routerMock.navigate.mockClear();
    routerMock.pathname = "/";
    routerMock.search = {};
    localStorage.setItem("t3-openbot:sidebar-layout", JSON.stringify("tiles"));
    localStorage.removeItem("t3-openbot:sidebar-collapsed");

    const { bridge, openAgent, prefetchAgent } = createFakeBridge();
    const screen = await render(
      <OpenBotProvider bridge={bridge}>
        <OpenBotSidebarSection />
      </OpenBotProvider>,
    );

    const betaTile = screen.getByRole("button", { name: /Beta/ });
    await userEvent.hover(betaTile);
    await userEvent.unhover(betaTile);
    // oxlint-disable-next-line t3code/no-frame-waits-in-browser-tests, t3code/no-real-time-wait-in-tests -- longer than the hover delay, to see that nothing happens
    await new Promise((r) => setTimeout(r, 90));

    expect(prefetchAgent).not.toHaveBeenCalled();

    await userEvent.click(betaTile);
    expect(openAgent).toHaveBeenCalledTimes(1);
    expect(openAgent).toHaveBeenCalledWith("bot-b");
  });

  it("keeps cached conversation visible when offline/failed and lets the user retry", async () => {
    const cachedChat = {
      agentId: "bot-a",
      taskId: null,
      draftThread: false,
      threads: [],
      takesFiles: false,
      threadId: "t-a",
      status: "ready" as const,
      messages: [
        {
          id: "m-cached",
          author: "assistant" as const,
          text: "Cached offline reply",
          createdAt: "2026-12-27T20:00:00.000Z",
          status: "completed" as const,
        },
      ],
      routineRunErrors: {},
      activeTurnId: null,
      failedTurnId: null,
      sending: false,
      error: null,
      cached: true,
    };

    const { bridge, retry } = createFakeBridge({
      status: "failed",
      offline: true,
      error: "Connection dropped",
      activeChat: cachedChat,
      activeView: { kind: "agent", agentId: "bot-a", taskId: null },
    });

    const screen = await render(
      <OpenBotProvider bridge={bridge}>
        <OpenBotWorkspaceView search={{ kind: "agent", id: "bot-a" }} />
      </OpenBotProvider>,
    );

    const chatView = screen.getByTestId("mock-chat-view");
    await expect.element(chatView).toHaveTextContent("Cached offline reply");
    await expect.element(chatView).toHaveAttribute("data-readonly", "true");

    const retryButton = screen.getByRole("button", { name: /Try again/i });
    await userEvent.click(retryButton);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("switches bots in workspace without spurious closeConversation and passes owned target on unmount", async () => {
    const { bridge, openAgent, closeConversation } = createFakeBridge();

    const screen = await render(
      <OpenBotProvider bridge={bridge}>
        <OpenBotWorkspaceView search={{ kind: "agent", id: "bot-a" }} />
      </OpenBotProvider>,
    );
    expect(openAgent).toHaveBeenCalledWith("bot-a", null);
    expect(closeConversation).not.toHaveBeenCalled();

    await screen.rerender(
      <OpenBotProvider bridge={bridge}>
        <OpenBotWorkspaceView search={{ kind: "agent", id: "bot-b" }} />
      </OpenBotProvider>,
    );
    expect(openAgent).toHaveBeenCalledWith("bot-b", null);
    expect(closeConversation).not.toHaveBeenCalled();

    await screen.unmount();
    expect(closeConversation).toHaveBeenCalledWith({
      kind: "agent",
      id: "bot-b",
      taskId: null,
    });
  });
});
