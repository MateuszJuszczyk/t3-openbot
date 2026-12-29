// Runs under bun with a simulated browser (happy-dom) and the aliases of openbot-embed/tsconfig.json.
// The other tests here use Vitest, which cannot load OpenBot's own code.
import { describe, expect, it } from "bun:test";
import { useStorageArea } from "@openbot-ext/extension-storage";
import { BridgeController } from "../src/bridge-controller";
import { createLocalStorageArea, installChromeShim } from "../src/chrome-shim";

installChromeShim(createLocalStorageArea());
useStorageArea(createLocalStorageArea());

function makeAgents(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `agent-${i}`,
    name: `Bot ${i}`,
    title: `Role ${i}`,
    provider: "claude",
    model: "claude-sonnet-4-5",
    reasoningEffort: "medium",
    preview: `Preview ${i}`,
    updatedAt: new Date(Date.now() - i * 60_000).toISOString(),
    avatarSeed: `seed-${i}`,
    avatarHue: (i * 41) % 360,
    avatarUrl: null,
  }));
}

function makeMessages(agentId: string, count: number) {
  const base = Date.now() - count * 10_000;
  return Array.from({ length: count }, (_, i) => ({
    id: `${agentId}-msg-${i}`,
    turnId: `turn-${Math.floor(i / 2)}`,
    author: i % 2 === 0 ? "user" : "assistant",
    source: i % 2 === 0 ? "user" : "assistant",
    text: i % 2 === 0 ? `Question ${i} for ${agentId}` : `Answer ${i} from ${agentId}`,
    createdAt: new Date(base + i * 10_000).toISOString(),
    status: "completed",
  }));
}

