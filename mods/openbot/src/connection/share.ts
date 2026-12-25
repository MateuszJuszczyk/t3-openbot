// One real connection per OpenBot computer, shared by the tiles, every open page and the mod's own part. It lives in
// the mod's server part, so it stays when no page is open, and no page needs to reach the network.
import { createHostConnection, type HostConnection } from "@openbot-ext/host-connection?real";
import { hostProblem } from "@openbot-ext/host-connection-error";
import type { ExtensionSession } from "@openbot-ext/extension-storage";
import type { SyncClientMessage, SyncServerMessage } from "@openbot/contracts/team-protocol/sync-v1";
import type { RemoteTeamHost } from "@openbot/team-client/remote-directory";
import { createLists } from "./lists";
import type { RemoteTeamConnectionUpdate, RemoteTeamEvent } from "@openbot/team-client/remote-peer";

export type Told =
  | { readonly n: number; readonly hostId: string; readonly event: RemoteTeamEvent }
  | { readonly n: number; readonly hostId: string; readonly state: RemoteTeamConnectionUpdate }
  | { readonly n: number; readonly hostId: string; readonly sync: SyncServerMessage; readonly to: readonly string[] };
export type Connected =
  | { readonly granted: readonly string[]; readonly n: number; readonly before: readonly RemoteTeamEvent[] }
  | { readonly problem: string | null; readonly message: string };

const KEPT_EVENTS = 3000;

/** What a page that joins later has missed: the last complete state, and what changed in it since. */
class Missed {
  #snapshot: RemoteTeamEvent | null = null;
  #since = new Map<string, RemoteTeamEvent>();
  hear(event: RemoteTeamEvent) {
    const any = event as unknown as { type: string; agentId?: string; requestId?: string | number; kind?: string; approval?: { requestId: string | number }; request?: { requestId: string | number } };
    if (any.type === "runtime-snapshot") { this.#snapshot = event; this.#since.clear(); return; }
    const asked = any.approval?.requestId ?? any.request?.requestId ?? any.requestId;
    const key = any.type === "turn-started" || any.type === "turn-completed" ? `turn:${any.agentId}` : asked !== undefined ? `asked:${String(asked)}` : null;
    if (key === null) return;
    // The newest word on each turn and each question is enough.
    this.#since.delete(key);
    this.#since.set(key, event);
  }
  get events(): RemoteTeamEvent[] { return [...(this.#snapshot ? [this.#snapshot] : []), ...this.#since.values()]; }
}

interface Shared {
  readonly connection: Promise<HostConnection>;
  readonly missed: Missed;
  readonly lists: ReturnType<typeof createLists>;
  online: boolean;
  opening: Promise<readonly string[]> | null;
  granted: readonly string[];
}

export function createShare(options: {
  readonly session: () => Promise<ExtensionSession | null>;
  readonly tell: (told: Told) => void;
  /** OpenBot no longer takes this sign-in. */
  readonly ended: () => void;
}) {
  const shared = new Map<string, Shared>(), kept: Told[] = [];
  let n = 0, directory: Promise<HostConnection> | null = null;
  const tell = (hostId: string, value: { event: RemoteTeamEvent } | { state: RemoteTeamConnectionUpdate } | { sync: SyncServerMessage; to: readonly string[] }) => {
    const told = { n: ++n, hostId, ...value } as Told;
    kept.push(told);
    if (kept.length > KEPT_EVENTS) kept.splice(0, kept.length - KEPT_EVENTS);
    options.tell(told);
  };
  const open = async (events: Parameters<typeof createHostConnection>[1]) => {
    const session = await options.session();
    if (!session) throw new Error("Not signed in to OpenBot.");
    return createHostConnection(session, events);
  };
  const forHost = (hostId: string): Shared => {
    const known = shared.get(hostId);
    if (known) return known;
    const missed = new Missed();
    const made: Shared = {
      missed, online: false,
      lists: createLists(async (message) => (await made.connection).sendSync(message), (sync, to) => tell(hostId, { sync, to })), opening: null, granted: [],
      connection: open({
        event: (event) => { missed.hear(event); tell(hostId, { event }); },
        sync: (message: SyncServerMessage) => made.lists.hear(message),
        state: (state) => { made.online = state.state === "online"; if (!made.online) made.lists.forget(); tell(hostId, { state }); },
        sessionEnded: options.ended,
      }),
    };
    made.connection.catch(() => shared.delete(hostId));
    shared.set(hostId, made);
    return made;
  };
  const online = async (hostId: string) => {
    const known = shared.get(hostId);
    if (!known) throw new Error("OpenBot is not connected.");
    return known.connection;
  };
  return {
    async listHosts(): Promise<RemoteTeamHost[]> {
      directory ??= open({ event: () => undefined, state: () => undefined, sessionEnded: options.ended });
      directory.catch(() => { directory = null; });
      return (await directory).listHosts();
    },
    async connect(host: RemoteTeamHost): Promise<Connected> {
      const target = forHost(host.hostId);
      try {
        if (!target.online || target.granted.length === 0) {
          // Several pages ask at once after a break. One attempt serves them all.
          target.opening ??= target.connection
            .then((connection) => connection.connect(host))
            .then((granted) => (target.granted = granted))
            .finally(() => { target.opening = null; });
          await target.opening;
        }
        return { granted: target.granted, n, before: target.missed.events };
      } catch (error) {
        return { problem: hostProblem(error), message: error instanceof Error ? error.message : String(error) };
      }
    },
    async request(hostId: string, method: string, path: string, body: unknown, upload: unknown): Promise<unknown> {
      const answer = await (await online(hostId)).request(method, path, (value) => value, body as never, upload as never);
      // One page has read a chat: the others count again. It names no agent, so nobody loads a chat for it.
      if (method === "POST" && /\/conversation\/(un)?read$/.test(path)) tell(hostId, { event: { type: "conversation-invalidated", agentId: "none" } as RemoteTeamEvent });
      return answer;
    },
    async sync(hostId: string, reader: string, message: SyncClientMessage) { await online(hostId); await shared.get(hostId)?.lists.ask(reader, message); },
    /** A page has closed. */
    leave(reader: string) { for (const { lists } of shared.values()) lists.leave(reader); },
    download: async (hostId: string, attachmentId: string) => (await online(hostId)).download(attachmentId),
    transcribe: async (hostId: string, wav: Uint8Array) => (await online(hostId)).transcribe(wav),
    /** Everything after `after`, or null if that is too long ago. */
    since: (after: number): readonly Told[] | null => (kept.length === 0 || kept[0]!.n <= after + 1 ? kept.filter((told) => told.n > after) : null),
    get last() { return n; },
    async close() {
      const all = [...shared.values()].map((entry) => entry.connection);
      if (directory) all.push(directory);
      for (const { lists } of shared.values()) lists.forget();
      shared.clear(); directory = null; kept.length = 0;
      await Promise.all(all.map((connection) => connection.then((it) => it.dispose(), () => undefined)));
    },
  };
}
export type Share = ReturnType<typeof createShare>;
