// A pretend OpenBot for the try: account service, signal service and one computer with invented agents. Loopback only.
// The computer's side of the encrypted relay is OpenBot's own class. Prints one JSON line with its ports.
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { teamProtocolV2AuthenticationTranscript } from "@openbot/contracts/team-protocol";
import { decodeTeamProtocolV2FileChunk } from "@openbot/contracts/team-protocol/v2";
import { decodeTeamProtocolV8CurrentEvent } from "@openbot/contracts/team-protocol/v8-webrtc-adapter";
import { optionalTeamEvent } from "@openbot/contracts/team-protocol/optional-events";
import { decodeTeamProtocolV10WebRtcHttpResponse } from "@openbot/contracts/team-protocol/v10-webrtc-adapter";
import { teamSideRouteCodec } from "@openbot/contracts/team-protocol/side-routes";
import { catalog, more, MORE_CAPABILITIES } from "./pretend-more";
import { PNG } from "./pretend-pictures";
import { TeamRelay } from "./team-relay";

const tls = { key: readFileSync(process.argv[2]!, "utf8"), cert: readFileSync(process.argv[3]!, "utf8") };
const { publicKey, privateKey } = generateKeyPairSync("ed25519"), pem = publicKey.export({ type: "spki", format: "pem" }).toString().trim();
const log = (what: string, value: unknown = "") => console.error(what, typeof value === "string" ? value : JSON.stringify(value));
const HOST = "host-1", SESSION = "session-1", TICKET = "ticket-1", user = { id: "user-1", email: "demo@example.com", name: "Demo", avatarUrl: null, analyticsEnabled: false };
const member = { id: "member-1", username: user.email, email: user.email, name: user.name, avatarUrl: null, role: "owner", createdAt: "2030-01-01T09:00:00.000Z", disabled: false };
const at = (minutes: number) => new Date(Date.UTC(2030, 0, 1, 9, minutes)).toISOString();
const message = (id: string, author: string, text: string, minutes: number, status = "completed") => ({ id, author, source: author, text, createdAt: at(minutes), status });
const files: Record<string, { name: string; mimeType: string; base64: string }> = {
  "file-plan": { name: "balcony.png", mimeType: "image/png", base64: PNG },
  "file-bed": { name: "bed.png", mimeType: "image/png", base64: PNG },
  "file-list": { name: "watering.md", mimeType: "text/markdown", base64: Buffer.from("# Watering\n\n- Tomatoes: every day\n").toString("base64") },
};
const attachment = (id: string) => { const { name, mimeType, base64 } = files[id]!, isPicture = mimeType.startsWith("image/"); return { id, name, mimeType, size: Buffer.from(base64, "base64").length, kind: isPicture ? "image" : "file", previewKind: isPicture ? "image" : "text", previewUrl: null, ...(isPicture ? { width: 480, height: 300 } : {}) }; };
const AGENTS = [["agent-1", "Mira", "Gardener", 150], ["agent-2", "Otto", "Editor", 30], ["agent-3", "Lumi", "Designer", 280], ["agent-4", "Basil", "Cook", 100], ["agent-5", "Juno", "Travel planner", 215], ["agent-6", "Pip", "Bookkeeper", 320]] as const;
const chats: Record<string, any[]> = {
  "agent-1": [
    message("m1", "user", "Which plants on the balcony need water this week?", 1),
    { ...message("m2", "assistant", "Three of them:\n\n| Plant | When |\n|---|---|\n| **Tomatoes** | every day, in the morning |\n| **Basil** | every second day |\n| **Mint** | on Friday |\n\nI wrote this down long before the mod was opened. More in [the garden book](https://example.org/garden).", 2), trace: { startedAt: at(1), endedAt: at(2), steps: [{ id: "s1", kind: "reasoning", text: "The forecast says no rain until Friday.", startedAt: at(1), endedAt: at(2) }, { id: "s2", kind: "tool", command: "cat balcony/plants.md", startedAt: at(1), endedAt: at(2) }] } },
    { ...message("m3", "assistant", "Here is the plan, and the list as a file.", 3), attachments: [attachment("file-plan"), attachment("file-list")] },
  ],
  "agent-2": [message("m4", "assistant", "The newsletter is ready.", 3), message("m4b", "user", "Send it to the printer", 4), { ...message("m4c", "assistant", "The printer is off", 5, "failed"), turnId: "turn-old" }], "agent-3": Array.from({ length: 70 }, (_, index) => message(`l${index}`, index % 2 ? "assistant" : "user", `Colour number ${index + 1}`, index)), "agent-4": [message("m5", "assistant", "Soup on Monday, bread on Tuesday.", 4)], "agent-5": [message("m6", "assistant", "The train at 9:14 is the quiet one.", 5)], "agent-6": [message("m7", "assistant", "All receipts of May are filed.", 6)],
};
const settings: Record<string, { model: string; reasoningEffort: string }> = {};
const revision: Record<string, number> = {}, turn: Record<string, string | null> = {}, unread: Record<string, number> = { "agent-2": 1, "agent-5": 3 };
const made: any[] = [];
const agents = () => [...AGENTS.map(([id, name, title, hue], index) => ({ id, provider: "claude", name, title, description: "", notifications: true, model: settings[id]?.model ?? "claude-opus-5-5", reasoningEffort: settings[id]?.reasoningEffort ?? "high", threadId: `thread-${id.slice(6)}`, workspacePath: "/demo", preview: chats[id]!.at(-1)?.text ?? "", updatedAt: at(index), avatarSeed: `seed-${index}`, avatarHue: hue, avatarUrl: null })), ...made];
const MODELS = [["claude", "claude-opus-5-5", "Claude Opus 5.5"], ["claude", "claude-haiku-5-5", "Claude Haiku 5.5"], ["codex", "gpt-5.6-luna", "GPT-5.6 Luna"]].map(([provider, id, name]) => ({ provider, id, name, description: "", defaultReasoningEffort: "medium", supportedReasoningEfforts: ["low", "medium", "high"] }));
const STATUS = { phase: "ready", cliVersion: "2.1.231", auth: { kind: "chatgpt", email: "demo@example.com" }, providers: ["claude", "codex"].map((id) => ({ id, state: "available", version: "1.0.0", message: null, email: "demo@example.com" })), capabilities: { chat: "ready", browser: "ready", computerUse: "ready" }, message: null, fullAccess: true };
const LAYOUT = { revision: 1, sections: [{ id: "folder-home", name: "Home" }, { id: "folder-kitchen", name: "Kitchen", parentId: "folder-home" }], order: ["folder-home", "folder-kitchen", "people", "unassigned"], agentAssignments: { "agent-1": "folder-home", "agent-4": "folder-kitchen" }, agentOrder: [] };
const task = (id: string, agentId: string, title: string, more: object = {}) => ({ id, agentId, threadId: `thread-${id}`, origin: "user", title, state: "idle", outcome: "completed", hold: null, activeTurnId: null, progress: null, error: null, queuedMessages: [], createdAt: at(1), updatedAt: at(4), closedAt: null, ...more });
const tasks: Record<string, any[]> = { "agent-1": [task("task-seeds", "agent-1", "Order seeds for spring")] }, taskChats: Record<string, any[]> = { "task-seeds": [message("t1", "user", "Order seeds for spring", 1), message("t2", "assistant", "Six bags are on their way.", 2)] };
const channel = { id: "channel-1", name: "harvest", title: "", instructions: "", members: [{ agentId: "agent-1" }, { agentId: "agent-4" }], leadAgentId: "agent-1", archived: false, revision: 3, createdAt: at(1), unreadCount: 2, activeTasks: 0, lastMessage: { authorName: "Mira", author: { kind: "agent", id: "agent-1" }, text: "The first tomatoes are ripe.", at: at(5) } };
const channels = [channel];
const inChannel = (sequence: number, author: object, text: string) => ({ id: `cm-${sequence}`, channelId: "channel-1", sequence, author, taskId: null, superseded: false, message: message(`cmm-${sequence}`, (author as any).kind === "member" ? "user" : "assistant", text, sequence) });
const channelChat = [inChannel(1, { kind: "member", id: "member-1", name: "Demo" }, "Who tells me when the tomatoes are ripe?"), inChannel(2, { kind: "agent", id: "agent-1", name: "Mira" }, "I do. The first ones are ripe."), inChannel(3, { kind: "agent", id: "agent-4", name: "Basil" }, "Then there is soup on Monday.")];
/** Set by a check: what waits for the reader. */
const waitingFor = { prompts: [] as any[], approvals: [] as any[], takeovers: [] as any[] };
const base = (id: string) => ({ agentId: id, threadId: `thread-${id.slice(6)}`, turnId: `turn-ask-${id}` });
function ask(what: string, id = "agent-1") {
  if (what === "question") { const prompt = { ...base(id), requestId: "ask-1", questions: [{ id: "q1", header: "Where", question: "Where should the new herbs go?", isSecret: false, options: [{ label: "Balcony", description: "Sun until noon" }, { label: "Kitchen", description: "Close to the pan" }] }] }; waitingFor.prompts = [prompt]; event({ type: "prompt", ...prompt }); }
  if (what === "approval") { const approval = { ...base(id), requestId: "allow-1", kind: "command", command: "curl -O https://example.org/seeds.csv", cwd: "/demo/garden", reason: "To get this year's list of seeds.", grantRoot: null, permissions: null }; waitingFor.approvals = [approval]; event({ type: "approval", approval }); }
  if (what === "change" || what === "access") { const approval = { ...base(id), requestId: `allow-${what}`, kind: what === "change" ? "file-change" : "permissions", command: null, cwd: "/demo/garden", reason: "For the plan.", grantRoot: null, permissions: what === "access" ? { network: true, fileSystem: { read: ["/demo"], write: ["/demo/garden"] } } : null }; waitingFor.approvals = [approval]; event({ type: "approval", approval }); }
  if (what === "takeover") { const request = { ...base(id), requestId: "browser-1", tabId: "tab-1" }; waitingFor.takeovers = [request]; event({ type: "browser-takeover-requested", request }); }
  if (what === "unread") { unread["agent-6"] = 2; event({ type: "conversation", snapshot: snapshot("agent-6") }); }
}
const runtime = () => ({ type: "runtime-snapshot", snapshot: { bots: agents().map(({ id, name, preview, updatedAt, avatarSeed, avatarHue }) => ({ id, name, notifications: true, preview: preview.slice(0, 200), updatedAt, avatarSeed, avatarHue, avatarUrl: null })), activeTurns: Object.entries(turn).flatMap(([agentId, turnId]) => (turnId ? [{ agentId, threadId: `thread-${agentId.slice(6)}`, turnId }] : [])), work: [], latestMessages: [], attentionComplete: true, pendingPrompts: waitingFor.prompts, pendingApprovals: waitingFor.approvals.map((approval) => ({ ...approval, truncated: false })), pendingBrowserTakeovers: waitingFor.takeovers, failedTurns: [] } });
/** Lists and chats kept in step. Only chats and unread numbers are; for the rest the client asks as before. */
const synced = new Set<string>();
const tellSync = (payload: object) => send("events", { version: 2, type: "event", sequence: ++sequence, payload });
const chatOf = (log: string) => log.split(":")[1]!;
const syncChat = (log: string, reset: boolean) => { const id = chatOf(log), all = chats[id] ?? [], from = reset ? Math.max(0, all.length - 50) : Math.max(0, all.length - 3); tellSync({ type: "sync-log-changes", log, rows: all.slice(from).map((value, index) => ({ key: value.id, order: String(from + index).padStart(8, "0"), value })), deletes: [], cursor: `c${revision[id] ?? 1}`, reset, olderCursor: reset && from > 0 ? `at-${from}` : null, synced: true, meta: { agentId: id, threadId: `thread-${id.slice(6)}`, activeTurnId: turn[id] ?? null, revision: revision[id] ?? 1, messageCount: all.length, oldestAt: null, historyExtent: false, readState: read(unread[id] ?? 0) } }); };
const syncReads = () => { if (synced.has("conversation-reads.v1")) tellSync({ type: "sync-changes", collection: "conversation-reads.v1", upserts: agents().map(({ id }) => ({ key: id, version: `v${unread[id] ?? 0}`, value: { agentId: id, ...read(unread[id] ?? 0) } })), deletes: [], synced: true }); };
function syncAsked(control: any) {
  if (control.type === "sync-barrier") return tellSync({ type: "sync-barrier", id: control.id });
  if (control.type === "sync-unsubscribe") return void synced.delete(control.collection);
  if (control.type === "sync-log-subscribe" && control.log.startsWith("agent-messages.v1:")) { synced.add(control.log); return syncChat(control.log, control.after === null); }
  if (control.type === "sync-subscribe" && control.collection === "conversation-reads.v1") { synced.add(control.collection); return syncReads(); }
  if (/subscribe$/.test(control.type)) tellSync({ type: "sync-unavailable", collection: control.log ?? control.collection });
}
/** What reached the computer, for the checks to look at. */
const received: { method: string; path: string; body: any }[] = [];
const snapshot = (id: string) => ({ agentId: id, threadId: `thread-${id.slice(6)}`, activeTurnId: turn[id] ?? null, revision: revision[id] ?? 1, messages: chats[id] ?? [] });
let query = new URLSearchParams();
const page = (id: string) => { const all = chats[id] ?? [], end = Number([...query.values()].find((value) => /^at-\d+$/.test(value))?.slice(3) ?? all.length), from = Math.max(0, end - 50); return { ...snapshot(id), messages: all.slice(from, end), references: {}, pageInfo: { hasOlder: from > 0, olderCursor: from > 0 ? `at-${from}` : null }, readState: read(0) }; };

