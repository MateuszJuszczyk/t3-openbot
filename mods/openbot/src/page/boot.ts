/// <reference path="./t3.d.ts" />
// What the author's screens expect around them and a mod's frame lacks. It runs before any of them is loaded.
import { askLong } from "./call";
import { CONNECTOR, fetchWith } from "../connection/account";
import { SERVER, SESSION, storageOver } from "../connection/storage";
import type { Told } from "../connection/share";

export const me = crypto.randomUUID();
const tokenIn = (text: string | null | undefined) => { try { return JSON.parse(text ?? "null")?.token ?? null; } catch { return null; } };

export async function boot() {
  const kept = new Map<string, string>(Object.entries(await t3.call("store")));
  const storage = storageOver(kept, (key, value) => void t3.call("keep", { key, value, by: me }));
  // Only for as long as the page is open, like a browser's own.
  const passing = storageOver(new Map(), () => undefined);
  for (const [name, value] of [["localStorage", storage], ["sessionStorage", passing]] as const) Object.defineProperty(window, name, { value, configurable: true });
  // Refused in a frame like this one. T3 Code's texts look there for a language.
  const cookies = new Map<string, string>();
  Object.defineProperty(document, "cookie", { configurable: true, get: () => [...cookies].map(([name, value]) => `${name}=${value}`).join("; "), set: (text: string) => { const [, name, value] = /^\s*([^=;]+)=([^;]*)/.exec(text) ?? []; if (name !== undefined && value !== undefined) cookies.set(name, value); } });
  window.fetch = fetchWith(window.fetch.bind(window), (asked) => askLong("account", asked));

  const listeners = new Set<(told: readonly Told[]) => void>();
  t3.on("told", (told: readonly Told[]) => { for (const listener of listeners) listener(told); });
  Object.assign(globalThis, { __T3_OPENBOT_HUB__: { reader: me, call: askLong, hear: (listener: (told: readonly Told[]) => void) => { listeners.add(listener); return () => void listeners.delete(listener); } } });

  addEventListener("pagehide", () => navigator.sendBeacon(`${new URL("@call/leave", document.baseURI).href}?at=${Date.now()}`, JSON.stringify({ reader: me })));

  // A frame may show its own pictures, but not fetch them. What this page made, it still has.
  const made = new Map<string, Blob>(), create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL), outside = window.fetch;
  URL.createObjectURL = (it) => { const url = create(it); if (it instanceof Blob) made.set(url, it); return url; };
  URL.revokeObjectURL = (url) => { made.delete(url); revoke(url); };
  window.fetch = async (input, init) => {
    const address = String(input instanceof Request ? input.url : input), own = made.get(address);
    if (own) return new Response(own);
    if (address.startsWith(`${CONNECTOR}/voice/`)) return Response.json({ error: "Voice isn't in the t3-forge mod yet." }, { status: 501 });
    return outside(input, init);
  };

  t3.on("store", (told: { key: string; value: string | null; by: string } | undefined) => {
    if (!told || told.by === me) return;
    const { key, value } = told, before = kept.get(key) ?? null;
    if (before === value) return;
    if (value === null) kept.delete(key); else kept.set(key, value);
    // Signed in or out in another place: this one begins again.
    if (key === SESSION) { if (tokenIn(before) !== tokenIn(value)) location.reload(); return; }
    if (key === SERVER && value !== null) dispatchEvent(new CustomEvent("openbot-server", { detail: JSON.parse(value) }));
    dispatchEvent(new StorageEvent("storage", { key, oldValue: before, newValue: value }));
  });

  // A frame opens no windows and goes nowhere. T3 Code opens links for it; a mailto: link shows a short notice instead.
  let hideNotice: ReturnType<typeof setTimeout> | undefined;
  const notice = (text: string) => {
    const show = () => {
      let box = document.getElementById("t3-openbot-notice");
      if (!box) {
        box = document.createElement("div");
        box.id = "t3-openbot-notice";
        box.setAttribute("role", "status");
        box.style.cssText = "position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:2147483647;max-width:min(90vw,480px);padding:10px 14px;border-radius:8px;background:rgba(20,20,20,.92);color:#fff;font:13px/1.4 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.3);word-break:break-word;";
        document.body.append(box);
      }
      box.textContent = text;
      box.style.display = "block";
      clearTimeout(hideNotice);
      hideNotice = setTimeout(() => { if (box) box.style.display = "none"; }, 6000);
    };
    if (document.body) show(); else addEventListener("DOMContentLoaded", show, { once: true });
  };
  const mailto = (url: string) => {
    let address = url.replace(/^mailto:/i, "").split("?")[0] ?? "";
    try { address = decodeURIComponent(address); } catch { /* keep it as written */ }
    notice(`This link opens your mail program, which a mod can't do. The address is ${address || "(none)"}.`);
  };
  window.open = (url) => {
    const target = String(url ?? "");
    if (/^https?:/i.test(target)) void t3.openLink(target);
    else if (/^mailto:/i.test(target)) mailto(target);
    return null;
  };
  addEventListener("click", (event) => {
    const link = event.composedPath().find((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement && node.href !== "");
    if (!link || link.hasAttribute("download")) return;
    if (/^mailto:/i.test(link.href)) { event.preventDefault(); mailto(link.href); return; }
    if (!/^https?:$/.test(link.protocol) || link.origin === location.origin) return;
    event.preventDefault();
    void t3.openLink(link.href);
  }, true);
}
