// OpenBot keeps lists and chats in step over one connection: who subscribes to a list says what it has and gets what it
// lacks. Here several pages share that connection, so each list takes one question at a time, and its answers go to those
// who already asked. An answer meant for one page does the others no harm: it only repeats what they have.
import type { SyncClientMessage, SyncServerMessage } from "@openbot/contracts/team-protocol/sync-v1";

/** A list that gives no answer must not stop the others who wait for it. */
const PATIENCE_MS = 10_000;

interface List {
  readonly readers: Set<string>;
  readonly waiting: { readonly reader: string; readonly messages: SyncClientMessage[] }[];
  /** An answer is on its way, in one or more parts. */
  busy: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}
const nameOf = (message: SyncClientMessage | SyncServerMessage) => ("log" in message ? message.log : "collection" in message ? message.collection : null);

export function createLists(send: (message: SyncClientMessage) => Promise<void>, tell: (message: SyncServerMessage, to: readonly string[]) => void) {
  const lists = new Map<string, List>(), asked = new Map<string, { reader: string; id: string }>(), parts = new Map<string, SyncClientMessage[]>();
  let ids = 0;
  const quietly = (message: SyncClientMessage) => void send(message).catch(() => undefined);
  const free = (name: string, list: List) => { list.busy = false; if (list.timer) clearTimeout(list.timer); list.timer = null; next(name, list); };
  const next = (name: string, list: List) => {
    if (list.busy) return;
    const turn = list.waiting.shift();
    if (!turn) return;
    list.busy = true;
    list.timer = setTimeout(() => free(name, list), PATIENCE_MS);
    list.readers.add(turn.reader);
    turn.messages.forEach(quietly);
  };
  const leave = (name: string, reader: string) => {
    const list = lists.get(name);
    if (!list) return;
    list.readers.delete(reader);
    for (let index = list.waiting.length - 1; index >= 0; index -= 1) if (list.waiting[index]!.reader === reader) list.waiting.splice(index, 1);
    if (list.readers.size > 0 || list.waiting.length > 0) return;
    if (list.timer) clearTimeout(list.timer);
    lists.delete(name);
    quietly({ type: "sync-unsubscribe", collection: name });
  };
  return {
    ask(reader: string, message: SyncClientMessage) {
      if (message.type === "sync-barrier" || message.type === "sync-log-older") {
        // Every page counts its questions from one.
        const id = `r${(++ids).toString(36)}`;
        asked.set(id, { reader, id: message.id });
        return send({ ...message, id });
      }
      const name = nameOf(message)!;
      if (message.type === "sync-unsubscribe") { leave(name, reader); return; }
      const key = `${reader} ${name}`, messages = [...(parts.get(key) ?? []), message];
      if ("more" in message && message.more) { parts.set(key, messages); return; }
      parts.delete(key);
      const list: List = lists.get(name) ?? { readers: new Set(), waiting: [], busy: false, timer: null };
      lists.set(name, list);
      const before = list.waiting.findIndex((turn) => turn.reader === reader);
      if (before >= 0) list.waiting.splice(before, 1);
      list.waiting.push({ reader, messages });
      next(name, list);
    },
    hear(message: SyncServerMessage) {
      if ("id" in message) {
        const question = asked.get(message.id);
        if (!question) return;
        if (message.type === "sync-barrier" || message.done) asked.delete(message.id);
        tell({ ...message, id: question.id }, [question.reader]);
        return;
      }
      const name = nameOf(message)!, list = lists.get(name);
      if (!list) return;
      tell(message, [...list.readers]);
      if (message.type === "sync-unavailable" || message.synced) free(name, list); else list.busy = true;
    },
    /** The connection broke. Every page asks again once it is back. */
    forget() { for (const { timer } of lists.values()) if (timer) clearTimeout(timer); lists.clear(); asked.clear(); parts.clear(); },
    leave(reader: string) { for (const name of [...lists.keys()]) leave(name, reader); },
  };
}