/** The computer speaks of bots where the client says agents. */
const wire = (value: any): any => (Array.isArray(value) ? value.map(wire) : value !== null && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, one]) => (key === "marketplaceSource" && one ? [key, (({ listingId, ...rest }) => ({ ...rest, agentId: listingId }))(one as any)] : [KEYS[key] ?? key, wire(one)]))) : value);
const KEYS: Record<string, string> = process.env.AGENT_KEYS === "1" ? {} : { agentId: "botId", recipientAgentId: "recipientBotId", ownerAgentId: "ownerBotId" };
let send: (channel: "rpc" | "events" | "files", value: unknown) => void = () => {}, sequence = 0;
/** The client drops the connection over one wrong message. Its own checks say here which one it would be. */
const fits = (what: string, work: () => unknown) => { try { work(); return true; } catch (error) { log(`WRONG SHAPE ${what}`, String(error).slice(0, 300)); return false; } };
const event = (payload: any) => { if (payload.type === "conversation") { const log = `agent-messages.v1:${payload.snapshot.agentId}`; if (synced.has(log)) syncChat(log, false); syncReads(); }
  const wired = /^(agent-task|channel|message-pins|workflows|dashboard|email)/.test(payload.type) ? payload : wire(payload); if (fits(`event ${payload.type}`, () => {
  const frame = { version: 2, type: "event", sequence: 1, payload: wired } as any;
  if (!optionalTeamEvent(wired, { agentTaskUiBlocks: true, promptMultiSelect: true, deltaItemType: true }) && decodeTeamProtocolV8CurrentEvent(frame).status !== "known") throw new Error("Not an event the client knows");
})) send("events", { version: 2, type: "event", sequence: ++sequence, payload: wired }); };
const answerTo = (method: string, path: string, body: any) => { query = new URLSearchParams(path.split("?")[1] ?? ""); const { status, body: value } = api(method, path.split("?")[0]!, body), side = teamSideRouteCodec(path), wired = { status, body: side ? value : wire(value) };
  // Small files travel inside the answer.
  if (((method === "GET" && path.startsWith("/v1/attachments/")) || path === "/v1/email/attachment") && status === 200) { const { name, mimeType, base64 } = value as any; return { status, file: { name, mimeType, size: Buffer.from(base64, "base64").length, inline: base64 }, body: null } as any; }
  return fits(`${method} ${path}`, () => (side ? side.response(path, status, wired.body as never, {} as never) : decodeTeamProtocolV10WebRtcHttpResponse(method, path, status, wired.body))) ? wired : { status: 500, body: { error: "The pretend host has a wrong answer" } }; };
