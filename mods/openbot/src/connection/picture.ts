// A picture from the web, for a page that may not load it: in a mail once the reader asks for it, and in the marketplace.
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
const MOST = 10_000_000, own = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.168.0.0", 16], ["224.0.0.0", 3]] as const) own.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 127], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) own.addSubnet(net, bits, "ipv6");

export async function readPicture(address: string, real: typeof fetch): Promise<string> {
  let url = new URL(address);
  for (let hops = 0; hops < 4; hops += 1) {
    // Whoever writes a mail must not reach the reader's own network with it.
    const name = url.hostname.replace(/^\[|\]$/g, ""), addresses = isIP(name) ? [{ address: name, family: isIP(name) }] : await lookup(name, { all: true });
    if (url.protocol !== "https:" || (url.port !== "" && url.port !== "443") || addresses.some((one) => own.check(one.address, one.family === 6 ? "ipv6" : "ipv4") || /^::ffff:/i.test(one.address))) throw new Error("Not a picture from the web");
    const answer = await real(url, { redirect: "manual", credentials: "omit", signal: AbortSignal.timeout(15_000) }), next = answer.headers.get("location");
    if (answer.status >= 300 && answer.status < 400 && next) { url = new URL(next, url); continue; }
    const type = answer.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
    if (!answer.ok || !answer.body || !/^image\/(png|jpeg|gif|webp|avif)$/.test(type)) throw new Error("Not a picture");
    const pieces: Uint8Array[] = []; let size = 0;
    for await (const piece of answer.body as unknown as AsyncIterable<Uint8Array>) { size += piece.length; if (size > MOST) throw new Error("The picture is too large"); pieces.push(piece); }
    return `data:${type};base64,${Buffer.concat(pieces).toString("base64")}`;
  }
  throw new Error("The picture leads nowhere");
}
