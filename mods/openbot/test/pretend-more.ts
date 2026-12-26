// The second half of the pretend OpenBot: routines, memory, skills, files, browser, pins, search, workflows, dashboards, mail and marketplace.
import { PNG } from "./pretend-pictures";
import { encodeRoutineCalendarWire } from "@openbot/contracts/team-protocol/routine-calendar-v1";
import { JPEG } from "./pretend-pictures";

type Body = any;
type World = { chats: Record<string, any[]>; tasks: Record<string, any[]>; taskChats: Record<string, any[]>; task: (id: string, agentId: string, title: string, more?: object) => any; attachment: (id: string) => any; event: (payload: any) => void; answer: (id: string, text: string) => void; agents: () => any[]; addAgent: (more: object) => any; active: (id: string) => string | null };
const ok = (body: unknown) => ({ status: 200, body }), nothing = { status: 204, body: null };
const now = () => new Date().toISOString(), inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
let made = 0; const fresh = (kind: string) => `${kind}-new-${++made}`;

export const MORE_CAPABILITIES = "routines-once-v1,skills-admin-v1,storage-v1,storage-channel-v1,message-pins-v1,thread-message-search-v1,workflows-v1,workflows-pause-v1,routine-calendar-v1,agent-memories-v1,agent-thread-branches-v1,dashboard-v1,dashboard-pages-v1,email-v1,email-drafts-v1,email-files-v1,email-suggest-v1,email-bcc-v1,email-templates-v1,agent-install-v1,voice-transcription-v1";

const routine = (id: string, owner: object, name: string, instruction: string, schedule: object, active = true) => ({ id, ...owner, name, instruction, active, timezone: "Europe/Berlin", trigger: { id: `trigger-${id}`, routineId: id, schedule, nextRunAt: inHours(14), createdAt: now(), updatedAt: now() }, createdAt: now(), updatedAt: now() });
const routines: any[] = [
  routine("routine-water", { agentId: "agent-1" }, "Watering", "Look at the forecast and say which plants need water today.", { kind: "daily", time: "07:30" }),
  routine("routine-list", { agentId: "agent-1" }, "Shopping list", "Write what is missing for the garden.", { kind: "weekly", weekday: 5, time: "16:00" }, false),
  routine("routine-soup", { channelId: "channel-1" }, "Soup day", "Ask who eats soup.", { kind: "weekly", weekday: 1, time: "10:00" }),
];
const run = (one: any, id: string, status: string, error: string | null = null) => ({ id, routineId: one.id, ...(one.agentId ? { agentId: one.agentId, deliveryId: null } : { channelId: one.channelId, requestMessageId: null }), triggerId: null, kind: "scheduled", scheduledFor: inHours(-10), routineName: one.name, instruction: one.instruction, status, error, createdAt: inHours(-10), updatedAt: inHours(-10) });
const runs: Record<string, any[]> = { "routine-water": [run(routines[0], "run-1", "succeeded"), run(routines[0], "run-2", "failed", "The forecast didn't answer.")] };

const memory = (id: string, text: string, origin = "manual") => ({ id, text, origin, sourceTurnId: null, createdAt: now(), updatedAt: now() });
const memories: Record<string, any[]> = { "agent-1": [memory("memory-1", "The balcony faces south."), memory("memory-2", "Basil doesn't like cold water.", "automatic")], "channel-1": [memory("memory-3", "Soup is on Mondays.")] };

const skills: Record<string, any[]> = { "agent-1": [{ skillId: "skill-weather", slug: "weather", name: "Weather", description: "Reads the forecast for a place.", installedVersion: 1, availableVersion: 1, state: "installed", enabled: true, origin: "marketplace" }] };
const stored: any[] = ["file-plan", "file-list"].map((id, index) => ({ id, source: index ? "generated" : "attachment", agentId: "agent-1", conversation: null, messageId: "m3", createdAt: now(), status: "available", deletable: true }));
const pins: Record<string, any[]> = { "agent-1": [] };
const tabs = [{ id: "tab-1", title: "The garden book", url: "https://example.org/garden", loading: false, ownerThreadId: "thread-1", ownerAgentId: "agent-1" }];
const queued: Record<string, any[]> = { "agent-2": [{ id: "delivery-1", messageId: "queued-1", recipientAgentId: "agent-2", sender: { kind: "user" }, text: "And one for the neighbours", attachments: [], replyToMessageId: null, status: "queued", position: 1, turnId: null, error: null, createdAt: now() }] };