function answer(id: string, text: string) {
  const words = `You wrote “${text}”. This answer grows while you watch, word by word, through OpenBot's own encrypted connection.`.split(" "), entry = message(`a${Date.now()}`, "assistant", "", 11, "streaming");
  const turnId = (turn[id] = `turn-${Date.now()}`), threadId = `thread-${id.slice(6)}`; chats[id]!.push(entry);
  event({ type: "turn-started", agentId: id, threadId, turnId });
  let count = 0;
  const timer = setInterval(() => {
    count += 1; entry.text = words.slice(0, count).join(" "); revision[id] = (revision[id] ?? 1) + 1;
    const isOver = count >= words.length || turn[id] !== turnId;
    if (isOver) { clearInterval(timer); entry.status = turn[id] !== turnId ? "interrupted" : /go wrong/.test(text) ? "failed" : "completed"; event({ type: "turn-completed", agentId: id, threadId, turnId, status: entry.status }); turn[id] = null; }
    event({ type: "conversation", snapshot: snapshot(id) });
  }, 90);
}
const addAgent = (more: object) => { const one = { ...agents()[0], ...more, id: `agent-${7 + made.length}`, threadId: `thread-${7 + made.length}`, preview: "", updatedAt: at(12), avatarSeed: "new" }; made.push(one); chats[one.id] = []; event({ type: "bots-changed", bots: agents() }); return one; };
const world = { chats, tasks, taskChats, task, attachment, event, answer, agents, addAgent, active: (id: string) => turn[id] ?? null };
function api(method: string, path: string, body: any): { status: number; body: unknown } {
  const [, id, what] = /^\/v1\/agents\/(agent-[\w]+)\/([\w-]+)/.exec(path) ?? [/^\/v1\/agents\/(agent-\w+)$/.exec(path)].map((found) => ["", found?.[1]] as const)[0]!, who = body?.agentId ?? body?.botId;
  if (path === "/v1/compatibility") return ok(mode === "old" ? { ...SUPPORT, capabilities: CAPABILITIES.split(",") } : SUPPORT);
  if (path === "/v1/me") return ok(member);
  if (path === "/v1/admin/host/update/status" || path === "/v1/admin/host/update/check") return ok({ phase: "up-to-date", currentVersion: "0.91.1", availableVersion: null, progress: null, errorCode: null, remoteUpdates: "allowed", autoDownload: false, autoInstall: false, restart: null });
  const second = more(method, path, body, world); if (second) return second;
  if (path === "/v1/agents" && method === "POST") return ok(addAgent(body));
  if (path === "/v1/agents") return ok(agents());
  if (path === "/v1/agents/models") return ok(MODELS);
  if (path === "/v1/agents/status") return ok(STATUS);
  if (path === "/v1/agents/conversation-reads") return ok(Object.fromEntries(agents().map((agent) => [agent.id, read(unread[agent.id] ?? 0)])));
  if (path === "/v1/team/presence") return ok({ serverId: HOST, members: [{ ...member, online: true, typingAgentId: null, typingBotId: null }], updatedAt: at(0) });
  if (path === "/v1/team/members") return ok([member]);
  if (path === "/v1/team/invites") return ok([]);
  if (path === "/v1/sidebar-layout" || path === "/v1/sidebar-folders") return ok(LAYOUT);
  if (path === "/v1/sidebar-pins") return ok({ items: [{ kind: "agent", id: "agent-5" }], updatedAt: null });
  if (path === "/v1/channels") return ok(channels);
  if (path === "/v1/channels/read") return ok({ channel, messages: channelChat, tasks: [], olderCursor: null, throughSequence: channelChat.length });
  if (path === "/v1/channels/commands") {
    if (body.type === "read") channel.unreadCount = 0;
    if (body.type === "send" || body.type === "message") { channelChat.push(inChannel(channelChat.length + 1, { kind: "member", id: "member-1", name: "Demo" }, String(body.text))); channel.revision += 1; event({ type: "channels-changed", channelId: "channel-1", revision: channel.revision }); }
    if (body.type === "create") { const one = { ...channel, ...body.draft, id: `channel-${channels.length + 1}`, unreadCount: 0, lastMessage: null }; channels.push(one as never); return ok(one); }
    return ok(channel);
  }
  if (path === "/v1/agent-tasks/list") return ok({ agentId: who, tasks: tasks[who] ?? [], limit: 4 });
  if (path === "/v1/agent-tasks/read") return ok({ agentId: who, threadId: `thread-${body.taskId}`, activeTurnId: null, revision: 1, messages: taskChats[body.taskId] ?? [] });
  if (path === "/v1/agent-tasks/start") {
    const one = task(`task-${Date.now()}`, who, String(body.text).slice(0, 60)); (tasks[who] ??= []).unshift(one);
    taskChats[one.id] = [message(`u${Date.now()}`, "user", String(body.text), 10), message(`a${Date.now()}`, "assistant", `Done in a thread of its own: ${body.text}`, 11)];
    if (/ask me/.test(String(body.text))) {
      taskChats[one.id]!.pop(); one.state = "running"; one.outcome = null; one.activeTurnId = `turn-${one.id}`;
      const prompt = { agentId: who, threadId: one.threadId, turnId: one.activeTurnId, requestId: `ask-${one.id}`, questions: [{ id: "q1", header: "Pot", question: "Which pot?", isSecret: false, options: [{ label: "Blue", description: "The large one" }] }] };
      waitingFor.prompts = [prompt]; setTimeout(() => event({ type: "prompt", ...prompt }), 80);
    }
    setTimeout(() => event({ type: "agent-tasks-changed", snapshot: { agentId: who, tasks: tasks[who], limit: 4 } }), 50);
    return ok(one);
  }
  if (path === "/v1/agent-threads/rename") { const one = tasks[who]!.find((entry) => entry.id === body.taskId); one.title = body.title; event({ type: "agent-tasks-changed", snapshot: { agentId: who, tasks: tasks[who], limit: 4 } }); return ok(one); }
  if (path === "/v1/agent-tasks/close" || path === "/v1/agent-threads/delete") { tasks[who] = tasks[who]!.filter((entry) => entry.id !== body.taskId); event({ type: "agent-tasks-changed", snapshot: { agentId: who, tasks: tasks[who], limit: 4 } }); return ok({}); }
  if (path === "/v1/prompts/respond") { waitingFor.prompts = []; event({ type: "agent-input-resolved", kind: "prompt", requestId: body.requestId, agentId: "agent-1" }); return nothing; }
  if (path === "/v1/approvals/respond") { waitingFor.approvals = []; event({ type: "agent-input-resolved", kind: "approval", requestId: body.requestId, agentId: "agent-1" }); return nothing; }
  if (path === "/v1/browser-takeovers/respond") { waitingFor.takeovers = []; event({ type: "browser-takeover-resolved", requestId: body.requestId, agentId: "agent-1" }); return nothing; }
  const file = /^\/v1\/attachments\/([\w-]+)$/.exec(path)?.[1];
  if (file && method === "GET" && files[file]) return ok(files[file]);
  if (file && method === "DELETE") return nothing;
  if (path === "/v1/attachments" && method === "POST" && body?.sentFile) { const id = `sent-${Object.keys(files).length}`; files[id] = body.sentFile; return ok(attachment(id)); }
  if (id && !what && (method === "PATCH" || method === "PUT")) { settings[id] = { ...settings[id]!, ...body }; event({ type: "bots-changed", bots: agents() }); return ok(agents().find((agent) => agent.id === id)); }
  if (id && path.endsWith("/conversation/read")) { unread[id] = 0; syncReads(); return ok(read(0)); }
  if (id && what === "conversation") return ok({ ...snapshot(id), readState: read(0) });
  if (id && what === "conversation-page") return ok(page(id));
  if (id && what === "interrupt") { turn[id] = "stopped"; return nothing; }
  if (id && what === "messages" && method === "POST") {
    if (mode === "refuse") return { status: 503, body: { error: "The computer is asleep" } };
    unread[id] = 0;
    chats[id]!.push({ ...message(`u${Date.now()}`, "user", String(body.text), 10), ...(body.attachmentDraftIds?.length ? { attachments: body.attachmentDraftIds.map(attachment) } : {}) }); revision[id] = (revision[id] ?? 1) + 1;
    setTimeout(() => answer(id, String(body.text)), 300);
    return ok({ messageId: chats[id]!.at(-1).id, clientMessageId: body.clientMessageId ?? null, queued: false, deliveries: [{ id: "d1", recipientAgentId: id, status: "queued", position: null }] });
  }
  return { status: 404, body: { error: "Not in the pretend host" } };
}
const nothing = { status: 204, body: null }, ok = (body: unknown) => ({ status: 200, body }), read = (unreadCount: number) => ({ unreadCount, firstUnreadMessageId: null, throughMessageId: null });
const CAPABILITIES = "conversation-pagination,sidebar-layout,sidebar-pins-v1,channel-chats-v1,agent-tasks-v1,agent-threads-v1,agent-thread-files-v1,agent-turn-retry-v1,agent-create-model,sync-v1,sync-log-meta-v1,agent-welcome-v1", FOLDERS = "sidebar-folders-v1";
const SUPPORT = { protocol: { minimum: 1, maximum: Number(process.env.PROTOCOL ?? 9) }, appVersion: "0.91.1", capabilities: (process.env.CAPS ?? `${CAPABILITIES},${FOLDERS},${MORE_CAPABILITIES}`).split(",") };

