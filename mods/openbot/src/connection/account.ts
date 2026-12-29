// OpenBot's account service, for a page that may not reach the network itself. The author's connector forwards the same addresses.
export interface Asked { readonly method: string; readonly path: string; readonly headers: Readonly<Record<string, string>>; readonly body: string | null }
export interface Answered { readonly status: number; readonly headers: Readonly<Record<string, string>>; readonly body: string }

/** Where the author's client looks for his connector. Nothing listens there for the mod: requests to it are taken here. */
export const CONNECTOR = "http://127.0.0.1:28425";
const ACCOUNT = ["/v1/auth/", "/v1/mobile-auth/", "/v1/remote/", "/v1/me/", "/v1/team-invitations/", "/v2/remote/"];
const CATALOG = ["/v1/skills/", "/v1/marketplace/agents/", "/v1/plugins/"];
const SENT = ["content-type", "authorization", "idempotency-key", "accept", "x-openbot-bookmark", "x-openbot-d1-bookmark", "x-openbot-host-d1-bookmark", "x-openbot-browser"];
const GIVEN = ["content-type", "retry-after", "cache-control", "x-openbot-bookmark", "x-openbot-d1-bookmark", "x-openbot-host-d1-bookmark"];
const only = (headers: Iterable<[string, string]>, names: readonly string[]) => Object.fromEntries([...headers].filter(([name]) => names.includes(name.toLowerCase())));

export async function askAccount(origin: string, { method, path, headers, body }: Asked, real: typeof fetch): Promise<Answered> {
  const url = new URL(path, origin), starts = (one: string) => url.pathname.startsWith(one);
  if (url.origin !== origin || !(ACCOUNT.some(starts) || (method === "GET" && CATALOG.some(starts)))) throw new Error("Not one of OpenBot's account addresses");
  const answer = await real(url, { method, headers: only(Object.entries(headers), SENT), ...(body === null ? {} : { body }), redirect: "manual", signal: AbortSignal.timeout(20_000) });
  return { status: answer.status, headers: only(answer.headers as unknown as Iterable<[string, string]>, GIVEN), body: await answer.text() };
}

/** `fetch`, with what goes to the connector taken by `ask`. */
export const fetchWith = (real: typeof fetch, ask: (asked: Asked) => Promise<Answered>): typeof fetch => async (input, init) => {
  const address = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!address.startsWith(CONNECTOR)) return real(input, init);
  const request = new Request(input, init), { pathname, search } = new URL(request.url);
  if (pathname === "/healthz") return Response.json({ ok: true });
  const { status, headers, body } = await ask({ method: request.method, path: pathname + search, headers: Object.fromEntries(request.headers as unknown as Iterable<[string, string]>), body: ["GET", "HEAD"].includes(request.method) ? null : await request.text() });
  return new Response([204, 205, 304].includes(status) ? null : body, { status, headers });
};