const workflows: any[] = [
  { id: "workflow-1", title: "Weekly newsletter", steps: 4, updatedAt: now(), lastRun: { status: "approval", at: now() } },
  { id: "workflow-2", title: "Sort the receipts", steps: 2, updatedAt: now(), lastRun: { status: "succeeded", at: inHours(-30) } },
];
const step = (id: string, status: string) => ({ id, workflowId: "workflow-1", runId: "workflow-run-1", nodeId: `node-${id}`, attempt: 1, agentId: null, status, output: null, branch: null, error: null, startedAt: now(), endedAt: null });
const runOf = (workflowId: string, status: string) => ({ run: { id: `${workflowId.replace("workflow", "workflow-run")}`, workflowId, number: 7, triggerNodeId: null, source: "manual", status, error: null, startedAt: now(), endedAt: null }, steps: status === "approval" ? [step("step-1", "approval")] : [] });

const board = { revision: 1, cards: [
  { id: "card-1", agentId: "agent-6", title: "Spent in May", body: { kind: "stat", value: "€ 214", caption: "of 300", progress: { value: 214, max: 300, shape: "ring" } }, cols: 1, rows: 1, request: "Update the spending", updatedAt: now() },
  { id: "card-2", agentId: "agent-1", title: "Harvest", body: { kind: "chart", source: "type: bar\ntitle: Harvest\nunit: kg\nWeek,Tomatoes,Herbs\n21,2,1\n22,3,1\n23,5,2" }, cols: 2, rows: 2, updatedAt: now() },
  { id: "card-3", agentId: "agent-4", title: "This week", body: { kind: "text", text: "Soup on **Monday**, bread on Tuesday." }, cols: 1, rows: 1, updatedAt: now() },
  { id: "card-4", agentId: "agent-5", title: "Trip", body: { kind: "numbers", items: [{ value: "3", label: "Trains" }, { value: "2", label: "Nights" }] }, cols: 2, rows: 1, updatedAt: now() },
] as any[] };
const pages: any = { revision: 1, mainPageId: "page-1", pages: [
  { id: "page-1", agentId: "agent-1", title: "Garden", sources: ["Weather"], publicUrl: "http://localhost/artifacts/garden", updatedAt: now(), markdown: "# Garden\n\n```stats\n12|Plants|two are new|good\n3|Need water|today|bad\n```\n\n```chart\ntype: line\ntitle: Rain\nDay,mm\nMon,2\nTue,0\nWed,5\n```\n\n## To do\n\n- Water the tomatoes [Done](action:done \"primary\") [Later](action:later)\n" },
  { id: "page-2", agentId: "agent-3", title: "Colour board", updatedAt: now(), html: "<!doctype html><title>Colours</title><h1 id=\"h\">Colours of the week</h1><p>Drawn by Lumi.</p><script>document.getElementById('h').textContent = 'The page runs';</script>" },
] };
const pageList = () => ({ revision: pages.revision, mainPageId: pages.mainPageId, pages: pages.pages.map(({ markdown: _, html, ...page }: any) => ({ ...page, ...(html ? { html: true } : {}) })) });

