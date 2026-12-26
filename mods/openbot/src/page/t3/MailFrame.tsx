/// <reference path="../t3.d.ts" />
/**
 * The frame around a mail. The author reads its document from outside, which a mod's page may not: every frame in it is
 * shut off. So a few lines inside the frame do the reading, and only those lines may run there.
 */
import { type ComponentProps, useMemo, useRef } from "react";
import { askLong } from "../call";

type Listener = (event: any) => void;
const INSIDE = `
const say = (message) => parent.postMessage({ mail: "KEY", ...message }, "*");
const measure = () => say({ height: Math.ceil(document.documentElement.getBoundingClientRect().height) });
const at = (index) => document.querySelector('[data-mail-picture="' + index + '"]');
addEventListener("message", ({ source, data }) => { if (source !== parent) return; const image = at(data.index); if (image) { image.addEventListener("load", measure); image.src = data.src; } });
for (const type of ["click", "auxclick"]) addEventListener(type, (event) => { const link = event.target.closest?.("a[href], area[href]"); if (!link) return; event.preventDefault(); if (type === "click" || event.button === 1) say({ href: link.getAttribute("href") }); }, true);
new ResizeObserver(measure).observe(document.documentElement);
measure();`;

/** The mail with those lines in it, and its pictures named instead of loaded. */
function prepare(html: string) {
  const mail = new DOMParser().parseFromString(html, "text/html"), key = crypto.randomUUID(), nonce = crypto.randomUUID();
  const pictures = [...mail.querySelectorAll("img")].map((image, index) => {
    const src = image.getAttribute("src") ?? "", remote = /^https:/i.test(src) ? src : null;
    image.setAttribute("data-mail-picture", String(index));
    if (remote) image.removeAttribute("src");
    return { attributes: Object.fromEntries([...image.attributes].map(({ name, value }) => [name, value])), remote };
  });
  const rule = mail.createElement("meta"), script = mail.createElement("script");
  // OpenBot's own rule lets nothing run. It stays, and only the lines above get past it.
  const own = [...mail.querySelectorAll("meta[http-equiv]")].filter((meta) => /^content-security-policy$/i.test(meta.getAttribute("http-equiv") ?? ""));
  const kept = own.map((meta) => meta.getAttribute("content") ?? "").find((text) => /default-src 'none'/.test(text) && !/script-src/.test(text));
  own.forEach((meta) => meta.remove());
  rule.httpEquiv = "Content-Security-Policy";
  rule.content = `${kept?.replace(/;\s*$/, "") ?? "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'"}; script-src 'nonce-${nonce}'`;
  script.setAttribute("nonce", nonce);
  script.textContent = INSIDE.replace("KEY", key);
  mail.head.prepend(rule);
  mail.body.append(script);
  return { html: `<!doctype html>${mail.documentElement.outerHTML}`, key, pictures };
}

export function MailFrame({ srcDoc = "", onLoad, ref, sandbox: _sandbox, ...props }: ComponentProps<"iframe">) {
  const mail = useMemo(() => prepare(srcDoc), [srcDoc]), stop = useRef<(() => void) | null>(null);
  const attach = (frame: HTMLIFrameElement | null) => {
    stop.current?.();
    stop.current = null;
    if (typeof ref === "function") ref(frame); else if (ref) ref.current = frame;
    if (!frame) return;
    let height = 120, isLoaded = false;
    const listeners = new Map<string, Set<Listener>>();
    const tell = (type: string, event: unknown) => { for (const listener of listeners.get(type) ?? []) listener(event); };
    const show = (index: number, src: string) => frame.contentWindow?.postMessage({ index, src }, "*");
    // What the author asks of the frame's document, answered from what the lines inside said.
    const page = {
      documentElement: { getBoundingClientRect: () => ({ height }) },
      addEventListener: (type: string, listener: Listener) => { listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)); },
      querySelectorAll: (selector: string) => {
        const name = /^img\[([\w-]+)\]$/.exec(selector)?.[1];
        return mail.pictures.flatMap(({ attributes }, index) => (name && name in attributes ? [{ getAttribute: (one: string) => attributes[one] ?? null, setAttribute: (one: string, value: string) => { if (one === "src") show(index, value); } }] : []));
      },
    };
    Object.defineProperty(frame, "contentDocument", { value: page, configurable: true });
    const hear = ({ source, data }: MessageEvent) => {
      if (source !== frame.contentWindow || data?.mail !== mail.key) return;
      if (typeof data.height === "number") { height = Math.min(20_000, data.height); if (isLoaded) tell("load", {}); }
      if (typeof data.href === "string") tell("click", { preventDefault: () => undefined, target: { closest: () => ({ getAttribute: () => data.href }) } });
    };
    addEventListener("message", hear);
    const loaded = () => {
      isLoaded = true;
      onLoad?.({} as never);
      // Only there after the reader pressed "Show pictures". The server part fetches them, a frame may not.
      mail.pictures.forEach(({ remote }, index) => { if (remote) void askLong("picture", { url: remote }).then((src) => show(index, src), () => undefined); });
    };
    frame.addEventListener("load", loaded);
    stop.current = () => { removeEventListener("message", hear); frame.removeEventListener("load", loaded); };
  };
  return <iframe key={mail.key} {...props} ref={attach} sandbox="allow-scripts" srcDoc={mail.html} />;
}
