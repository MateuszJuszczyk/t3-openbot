// Inside the frame of OpenBot's server settings: the author's settings page finds here what it takes from the window around it.
const say = (message) => parent.postMessage(message, "*");
const waiting = new Map(), listeners = new Set();
let asks = 0, agents = [];
const ask = (name, ...input) => new Promise((resolve, reject) => { waiting.set(++asks, { resolve, reject }); say({ type: "ask", id: asks, name, input }); });
const background = (color) => document.documentElement.style.setProperty("--t3-background", color);

const start = new Promise((resolve) => addEventListener("message", ({ source, data }) => {
  if (source !== parent) return;
  if (data.type === "start") resolve(data);
  if (data.type === "answer") { const call = waiting.get(data.id); waiting.delete(data.id); if ("error" in data) call?.reject(new Error(data.error)); else call?.resolve(data.value); }
  if (data.type === "event") { agents = data.agents; for (const listener of listeners) listener(data.event); }
  if (data.type === "scheme") { background(data.background); globalThis.__t3OpenBotScheme?.(data.scheme); }
}));
say({ type: "ready" });
const told = await start;
agents = told.agents;
background(told.background);

const kept = new Map(Object.entries(told.stored));
const storage = new Proxy({ getItem: (key) => kept.get(key) ?? null, setItem(key, value) { kept.set(key, String(value)); say({ type: "keep", key, value: String(value) }); }, removeItem(key) { kept.delete(key); say({ type: "keep", key, value: null }); }, key: (index) => [...kept.keys()][index] ?? null, get length() { return kept.size; } }, { ownKeys: () => [...kept.keys()], getOwnPropertyDescriptor: (_storage, key) => (kept.has(key) ? { enumerable: true, configurable: true, value: kept.get(key) } : undefined) });
for (const name of ["localStorage", "sessionStorage"]) Object.defineProperty(window, name, { value: storage, configurable: true });
const CONNECTOR = "http://127.0.0.1:28425", real = window.fetch.bind(window);
const API_BASE = told.apiBaseUrl ?? CONNECTOR;
window.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.startsWith(API_BASE)) return real(input, init);
  const request = new Request(input, init), { pathname, search } = new URL(request.url);
  if (pathname.startsWith("/voice/")) return Response.json({ error: "Voice isn't in the t3-forge mod yet." }, { status: 501 });
  const { status, headers, body } = await ask("account", { method: request.method, path: pathname + search, headers: Object.fromEntries(request.headers), body: ["GET", "HEAD"].includes(request.method) ? null : await request.text() });
  return new Response([204, 205, 304].includes(status) ? null : body, { status, headers });
};
window.open = (url) => { if (url) say({ type: "link", url: String(url) }); return null; };
globalThis.__T3_OPENBOT_API_URL__ = API_BASE;
globalThis.__t3OpenBotSettings = {
  page: told.page ?? "server",
  apiBaseUrl: told.apiBaseUrl ?? CONNECTOR,
  colorScheme: told.scheme,
  connection: { host: told.host, session: told.session, granted: told.granted, agents: () => agents, request: (...input) => ask("request", ...input), download: (id) => ask("download", id), onHostEvent: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } },
  // The voice host of the mod's bridge; the local voice service itself is not part of the mod.
  voiceHost: () => ({ getGeminiLiveStatus: (...input) => ask("geminiStatus", ...input), setGeminiLiveKey: (...input) => ask("geminiKey", ...input) }),
  onOpenAgent: (id) => say({ type: "agent", id }), onOpenLink: (url) => say({ type: "link", url }), onServerChanged: () => say({ type: "changed" }), onFailed: (message) => say({ type: "failed", message }),
};
import("./openbot-settings.mjs").catch((error) => say({ type: "failed", message: String(error?.message ?? error) }));