const coming = new Map<string, { name: string; mimeType: string; sha256: string; bytes: Uint8Array }>();
function startComputer(connectionId: string, grant: string, plain: string) {
  let clientNonce = "", hostNonce = "", binding = { localFingerprint: "", remoteFingerprint: "" };
  const relay = new TeamRelay({
    role: "host", signalUrl: plain, connectionId, grant, accept: () => true,
    connected: (value) => { binding = value; log("RELAY OPEN, encrypted"); }, lost: () => log("relay lost"),
    data: (channel, data) => {
      if (typeof data !== "string") { const { transferId, offset, bytes } = decodeTeamProtocolV2FileChunk(data as Uint8Array); return void coming.get(transferId)?.bytes.set(bytes, offset); }
      const frame = JSON.parse(data);
      if (channel === "files") {
        const { transferId } = frame, told = (receivedThrough: number) => send("files", { version: 2, type: "file-ack", transferId, receivedThrough });
        if (frame.type === "file-open") { coming.set(transferId, { name: frame.name, mimeType: frame.mimeType, sha256: frame.sha256, bytes: new Uint8Array(frame.size) }); return told(0); }
        const file = coming.get(transferId);
        if (frame.type !== "file-complete" || !file) return;
        const whole = createHash("sha256").update(file.bytes).digest("hex") === file.sha256;
        log(whole ? "FILE" : "WRONG FILE", `${file.name} ${file.bytes.length}`);
        return whole ? told(file.bytes.length) : send("files", { version: 2, type: "file-cancel", transferId, reason: "Not what was sent" });
      }
      if (channel === "events") return void (frame.control?.type === "runtime-snapshot-request" ? event(runtime()) : /^sync-/.test(frame.control?.type ?? "") ? syncAsked(frame.control) : frame.type === "event-ack" || log("event frame", frame));
      if (frame.type === "auth-init") {
        clientNonce = frame.clientNonce; hostNonce = randomBytes(24).toString("base64url");
        const transcript = teamProtocolV2AuthenticationTranscript({ hostId: wanted, sessionId: SESSION, ticket: frame.ticket, clientPublicKey: frame.clientPublicKey, clientNonce, hostNonce, clientFingerprint: binding.remoteFingerprint, hostFingerprint: binding.localFingerprint });
        send("rpc", { version: 2, type: "auth-ready", clientNonce, hostNonce, signature: sign(null, Buffer.from(transcript), privateKey).toString("base64url") });
      } else if (frame.type === "auth-complete") { log("LOGGED IN to the computer"); send("rpc", { version: 2, type: "auth-confirmed", clientNonce, hostNonce }); }
      else if (frame.type === "request") {
        const { method = "GET", path = "", body, bodyTransferId } = frame.payload ?? {}, file = coming.get(bodyTransferId), result = answerTo(method, path, file ? { sentFile: { name: file.name, mimeType: file.mimeType, base64: Buffer.from(file.bytes).toString("base64") } } : body), { status } = result;
        received.push({ method, path, body });
        log(`${method} ${path}`, `${result.status}${result.status === 404 ? ` ${JSON.stringify(frame).slice(0, 300)}` : ""}`);
        send("rpc", { version: 2, type: "response", requestId: frame.requestId, result });
      } else log("frame", data.slice(0, 300));
    },
  });
  sequence = 0; synced.clear();
  send = (channel, value) => void relay.send(channel, JSON.stringify(value)).catch((error) => log("send failed", String(error)));
}