const person = (name: string, address: string) => ({ name, address }), me = person("Demo", "demo@example.com");
const server = (host: string, port: number) => ({ host, port, security: "tls" });
const folder = (path: string, name: string, role: string | null, unread = 0) => ({ accountId: "mail-1", path, name, parentPath: null, role, unread, total: 3, selectable: true, icon: null });
const mail = (uid: number, from: any, subject: string, text: string, more: object = {}) => ({ ref: { folderPath: "INBOX", uid }, from, to: [me], cc: [], subject, at: inHours(-uid), text, truncated: false, unread: uid === 1, starred: false, outgoing: false, attachments: [], ...more });
const mails: any[] = [
  mail(1, person("Seed shop", "shop@example.org"), "Your seeds are on their way", "Six bags are on their way.", { html: "<h2>Six bags are on their way</h2><p>They arrive on Friday.</p><p><a href=\"https://example.org/parcel\">Follow them</a></p><img src=\"cid:bags@example.org\" width=\"240\" height=\"150\" alt=\"bags\">" + "<p>Sow them in March, one finger deep, and keep them moist.</p>".repeat(8) + "<p>the last line</p><img src=\"https://example.org/seeds.png\" width=\"120\" height=\"80\" alt=\"seeds\">", inline: [{ contentId: "bags@example.org", part: "3", size: 1500 }], attachments: [{ name: "invoice.txt", size: 12, type: "text/plain", part: "2" }] }),
  mail(2, person("Anna Example", "anna@example.org"), "Soup on Monday?", "Hello, is there soup on Monday? Anna", { to: [me, person("Otto Example", "otto@example.org")] }),
  { ...mail(3, person("Garden club", "club@example.org"), "The hut key", "It hangs behind the door."), ref: { folderPath: "Garden club", uid: 3 } },
  mail(4, person("Library", "library@example.org"), "A book about mint", "It waits for you."),
];
/** The inbox has a second page. */
const OLDER = 4;
const drafts: any[] = [];
const summary = (one: any) => ({ id: `mail-${one.ref.folderPath}-${one.ref.uid}`, accountId: "mail-1", folderPath: one.ref.folderPath, subject: one.subject, from: one.from, preview: one.text.slice(0, 80), at: one.at, unread: one.unread, starred: one.starred, attachments: one.attachments.length > 0, noReply: false, tagIds: one.tagIds ?? [], count: 1, refs: [one.ref] });
const allMail = () => [...mails, ...drafts];

const LISTED = { creatorName: "Demo maker", version: 1, installs: 120, featured: true, verified: true, updatedAt: now() };
const marketAgents = [["listing-1", "Bee keeper", "Looks after hives"], ["listing-2", "Tutor", "Explains maths"]].map(([id, name, title]) => ({ ...LISTED, id, name, title, description: `${title} and answers questions about it.`, category: "productivity", avatarSeed: id, avatarHue: null, avatarUrl: null, skillCount: 1, routineCount: 1, activeRoutineCount: 1 }));
const marketSkills = [["skill-weather", "Weather"], ["skill-recipes", "Recipes"]].map(([id, name]) => ({ ...LISTED, id, slug: name!.toLowerCase(), name, description: `${name} for every agent.`, category: "productivity", iconUrl: null }));

/** What OpenBot's website answers. */
export function catalog(pathname: string, search: URLSearchParams): unknown {
  const wanted = (search.get("query") ?? "").toLowerCase(), category = search.get("category"), match = (one: any) => one.name.toLowerCase().includes(wanted) && (!category || one.category === category);
  if (pathname === "/v1/marketplace/agents/") return { agents: marketAgents.filter(match), nextCursor: null };
  if (pathname === "/v1/skills/") return { skills: marketSkills.filter(match), nextCursor: null };
  const agent = marketAgents.find((one) => pathname === `/v1/marketplace/agents/${one.id}`), skill = marketSkills.find((one) => pathname === `/v1/skills/${one.id}`);
  if (agent) return { ...agent, versionId: "version-1", skills: [{ skillId: "skill-weather", versionId: "version-1", slug: "weather", name: "Weather", version: 1 }], routines: [{ name: "Morning round", instruction: "Look after the hives.", active: true, schedule: { kind: "daily", time: "08:00" } }] };
  if (skill) return { ...skill, versionId: "version-1", bundleSha256: "0".repeat(64), files: ["SKILL.md"], instructions: "# How to use it\n\nAsk for a place.", examplePrompt: "What is the weather in Example?" };
}

