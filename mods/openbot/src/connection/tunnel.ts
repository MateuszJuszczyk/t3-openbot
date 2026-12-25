// Takes the place of OpenBot's own `host-connection` in a page: the same functions, answered by the mod's server part.
import type { HostConnection, HostConnectionEvents } from "@openbot-ext/host-connection?real";
import { HostConnectionError } from "@openbot-ext/host-connection-error";
import type { ExtensionSession } from "@openbot-ext/extension-storage";
import { bytesToBase64 } from "@openbot/team-client/base64";
import type { Connected, Told } from "./share";

/** The way to the server part. In a page it is the mod's `t3.call`, in the server part itself a plain function. */
export interface Hub {
  /** Which page, or the server part itself. */
  readonly reader: string;
  call(name: string, input?: unknown): Promise<any>;
  hear(listener: (told: readonly Told[]) => void): () => void;
}
const hub = () => (globalThis as unknown as { __T3_OPENBOT_HUB__: Hub }).__T3_OPENBOT_HUB__;

/** Pages know a refused sign-in from the server part, which ends it for all of them. */
export const isRefusedSession = () => false;

export async function createHostConnection(_session: ExtensionSession, events: HostConnectionEvents): Promise<HostConnection> {
  let hostId: string | null = null, seen: number | null = null, working = Promise.resolve();
  const take = (told: Told) => {
    if (seen === null || told.n <= seen) return;
    seen = told.n;
    if (told.hostId !== hostId) return;
    if ("sync" in told) { if (told.to.includes(hub().reader)) events.sync?.(told.sync); return; }
    if ("event" in told) events.event(told.event); else events.state(told.state);
  };
  // In order, and none lost: what a page didn't hear, it asks for.
  const stop = hub().hear((told) => {
    working = working.then(async () => {
      const first = told[0];
      if (seen === null || !first) return;
      if (first.n > seen + 1) {
        const missed = (await hub().call("since", { after: seen })) as readonly Told[] | null;
        if (missed) missed.forEach(take);
        else if (hostId) { seen = first.n - 1; events.state({ hostId, state: "online", resync: true } as never); }
      }
      told.forEach(take);
    }).catch(() => undefined);
  });
  const ask = (name: string, input: Record<string, unknown>) => {
    if (hostId === null) throw new Error("OpenBot is not connected.");
    return hub().call(name, { hostId, ...input });
  };
  return {
    listHosts: () => hub().call("hosts"),
    async connect(host) {
      hostId = host.hostId;
      const answer = (await hub().call("connect", { host })) as Connected;
      if (!("granted" in answer)) throw answer.problem === null ? new Error(answer.message) : new HostConnectionError(answer.problem as never, answer.message);
      seen = Math.max(seen ?? 0, answer.n);
      // The workspace is made after this returns, and only then can it take them.
      setTimeout(() => { for (const event of answer.before) if (hostId === host.hostId) events.event(event); }, 0);
      events.state({ hostId: host.hostId, state: "online" } as never);
      return [...answer.granted];
    },
    async disconnect() { hostId = null; },
    request: async (method, path, decode, body, upload) => decode(await ask("request", { method, path, body, upload })),
    sendSync: async (message) => { await ask("sync", { reader: hub().reader, message }); },
    download: (attachmentId) => ask("download", { attachmentId }),
    transcribe: (wav) => ask("transcribe", { wav: bytesToBase64(wav) }),
    async dispose() { stop(); hostId = null; },
    async abandon() { stop(); hostId = null; },
  };
}