let wanted = HOST; const open = new Set<any>();
let mode = "", said = 0;
const waiting = new Map<string, any>(), GRANTS = new Map<string, string>();
const sockets = {
  open(ws: any) { open.add(ws); },
  message(ws: any, data: any) {
    if (ws.data.relay) {
      if (ws.data.other) return void ws.data.other.send(data);
      if (typeof data !== "string") return;
      const connection = GRANTS.get(data);
      if (!connection) return ws.close();
      const other = waiting.get(connection);
      if (!other) return void waiting.set(connection, ws);
      waiting.delete(connection); ws.data.other = other; other.data.other = ws; ws.send("ready"); other.send("ready");
      return;
    }
    const value = JSON.parse(String(data)); log("signal", value.type === "ice-candidate" ? `ice-candidate ${value.candidate.split(" ").slice(2, 8).join(" ").replace(/\d+\.\d+\.\d+\.\d+/g, "<ip>").slice(0, 60)}` : value.type);
    if (value.type === "hello") { ws.data.connection = `connection-${Date.now()}`; ws.send(JSON.stringify({ type: "ready", version: 1, connectionId: ws.data.connection, resumeToken: "resume", iceServers: [{ urls: "stun:127.0.0.1:9" }], capabilities: ["team-relay-v1"] })); }
    if (value.type === "team-relay-request") {
      const grant = () => { const made = `r_${randomBytes(32).toString("base64url")}`; GRANTS.set(made, value.connectionId); return made; };
      startComputer(value.connectionId, grant(), `ws://127.0.0.1:${plain.port}`);
      ws.send(JSON.stringify({ type: "team-relay-grant", version: 1, connectionId: value.connectionId, grant: grant() }));
    }
  },
  close(ws: any) { open.delete(ws); ws.data.other?.close(); },
};
const upgrade = (request: Request, server: any) => (server.upgrade(request, { data: { relay: new URL(request.url).pathname === "/v1/team-relay" } }) ? undefined : new Response("no", { status: 404 }));
const plain = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: upgrade, websocket: sockets as any });
const secure = Bun.serve({ hostname: "127.0.0.1", port: 0, tls, fetch: upgrade, websocket: sockets as any });
const service = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
  const { pathname } = new URL(request.url), soon = Date.now() + 600_000; log("service", `${request.method} ${pathname}`);
  if (pathname === "/check/say") { const { agentId, message: { files: named, ...more } } = await request.json() as any; chats[agentId]!.push({ ...message(`say-${++said}`, "assistant", "", 20), ...more, ...(named ? { attachments: named.map(attachment) } : {}) }); revision[agentId] = (revision[agentId] ?? 1) + 1; event({ type: "conversation", snapshot: snapshot(agentId) }); return Response.json({}); }
  if (pathname.startsWith("/check/mode/")) { mode = pathname.slice(12); return Response.json({}); }
  if (mode === "broken" && pathname === "/v2/remote/sessions/") return Response.json({ error: { code: "unavailable", message: "The computer is asleep" } }, { status: 503 });
  if (mode === "empty" && pathname === "/v2/remote/hosts/") return Response.json({ hosts: [] });
  // For the checks: make something wait, and see what arrived.
  if (pathname.startsWith("/check/ask/")) { ask(pathname.slice(11)); return Response.json({}); }
  if (pathname === "/check/drop") { for (const ws of open) ws.close(); return Response.json({}); }
  if (pathname === "/check/received") return Response.json(received);
  if (pathname === "/v1/auth/email/start") return Response.json({ challengeId: "c1", resendAt: Date.now() + 60_000, expiresAt: soon });
  if (pathname === "/v1/mobile-auth/email/verify" && JSON.stringify(await request.clone().json()).includes("WRNG")) return Response.json({ error: { code: "invalid_code", message: "This code is wrong or too old." } }, { status: 401 });
  if (/^\/v2\/remote\/hosts\/[^/]+\/members\/$/.test(pathname)) return Response.json({ members: [{ membershipId: "member-1", email: user.email, name: user.name, role: "owner", status: "active", avatarUrl: null, createdAt: 1 }] });
  if (/^\/v2\/remote\/hosts\/[^/]+\/invites$/.test(pathname)) return Response.json({ invites: [] });
  if (pathname === "/v1/mobile-auth/email/verify") return Response.json({ sessionToken: "pretend-session", user });
  if (pathname === "/v1/mobile-auth/session") return Response.json(user);
  if (pathname === "/v2/remote/hosts/") return Response.json({ hosts: [{ hostId: HOST, name: "Garden Mac", logoKey: null, devicePublicKey: pem, membershipId: "member-1", role: "owner" }, { hostId: "host-2", name: "Office Mac", logoKey: null, devicePublicKey: pem, membershipId: "member-2", role: "member" }] });
  if (pathname === "/v2/remote/sessions/") { wanted = (await request.json().catch(() => ({})) as any).hostId ?? HOST; return Response.json({ sessionId: SESSION, hostId: wanted, expiresAt: soon, sessionTicket: { ticket: TICKET, expiresAt: soon, signalUrl: `wss://${process.env.SIGNAL_NAME === "loopback" ? `127.0.0.1:${secure.port}` : "signal.openbot.test"}/v1/signal` } }); }
  const listed = catalog(pathname, new URL(request.url).searchParams); if (listed) return Response.json(listed);
  return Response.json({ error: { code: "not_found", message: "Not in the pretend service" } }, { status: 404 });
} });
console.log(JSON.stringify({ service: service.port, secure: secure.port, plain: plain.port }));

