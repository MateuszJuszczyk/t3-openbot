// The mod's server part: keeps the sign-in, holds the one connection and answers the pages.
import fs from "node:fs";
import path from "node:path";
import { askAccount, type Asked, fetchWith } from "./account";
import { readPicture } from "./picture";
import type { Hub } from "./tunnel";
import type { Told } from "./share";
import { SESSION, storageOver } from "./storage";

interface Given { readonly dataDir: string; send(topic: string, value: unknown): void; status(status: unknown): void }
const PATIENCE_MS = 20_000, TOGETHER_MS = 25;

export default async ({ dataDir, send, status }: Given) => {
  const read = (name: string): Record<string, any> => { try { return JSON.parse(fs.readFileSync(path.join(dataDir, name), "utf8")); } catch { return {}; } };
  // Only for the checks, which bring a pretend OpenBot on this computer. A broken file is ignored, not fatal.
  const rawPretend = read("pretend.json");
  const pretend = (rawPretend && typeof rawPretend === "object" ? rawPretend : {}) as { api?: unknown; signal?: unknown };
  const here = (address: unknown) => {
    if (typeof address !== "string" || address === "") return null;
    try { const url = new URL(address); return ["127.0.0.1", "localhost"].includes(url.hostname) ? url : null; } catch { return null; }
  };
  const pretendApi = here(pretend.api), pretendSignal = here(pretend.signal);
  const origin = pretendApi?.origin ?? "https://api.openbot.run";
  if (pretendSignal) {
    const signal = String(pretend.signal), Real = globalThis.WebSocket;
    globalThis.WebSocket = class extends Real { constructor(url: string | URL, protocols?: string | string[]) { super(String(url).replace(/^wss:\/\/signal\.openbot\.test/, signal), protocols); } };
  }

  const file = path.join(dataDir, "store.json"), kept = new Map<string, string>(Object.entries(read("store.json")));
  const token = () => { try { return JSON.parse(kept.get(SESSION) ?? "null")?.token ?? null; } catch { return null; } };
  let signedInWith = token();
  // The sign-in is in it: only for the reader's own account, and never half written.
  const write = () => { const next = `${file}.next`; fs.writeFileSync(next, JSON.stringify(Object.fromEntries(kept)), { mode: 0o600 }); fs.renameSync(next, file); };
  const changed = (key: string, value: string | null, by: string) => { write(); send("store", { key, value, by }); if (token() !== signedInWith) { signedInWith = token(); void begin(); } };

  // What the author's client finds in a browser and Node doesn't have.
  const real = globalThis.fetch;
  const lacks = { localStorage: storageOver(kept, (key, value) => changed(key, value, "server")), window: globalThis, addEventListener: () => undefined, removeEventListener: () => undefined };
  for (const [name, value] of Object.entries(lacks)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  globalThis.fetch = fetchWith(real, (asked) => askAccount(origin, asked, real));

  const listeners = new Set<(told: readonly Told[]) => void>();
  let told: Told[] = [], timer: NodeJS.Timeout | null = null;
  const pass = () => { timer = null; const all = told; told = []; for (const listener of listeners) listener(all); send("told", all); };
  const { createShare, createOpenBotBridge, readSession, answerBotCall, tryAgainTogether } = await import("./client");
  const share = createShare({ session: readSession, ended: () => void bridge?.signOut(), tell: (one) => { told.push(one); timer ??= setTimeout(pass, TOGETHER_MS); } });

  /** Calls that may take longer than a page's call has. Each holds its time, so a forgotten one is swept. */
  const late = new Map<string, { work: Promise<unknown>; at: number }>();
  let lates = 0;
  const LATE_KEEP_MS = 5 * 60_000;
  const sweeping = setInterval(() => {
    const old = Date.now() - LATE_KEEP_MS;
    for (const [id, entry] of late) if (entry.at < old) late.delete(id);
  }, 60_000);
  sweeping.unref();
  type Outcome = { done: true; ok: true; value: unknown } | { done: true; ok: false; error: unknown } | { late: string };
  const patiently = async (work: Promise<unknown>, id = `late-${++lates}`): Promise<unknown> => {
    late.set(id, { work, at: Date.now() });
    // Both branches are taken here, so a failure after the page stopped waiting never goes unhandled.
    const done: Promise<Outcome> = work.then(
      (value): Outcome => ({ done: true, ok: true, value }),
      (error): Outcome => { late.delete(id); return { done: true, ok: false, error }; },
    );
    let wait: NodeJS.Timeout | undefined;
    const waiting = new Promise<Outcome>((resolve) => { wait = setTimeout(() => resolve({ late: id }), PATIENCE_MS); });
    try {
      const first = await Promise.race([done, waiting]);
      if ("late" in first) return first;
      late.delete(id);
      if (!first.ok) throw first.error;
      return first.value;
    } finally {
      clearTimeout(wait);
    }
  };
  /** Too long for one call: files, mostly. */
  const MOST_PIECES = 100, PIECES_KEEP_MS = 120_000;
  const pieces = new Map<string, { parts: string[]; timer?: NodeJS.Timeout }>();
  const answers: Record<string, (input: any) => Promise<unknown> | unknown> = {
    account: (asked: Asked) => askAccount(origin, asked, real),
    hosts: () => share.listHosts(),
    connect: ({ host }) => share.connect(host),
    request: ({ hostId, method, path: route, body, upload }) => share.request(hostId, method, route, body, upload),
    download: ({ hostId, attachmentId }) => share.download(hostId, attachmentId),
    transcribe: ({ hostId, wav }) => share.transcribe(hostId, new Uint8Array(Buffer.from(wav, "base64"))),
    picture: ({ url }) => readPicture(String(url), real),
    sync: ({ hostId, reader, message }) => share.sync(hostId, reader, message),
    since: ({ after }) => share.since(after),
  };
  const answer = (name: string, input: unknown) => { if (!Object.hasOwn(answers, name)) throw new Error(`There is no "${name}"`); return Promise.resolve().then(() => answers[name]!(input)); };
  (globalThis as any).__T3_OPENBOT_HUB__ = { reader: "server", call: answer, hear: (listener) => { listeners.add(listener); return () => void listeners.delete(listener); } } satisfies Hub;

  // The author's own client, without a screen: it reconnects, counts what is unread, and hands work to agents.
  let bridge: ReturnType<typeof createOpenBotBridge> | null = null, shown: number | null = null, starts = 0, stopTrying: (() => void) | null = null;
  async function begin() {
    const start = ++starts;
    late.clear();
    stopTrying?.();
    bridge?.dispose();
    bridge = null;
    await share.close();
    if (start !== starts) return;
    const next = (bridge = createOpenBotBridge());
    next.subscribe(() => {
      if (bridge !== next) return;
      const { totalUnread, status: at } = next.getSnapshot(), count = at === "ready" ? totalUnread : 0;
      if (count !== shown) { shown = count; status(count > 0 ? { count } : {}); }
    });
    stopTrying = tryAgainTogether(next, (listener) => { listeners.add(listener); return () => void listeners.delete(listener); });
    await next.start();
  }
  void begin().catch((error) => console.error(error));

  let place: unknown = null;
  return {
    store: () => Object.fromEntries(kept),
    keep({ key, value, by }: { key: unknown; value: unknown; by: unknown }) {
      if (typeof key !== "string" || !(value === null || typeof value === "string")) throw new Error("It takes a key and a text");
      if (value === null ? !kept.delete(key) : kept.get(key) === value) return;
      if (value !== null) kept.set(key, value);
      changed(key, value, String(by));
    },
    async ask({ name, input, pieces: id }: { name: string; input?: unknown; pieces?: string }) {
      const result = id === undefined ? await patiently(answer(name, input)) : await (() => {
        const held = pieces.get(id);
        pieces.delete(id);
        if (held?.timer) clearTimeout(held.timer);
        if (!held) throw new Error("A part of it is missing. Try again");
        return patiently(answer(name, JSON.parse(held.parts.join(""))));
      })();
      // The page reads `value`, or asks again after `late`; other callers use the raw answers.
      return result !== null && typeof result === "object" && "late" in result ? result : { value: result };
    },
    piece({ id, index, text }: { id: string; index: number; text: string }) {
      if (typeof id !== "string" || typeof text !== "string") throw new Error("It takes a piece: an id and its text");
      if (!Number.isInteger(index) || index < 0 || index >= MOST_PIECES) throw new Error("A piece's place is out of range");
      const held = pieces.get(id) ?? { parts: [] as string[] };
      if (held.timer) clearTimeout(held.timer);
      held.parts[index] = text;
      held.timer = setTimeout(() => pieces.delete(id), PIECES_KEEP_MS);
      held.timer.unref();
      pieces.set(id, held);
    },
    late: async ({ id }: { id: string }) => {
      const entry = late.get(id);
      if (!entry) throw new Error("OpenBot gave no answer. Try again");
      const result = await patiently(entry.work, id);
      return result !== null && typeof result === "object" && "late" in result ? result : { value: result };
    },
    /** Where the page is, for the tiles, and where a tile leads. */
    place: () => place,
    go(next: unknown) {
      // A closing page or panel says nothing; the last place stays, so the next one opens where you left off.
      if (next === null || (typeof next === "object" && (next as { search?: unknown }).search === null)) return;
      place = next;
      send("place", next);
    },
    leave: ({ reader }: { reader: string }) => share.leave(String(reader)),
    tool: ({ name, args }: { name: string; args: Record<string, unknown> }) => { if (!bridge) throw new Error("OpenBot is not connected."); return patiently(answerBotCall(bridge, { id: "", name, args })); },
  };
};