/** The computer's answers. Undefined: the first half knows. */
export function more(method: string, path: string, body: Body, world: World): { status: number; body: unknown } | undefined {
  const { event } = world, [, agentId = "", rest = ""] = /^\/v1\/agents\/(agent-[\w-]+)\/([\w/-]+)$/.exec(path) ?? [], [what, id, last] = rest.split("/");
  if (path.startsWith("/v1/routines-once/")) {
    const owner = body.owner.kind === "agent" ? { agentId: body.owner.id } : { channelId: body.owner.id }, mine = routines.filter((one) => one.agentId === (owner as any).agentId && one.channelId === (owner as any).channelId), changed = () => event("agentId" in owner ? { type: "routines-changed", agentId: owner.agentId } : { type: "channels-changed", channelId: "channel-1", revision: 9 });
    if (path.endsWith("/list")) return ok({ routines: mine.filter((one) => one.trigger.schedule.kind === "once") });
    if (path.endsWith("/create")) { const added = routine(fresh("routine"), owner, body.name, body.instruction, body.schedule, body.active); routines.push(added); changed(); return ok({ routine: added }); }
    const one = mine.find((entry) => entry.id === body.id); if (!one) return { status: 404, body: { error: "No such routine" } };
    const { schedule, name = one.name, instruction = one.instruction, active = one.active } = body; Object.assign(one, { name, instruction, active, updatedAt: now() }); if (schedule) one.trigger.schedule = schedule; changed(); return ok({ routine: one });
  }
  if (what === "routines" || path.startsWith("/v1/channels/routines")) {
    const channel = !what, owner = channel ? { channelId: body.channelId } : { agentId }, action = channel ? path.split("/")[4] : method === "DELETE" ? "delete" : method === "PATCH" ? "update" : last ?? (method === "POST" ? "create" : undefined), routineId = channel ? body.routineId : id;
    const mine = routines.filter((one) => (channel ? one.channelId === owner.channelId : one.agentId === agentId)), one = mine.find((entry) => entry.id === routineId);
    const changed = () => event(channel ? { type: "channels-changed", channelId: "channel-1", revision: 9 } : { type: "routines-changed", agentId });
    if (!action) return ok(mine.filter((one) => one.trigger.schedule.kind !== "once"));
    if (action === "create") { const added = routine(fresh("routine"), owner, body.name, body.instruction, body.schedule, body.active); routines.push(added); changed(); return ok(added); }
    if (!one) return { status: 404, body: { error: "No such routine" } };
    if (action === "update") { const { schedule, name = one.name, instruction = one.instruction, active = one.active } = body; Object.assign(one, { name, instruction, active, updatedAt: now() }); if (schedule) one.trigger.schedule = schedule; changed(); return ok(one); }
    if (action === "delete") { routines.splice(routines.indexOf(one), 1); changed(); return nothing; }
    if (action === "test") { const added = { ...run(one, fresh("run"), "queued"), kind: "manual", scheduledFor: now() }; (runs[one.id] ??= []).unshift(added); return ok(added); }
    if (action === "runs") return ok(runs[one.id] ?? []);
  }
  if (path === "/v1/agent-memories/page") return ok({ memories: (memories[body.agentId] ?? []).map((one) => ({ ...one, agentId: body.agentId })), nextCursor: null });
  if (what === "memories" || path.startsWith("/v1/channels/memories")) {
    const owner = what ? agentId : body.channelId, all = (memories[owner] ??= []), action = what ? { GET: "", POST: "create", PATCH: "update", DELETE: "delete" }[method] : path.split("/")[4], memoryId = what ? id : body.memoryId, shown = (one: any) => ({ ...one, [what ? "agentId" : "channelId"]: owner });
    if (!action) return ok(all.map(shown));
    if (action === "create") { const added = memory(fresh("memory"), body.text); all.push(added); return ok(shown(added)); }
    const one = all.find((entry) => entry.id === memoryId); if (!one) return { status: 404, body: { error: "No such memory" } };
    if (action === "delete") { all.splice(all.indexOf(one), 1); return nothing; }
    Object.assign(one, { text: body.text, updatedAt: now() }); return ok(shown(one));
  }
  if (path === "/v1/admin/skills/list") return ok(skills[body.agentId] ?? []);
  if (path === "/v1/admin/skills/install") { const one = { ...skills["agent-1"]![0], skillId: body.skillId, slug: body.skillId, name: body.skillId === "skill-recipes" ? "Recipes" : "Weather" }; (skills[body.agentId] ??= []).push(one); return ok(one); }
  if (path === "/v1/admin/skills/set-enabled") { const one = skills[body.agentId]!.find((entry) => entry.skillId === body.skillId); one.enabled = body.enabled; return ok(one); }
  if (path.startsWith("/v1/storage/")) {
    const files = stored.map((one) => { const { width: _, height: __, ...file } = world.attachment(one.id); return { ...file, ...one }; });
    if (path === "/v1/storage/usage") return ok({ scope: body.scope, agentId: body.agentId ?? null, conversationId: null, scannedAt: now(), freeBytes: 1e11, breakdown: [], agents: [], conversations: [], files: files.filter((one) => one.agentId === body.agentId), truncated: false });
    if (path === "/v1/storage/channel-files") return ok({ channelId: body.channelId, scannedAt: now(), files, truncated: false });
    if (path === "/v1/storage/delete-file") { const at = stored.findIndex((one) => one.id === body.fileId); if (at >= 0) stored.splice(at, 1); return ok({}); }
  }
  if (path === "/v1/browser/tabs") return ok(tabs);
  if (path === "/v1/browser/preview") return ok({ dataUrl: `data:image/jpeg;base64,${JPEG}`, width: 480, height: 300 });
  if (path === "/v1/browser/close") { tabs.splice(tabs.findIndex((one) => one.id === body.tabId), 1); return nothing; }
  if (path === "/v1/browser/navigate" || path === "/v1/browser/reload") return nothing;
  if (path.startsWith("/v1/message-pins/")) {
    const mine = (pins[body.agentId] ??= []);
    if (path.endsWith("/set")) {
      const at = mine.findIndex((one) => one.messageId === body.messageId); if (at >= 0) mine.splice(at, 1);
      const one = (body.taskId ? world.taskChats[body.taskId] : world.chats[body.agentId])?.find((entry) => entry.id === body.messageId);
      if (body.pinned && one) mine.push({ messageId: one.id, taskId: body.taskId ?? null, threadTitle: null, pinnedAt: now(), pinnedBy: { kind: "person", sender: null }, author: one.author === "user" ? "user" : "agent", sender: null, senderAgentId: null, createdAt: one.createdAt, text: one.text.slice(0, 1000) });
      event({ type: "message-pins-changed", agentId: body.agentId });
    }
    return ok({ agentId: body.agentId, pins: mine });
  }
  if (path === "/v1/messages/search-threads") {
    const found = (list: any[], owner: string, taskId: string | null) => list.filter((one) => one.text.toLowerCase().includes(body.query.toLowerCase())).map((message) => ({ agentId: owner, message, taskId }));
    const results = [...Object.entries(world.chats).flatMap(([owner, list]) => found(list, owner, null)), ...Object.entries(world.tasks).flatMap(([owner, list]) => list.flatMap((one) => found(world.taskChats[one.id] ?? [], owner, one.id)))].filter((one) => !body.agentId || one.agentId === body.agentId);
    return ok({ results, total: results.length, nextCursor: null });
  }
  if (path === "/v1/agent-threads/branch") {
    const list = body.taskId ? world.taskChats[body.taskId]! : world.chats[body.agentId]!, one = world.task(fresh("task"), body.agentId, "A new branch");
    world.taskChats[one.id] = list.slice(0, list.findIndex((entry) => entry.id === body.messageId) + 1); (world.tasks[body.agentId] ??= []).unshift(one);
    return ok({ ...one, branch: { sourceTaskId: body.taskId ?? null, sourceTitle: null, sourceMessageId: body.messageId, throughMessageId: body.messageId } });
  }
  if (path === "/v1/agent-threads/branches") return ok({ agentId: body.agentId, branches: [] });
  if (what === "queue") {
    const mine = (queued[agentId] ??= []);
    if (method === "POST") { const [one] = mine.splice(mine.findIndex((entry) => entry.id === body.deliveryId), 1); event({ type: "queue-changed", snapshot: { agentId, deliveries: mine } }); if (id === "steer" && one) world.answer(agentId, one.text); return nothing; }
    return ok({ agentId, deliveries: mine });
  }
  if (what === "retry-turn") { world.answer(agentId, "again"); return nothing; }

  if (path === "/v1/workflows/list") return ok({ workflows });
  if (path.startsWith("/v1/workflows/")) {
    const one = workflows.find((entry) => entry.id === (body.workflowId ?? "workflow-1")), changed = () => event({ type: "workflows-changed", workflowId: one.id }), to = (status: string) => { one.lastRun = { status, at: now() }; changed(); };
    if (path.endsWith("/runs")) return ok({ runs: one.lastRun ? [runOf(one.id, one.lastRun.status)] : [], soloSteps: [], nextBefore: null });
    if (path.endsWith("/start-run")) { to("running"); return ok(runOf(one.id, "running")); }
    if (path.endsWith("/stop-run")) { const stopped = workflows.find((entry) => entry.id.endsWith(body.runId.at(-1))); stopped.lastRun = { status: "stopped", at: now() }; changed(); return ok({}); }
    if (path.endsWith("/decide")) { to(body.approved ? "succeeded" : "stopped"); return ok({}); }
    if (path.endsWith("/pause")) { if (body.paused) one.paused = true; else delete one.paused; changed(); return ok(one); }
  }
  if (path === "/v1/routine-calendar") {
    const active = routines.filter((one) => one.active);
    return ok(encodeRoutineCalendarWire({ routines: active.map((one) => ({ id: one.id, name: one.name, owner: one.agentId ? { kind: "agent", agentId: one.agentId } : { kind: "channel", channelId: one.channelId }, active: true, timezone: one.timezone, schedule: one.trigger.schedule })), runs: active.map((one, index) => ({ id: `next-${one.id}`, routineId: one.id, at: inHours(5 + index * 30), status: "scheduled" })) } as never));
  }

  if (path === "/v1/dashboard") return ok(board);
  if (path === "/v1/dashboard/actions") {
    const at = board.cards.findIndex((one) => one.id === body.cardId), one = board.cards[at];
    if (body.type === "remove") board.cards.splice(at, 1);
    if (body.type === "resize") Object.assign(one, { cols: body.cols, rows: body.rows });
    if (body.type === "move") { board.cards.splice(at, 1); const before = board.cards.findIndex((entry) => entry.id === body.beforeCardId); board.cards.splice(before < 0 ? board.cards.length : before, 0, one); }
    board.revision += 1; event({ type: "dashboard-changed", cards: board.cards.length }); return ok(board);
  }
  if (path === "/v1/dashboard/pages") return ok(pageList());
  if (path === "/v1/dashboard/pages/read") return ok({ page: pages.pages.find((one: any) => one.id === body.pageId) ?? null });
  if (path === "/v1/dashboard/pages/actions") {
    if (body.type === "remove") { pages.pages = pages.pages.filter((one: any) => one.id !== body.pageId); if (pages.mainPageId === body.pageId) delete pages.mainPageId; }
    if (body.type === "set-main") pages.mainPageId = body.pageId;
    pages.revision += 1; event({ type: "dashboard-pages-changed" }); return ok(pageList());
  }

  if (path === "/v1/email/settings") return ok({ enabled: true });
  if (path === "/v1/email/overview") return ok({ accounts: [{ id: "mail-1", address: me.address, name: me.name, hue: 210, username: me.address, imap: server("imap.example.com", 993), smtp: server("smtp.example.com", 465), providerId: null, savesSent: true, aliases: [], catchAll: false, state: "ok", errorCode: null }], defaultAccountId: "mail-1", folders: [folder("INBOX", "Inbox", "inbox", mails.filter((one) => one.unread && one.ref.folderPath === "INBOX").length), folder("Drafts", "Drafts", "drafts"), folder("Sent", "Sent", "sent"), folder("Archive", "Archive", "archive"), folder("Trash", "Trash", "trash"), folder("Garden club", "Garden club", null)], tags: [{ id: "tag-1", name: "Garden", hue: 120 }], rules: [] });
  if (path === "/v1/email/list") return ok({ next: body.folderPath === "INBOX" && !body.before && !body.query && !body.flag && !body.tagId ? OLDER : null, threads: allMail().filter((one) => (one.ref.uid === OLDER ? body.before === OLDER || body.query : !body.before) && one.ref.folderPath === body.folderPath && (!body.query || `${one.subject} ${one.text}`.toLowerCase().includes(body.query.toLowerCase())) && (!body.flag || one[body.flag]) && (!body.tagId || one.tagIds?.includes(body.tagId))).map(summary) });
  if (path === "/v1/email/thread") return ok({ messages: allMail().filter((one) => body.refs.some((ref: any) => ref.uid === one.ref.uid && ref.folderPath === one.ref.folderPath)).map(({ tagIds: _, ...one }) => one) });
  if (path === "/v1/email/apply") { event({ type: "email-changed" }); return ok({ ok: true, id: null, refs: applyMail(body) }); }
  if (path === "/v1/email/send") { drafts.splice(0); event({ type: "email-changed" }); return ok({ ok: true }); }
  if (path === "/v1/email/save-draft") { const ref = { folderPath: "Drafts", uid: 100 + ++made }; drafts.splice(0, drafts.length, mail(1, me, body.subject, body.text, { ref, to: body.to.map((address: string) => person(address, address)), cc: (body.cc ?? []).map((address: string) => person(address, address)), bcc: (body.bcc ?? []).map((address: string) => person(address, address)), unread: false, outgoing: true, draft: true })); event({ type: "email-changed" }); return ok({ ok: true, ref }); }
  if (path === "/v1/email/delete-draft") { drafts.splice(0); event({ type: "email-changed" }); return ok({ ok: true }); }
  if (path === "/v1/email/templates") return ok({ templates: [], signatures: [{ id: "signature-1", name: "Short", text: "Greetings from the balcony", updatedAt: 1 }], defaults: [{ accountId: "mail-1", signatureId: "signature-1" }] });
  if (path === "/v1/email/suggest") return ok({ replies: [{ label: "Yes", text: "Yes, there is soup on Monday." }, { label: "No", text: "Not this week." }] });
  if (path === "/v1/email/attachment" && body.part === "3") return ok({ name: "bags.png", mimeType: "image/png", base64: PNG });
  if (path === "/v1/email/attachment") return ok({ name: "invoice.txt", mimeType: "text/plain", base64: Buffer.from("Six bags. 12").toString("base64") });

  if (path === "/v1/voice/transcribe") return ok({ text: "Water the tomatoes" });
  if (path === "/v1/admin/agents/install-marketplace") { const one = world.addAgent({ name: "Bee keeper", title: "Looks after hives", marketplaceSource: { listingId: body.listingId, versionId: "version-1", version: 1, skillIds: [], routineIds: [] } }); return ok({ agentId: one.id, name: one.name }); }
}
function applyMail(body: any): any[] {
  const wanted = mails.filter((one) => body.refs?.some((ref: any) => ref.uid === one.ref.uid && ref.folderPath === one.ref.folderPath));
  for (const one of wanted) {
    if (body.seen !== undefined) one.unread = !body.seen;
    if (body.flagged !== undefined) one.starred = body.flagged;
    if (body.kind === "tags") one.tagIds = [...(one.tagIds ?? []).filter((id: string) => !body.remove.includes(id)), ...body.add];
    const to = { archive: "Archive", trash: "Trash", move: body.to }[body.kind as string]; if (to) one.ref = { ...one.ref, folderPath: to };
  }
  return wanted.map((one) => one.ref);
}