if (process.env.LOOK) {
  const one = { agentId: "agent-1", taskId: "task-seeds" };
  for (const [method, path, body] of [["GET", "/v1/compatibility"], ["GET", "/v1/me"], ["GET", "/v1/agents"], ["GET", "/v1/agents/models"], ["GET", "/v1/agents/status"], ["GET", "/v1/agents/conversation-reads"], ["GET", "/v1/sidebar-layout"], ["POST", "/v1/sidebar-pins", {}], ["GET", "/v1/channels"], ["POST", "/v1/channels/read", { channelId: "channel-1" }], ["POST", "/v1/channels/commands", { type: "read" }], ["POST", "/v1/agent-tasks/list", one], ["POST", "/v1/agent-tasks/read", one], ["POST", "/v1/agent-tasks/start", { agentId: "agent-2", text: "x" }], ["POST", "/v1/agent-threads/rename", { ...one, title: "y" }], ["POST", "/v1/agent-tasks/close", { agentId: "agent-1", taskId: "none" }], ["POST", "/v1/prompts/respond", { requestId: "1" }], ["POST", "/v1/approvals/respond", { requestId: "1" }], ["POST", "/v1/browser-takeovers/respond", { requestId: "1" }], ["GET", "/v1/attachments/file-plan"], ["GET", "/v1/agents/agent-1/conversation"], ["GET", "/v1/agents/agent-1/conversation-page?limit=50"], ["POST", "/v1/agents/agent-1/conversation/read", {}], ["GET", "/v1/agents/agent-1/queue"], ["POST", "/v1/agents/agent-1/interrupt", {}], ["PATCH", "/v1/agents/agent-1", { model: "claude-haiku-5-5" }], ["POST", "/v1/agents/agent-3/messages", { text: "x", attachmentDraftIds: [] }], ["POST", "/v1/agents", { name: "New" }],
    ["GET", "/v1/agents/agent-1/routines"], ["POST", "/v1/routines-once/create", { owner: { kind: "agent", id: "agent-1" }, name: "x", instruction: "y", active: true, schedule: { kind: "once", date: "2030-01-02", time: "09:00" } }], ["POST", "/v1/routines-once/list", { owner: { kind: "agent", id: "agent-1" } }], ["POST", "/v1/agents/agent-1/routines", { name: "x", instruction: "y", active: true, schedule: { kind: "daily", time: "09:00" } }], ["GET", "/v1/team/presence"], ["GET", "/v1/team/members"], ["GET", "/v1/team/invites"], ["PATCH", "/v1/agents/agent-1/routines/routine-water", { active: false }], ["PATCH", "/v1/agents/agent-1/routines/routine-water", { active: true }], ["POST", "/v1/agents/agent-1/routines/routine-water/test"], ["GET", "/v1/agents/agent-1/routines/routine-water/runs?limit=10"], ["DELETE", "/v1/agents/agent-1/routines/routine-list"],
    ["POST", "/v1/channels/routines", { channelId: "channel-1" }], ["POST", "/v1/channels/memories", { channelId: "channel-1" }], ["POST", "/v1/agent-memories/page", { agentId: "agent-1", after: null }], ["GET", "/v1/agents/agent-1/memories"], ["POST", "/v1/agents/agent-1/memories", { text: "x" }], ["PATCH", "/v1/agents/agent-1/memories/memory-1", { text: "x" }], ["DELETE", "/v1/agents/agent-1/memories/memory-2"],
    ["POST", "/v1/admin/skills/list", { agentId: "agent-1" }], ["POST", "/v1/admin/skills/set-enabled", { agentId: "agent-1", skillId: "skill-weather", enabled: false }], ["POST", "/v1/admin/skills/install", { agentId: "agent-2", skillId: "skill-recipes" }],
    ["POST", "/v1/storage/usage", { scope: "agent", agentId: "agent-1" }], ["POST", "/v1/storage/channel-files", { channelId: "channel-1" }], ["POST", "/v1/storage/delete-file", { fileId: "file-list" }], ["GET", "/v1/browser/tabs"], ["POST", "/v1/browser/preview", { tabId: "tab-1" }], ["POST", "/v1/browser/reload", { tabId: "tab-1" }], ["POST", "/v1/browser/navigate", { tabId: "tab-1", direction: "back" }], ["POST", "/v1/browser/close", { tabId: "tab-1" }],
    ["POST", "/v1/message-pins/list", { agentId: "agent-1" }], ["POST", "/v1/message-pins/set", { agentId: "agent-1", taskId: null, messageId: "m2", pinned: true }], ["POST", "/v1/messages/search-threads", { query: "a", agentId: null, cursor: null }], ["POST", "/v1/agent-threads/branch", { agentId: "agent-1", taskId: null, messageId: "m2", requestId: "r" }], ["GET", "/v1/agents/agent-2/queue"], ["POST", "/v1/agents/agent-2/queue/cancel", { deliveryId: "delivery-1" }],
    ["POST", "/v1/workflows/list", {}], ["POST", "/v1/workflows/runs", { workflowId: "workflow-1", limit: 1 }], ["POST", "/v1/workflows/start-run", { workflowId: "workflow-2", requestId: "r" }], ["POST", "/v1/workflows/stop-run", { runId: "workflow-run-2" }], ["POST", "/v1/workflows/decide", { stepId: "step-1", approved: true }], ["POST", "/v1/workflows/pause", { workflowId: "workflow-1", paused: true }], ["POST", "/v1/routine-calendar", { from: at(0), to: at(1) }],
    ["POST", "/v1/dashboard", {}], ["POST", "/v1/dashboard/actions", { type: "resize", cardId: "card-2", cols: 4, rows: 2 }], ["POST", "/v1/dashboard/pages", {}], ["POST", "/v1/dashboard/pages/read", { pageId: "page-1" }], ["POST", "/v1/dashboard/pages/read", { pageId: "page-2" }], ["POST", "/v1/dashboard/pages/actions", { type: "set-main", pageId: "page-2" }],
    ["POST", "/v1/email/settings", {}], ["POST", "/v1/email/overview", {}], ["POST", "/v1/email/list", { accountId: "mail-1", folderPath: "INBOX" }], ["POST", "/v1/email/thread", { accountId: "mail-1", refs: [{ folderPath: "INBOX", uid: 1 }] }], ["POST", "/v1/email/apply", { kind: "flags", accountId: "mail-1", flagged: true, refs: [{ folderPath: "INBOX", uid: 1 }] }], ["POST", "/v1/email/save-draft", { accountId: "mail-1", to: [], subject: "x", text: "y" }], ["POST", "/v1/email/list", { accountId: "mail-1", folderPath: "Drafts" }], ["POST", "/v1/email/thread", { accountId: "mail-1", refs: [{ folderPath: "Drafts", uid: 101 }] }], ["POST", "/v1/email/send", {}], ["POST", "/v1/email/templates", {}], ["POST", "/v1/email/suggest", {}], ["POST", "/v1/email/attachment", {}],
    ["POST", "/v1/admin/agents/install-marketplace", { listingId: "listing-1" }], ["POST", "/v1/voice/transcribe", {}]] as const) { const { status } = answerTo(method, path, body); if (status === 404) log(`MISSING ${method} ${path}`); }
  for (const what of ["question", "approval", "takeover", "unread"]) ask(what);
  event(runtime());
  setTimeout(() => process.exit(), 600);
}