async function createConnectedController(options?: { readonly rttMs?: number }) {
  const rttMs = options?.rttMs ?? 25;
  const agents = makeAgents(12);
  const messagesByAgent = new Map(agents.map((a) => [a.id, makeMessages(a.id, 40)]));
  const readReceiptsByAgent = new Map<string, number>();
  const conversationGetsByAgent = new Map<string, number>();
  const host = { hostId: "host-1", name: "Main Server", hosted: false, role: "owner" as const };

  const controller = new BridgeController("http://127.0.0.1:28425") as any;
  const fakeConnection = {
    request: async (_method: string, path: string, decode: (v: unknown) => any) => {
      if (rttMs > 0) await new Promise((r) => setTimeout(r, rttMs));
      if (path.includes("/conversation/read") || path.endsWith("/read")) {
        const match = path.match(/\/agents\/([^/]+)\//);
        const agentId = decodeURIComponent(match?.[1] ?? "unknown");
        readReceiptsByAgent.set(agentId, (readReceiptsByAgent.get(agentId) ?? 0) + 1);
        return decode({ unreadCount: 0, firstUnreadMessageId: null, throughMessageId: null });
      }
      if (path.includes("/conversation-page") || path.endsWith("/conversation")) {
        const match = path.match(/\/agents\/([^/]+)\//);
        const agentId = decodeURIComponent(match?.[1] ?? "agent-0");
        conversationGetsByAgent.set(agentId, (conversationGetsByAgent.get(agentId) ?? 0) + 1);
        return decode({
          agentId,
          threadId: `thread-${agentId}`,
          activeTurnId: null,
          revision: 10,
          messages: messagesByAgent.get(agentId) ?? [],
          readState: { unreadCount: 0, firstUnreadMessageId: null, throughMessageId: null },
        });
      }
      if (path === "/v1/agents" || path.endsWith("/agents")) return decode(agents);
      if (path.includes("conversation-reads")) {
        return decode(
          Object.fromEntries(
            agents.map((a) => [
              a.id,
              { unreadCount: 2, firstUnreadMessageId: null, throughMessageId: null },
            ]),
          ),
        );
      }
      if (path.includes("/tasks")) return decode({ tasks: [] });
      if (path.includes("/models")) return decode([]);
      return decode([]);
    },
    download: async () => {
      throw new Error("unused");
    },
    transcribe: async () => "",
    sendSync: async () => {},
    listHosts: async () => [host],
    connect: async () => ["conversation-pagination", "agent-tasks"],
    disconnect: async () => {},
    abandon: async () => {},
    dispose: () => {},
  };

  controller.connection = fakeConnection;
  controller.server = {
    hosts: [host],
    hostId: host.hostId,
    status: "connecting",
    message: null,
    offline: false,
  };
  controller.attempt = 1;
  await controller.showWorkspace(
    fakeConnection,
    host,
    ["conversation-pagination", "agent-tasks"],
    1,
  );
  await new Promise((r) => setTimeout(r, 10));

  return { controller, host, readReceiptsByAgent, conversationGetsByAgent };
}

describe("BridgeController performance, cache, prefetch & single-click guards", () => {
  it("prefetches on hover with strictly zero read receipts and instant subsequent open", async () => {
    globalThis.localStorage?.clear();
    const { controller, readReceiptsByAgent } = await createConnectedController({ rttMs: 30 });
    try {
      await controller.prefetchAgent("agent-3");
      await new Promise((r) => setTimeout(r, 50));

      expect(readReceiptsByAgent.get("agent-3") ?? 0).toBe(0);
      expect(controller.getSnapshot().activeChat).toBeNull();

      // Deduplicated prefetch within TTL does not fire a second request
      await controller.prefetchAgent("agent-3");

      // Opening the prefetched bot serves messages synchronously with zero spinner
      controller.openAgent("agent-3");
      const snap = controller.getSnapshot();
      expect(snap.activeChat?.agentId).toBe("agent-3");
      expect(snap.activeChat?.messages.length).toBe(40);
      expect(snap.activeChat?.cached).toBe(true);
    } finally {
      controller.dispose();
    }
  });

  it("coalesces streaming deltas to 1 publish each and keeps sidebar slices referentially identical", async () => {
    globalThis.localStorage?.clear();
    const { controller } = await createConnectedController({ rttMs: 5 });
    try {
      controller.openAgent("agent-0");
      await new Promise((r) => setTimeout(r, 40));
      expect(controller.getSnapshot().activeChat?.status).toBe("ready");

      let publishes = 0;
      let agentsChanges = 0;
      let channelsChanges = 0;
      let foldersChanges = 0;
      let prev = controller.getSnapshot();
      const firstMsgRef = prev.activeChat?.messages[0];

      const unsub = controller.subscribe(() => {
        publishes++;
        const next = controller.getSnapshot();
        if (next.agents !== prev.agents) agentsChanges++;
        if (next.channels !== prev.channels) channelsChanges++;
        if (next.folders !== prev.folders) foldersChanges++;
        expect(next.activeChat?.messages[0]).toBe(firstMsgRef);
        prev = next;
      });

      for (let i = 0; i < 40; i++) {
        controller.handleHostEvent({
          type: "conversation-delta",
          agentId: "agent-0",
          threadId: "thread-agent-0",
          turnId: "turn-stream",
          messageId: "stream-1",
          delta: ` w${i}`,
          createdAt: new Date().toISOString(),
          revision: 11 + i,
        });
        await Promise.resolve();
        await Promise.resolve();
      }
      unsub();

      expect(publishes).toBe(40);
      expect(agentsChanges).toBe(0);
      expect(channelsChanges).toBe(0);
      expect(foldersChanges).toBe(0);
      expect(controller.getSnapshot().activeChat?.messages.at(-1)?.text).toContain("w39");
    } finally {
      controller.dispose();
    }
  });

  it("guarded closeConversation(expected) never clobbers a newly clicked bot", async () => {
    globalThis.localStorage?.clear();
    const { controller } = await createConnectedController({ rttMs: 5 });
    try {
      controller.openAgent("agent-0");
      await new Promise((r) => setTimeout(r, 30));

      // User clicks agent-1 before old view unmount cleanup runs for agent-0
      controller.openAgent("agent-1");
      controller.closeConversation({ kind: "agent", id: "agent-0", taskId: null });

      expect(controller.getSnapshot().activeChat?.agentId).toBe("agent-1");
      expect(controller.getSnapshot().activeView).toEqual({
        kind: "agent",
        agentId: "agent-1",
        taskId: null,
      });

      // Matching closeConversation DOES close and publish immediately
      controller.closeConversation({ kind: "agent", id: "agent-1", taskId: null });
      expect(controller.getSnapshot().activeChat).toBeNull();
    } finally {
      controller.dispose();
    }
  });

  it("persists cached preview for offline viewing across reload and clears it on signOut", async () => {
    globalThis.localStorage?.clear();
    const { controller, host } = await createConnectedController({ rttMs: 5 });
    controller.openAgent("agent-1");
    await new Promise((r) => setTimeout(r, 40));
    controller.dispose(); // flushes persisted cache

    const offlineController = new BridgeController("http://127.0.0.1:28425") as any;
    try {
      offlineController.server = {
        hosts: [host],
        hostId: host.hostId,
        status: "failed",
        message: "Server unreachable",
        offline: true,
      };
      offlineController.openAgent("agent-1");
      const snap = offlineController.getSnapshot();
      expect(snap.activeChat?.agentId).toBe("agent-1");
      expect(snap.activeChat?.cached).toBe(true);
      expect(snap.activeChat?.messages.length).toBeGreaterThan(0);

      await offlineController.signOut();
      expect(offlineController.getSnapshot().activeChat).toBeNull();
      expect(globalThis.localStorage?.getItem("t3-openbot:conv-cache-v1")).toBeNull();
    } finally {
      offlineController.dispose();
    }
  });
});
