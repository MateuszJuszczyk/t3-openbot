import { expect, it } from "vite-plus/test";

import {
  AgentThreadBook,
  AgentThreadsController,
  mapAgentThreads,
  type AgentTaskLike,
} from "../src/agent-threads";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, resolve, reject };
}

const task = (overrides: Partial<{ id: string; title: string; state: string }> = {}) => ({
  id: "task-1",
  title: "Investigate the flaky test",
  state: "idle",
  ...overrides,
});

it("maps threads and hides closed ones", () => {
  expect(
    mapAgentThreads([
      task({ id: "running", title: "Working", state: "running" }),
      task({ id: "idle", title: "Waiting", state: "idle" }),
      task({ id: "closed", title: "Done", state: "closed" }),
    ]),
  ).toEqual([
    { id: "running", title: "Working", working: true },
    { id: "idle", title: "Waiting", working: false },
  ]);
});

it("shows loading and failed states with an error", () => {
  const book = new AgentThreadBook();
  const token = book.startLoading("bot-a");
  expect(book.snapshot()["bot-a"]).toEqual({ status: "loading", threads: [], error: null });

  expect(book.fail("bot-a", token, "Server unavailable")).toBe(true);
  expect(book.snapshot()["bot-a"]).toEqual({
    status: "failed",
    threads: [],
    error: "Server unavailable",
  });
});

it("updates a bot whose chat is not open from live events", () => {
  const book = new AgentThreadBook();
  const token = book.startLoading("bot-a");
  expect(
    book.complete("bot-a", token, [task({ id: "t1", title: "First", state: "running" })]),
  ).toBe(true);
  expect(book.snapshot()["bot-a"]?.threads).toEqual([{ id: "t1", title: "First", working: true }]);

  // New and renamed threads arrive while only the sidebar knows about this bot.
  expect(
    book.applyChanged("bot-a", [
      task({ id: "t1", title: "Renamed", state: "idle" }),
      task({ id: "t2", title: "New thread", state: "running" }),
    ]),
  ).toBe(true);
  expect(book.snapshot()["bot-a"]).toEqual({
    status: "ready",
    threads: [
      { id: "t1", title: "Renamed", working: false },
      { id: "t2", title: "New thread", working: true },
    ],
    error: null,
  });

  // A thread that finishes loses its working state; a closed thread disappears.
  book.applyChanged("bot-a", [
    task({ id: "t1", title: "Renamed", state: "closed" }),
    task({ id: "t2", title: "New thread", state: "idle" }),
  ]);
  expect(book.snapshot()["bot-a"]?.threads).toEqual([
    { id: "t2", title: "New thread", working: false },
  ]);
});

it("ignores live events for bots that were never expanded", () => {
  const book = new AgentThreadBook();
  expect(book.applyChanged("bot-b", [task()])).toBe(false);
  expect(book.snapshot()).toEqual({});
});

it("keeps newer live data when a load finishes late", () => {
  const book = new AgentThreadBook();
  const token = book.startLoading("bot-a");
  book.applyChanged("bot-a", [task({ id: "fresh", title: "Fresh", state: "running" })]);

  expect(
    book.complete("bot-a", token, [task({ id: "stale", title: "Stale", state: "idle" })]),
  ).toBe(false);
  expect(book.snapshot()["bot-a"]?.threads).toEqual([
    { id: "fresh", title: "Fresh", working: true },
  ]);
});

it("keeps newer live data when a load fails late", () => {
  const book = new AgentThreadBook();
  const token = book.startLoading("bot-a");
  book.applyChanged("bot-a", [task({ id: "fresh", title: "Fresh", state: "idle" })]);

  expect(book.fail("bot-a", token, "late failure")).toBe(false);
  expect(book.snapshot()["bot-a"]).toEqual({
    status: "ready",
    threads: [{ id: "fresh", title: "Fresh", working: false }],
    error: null,
  });
});

it("ignores a late success after clear", () => {
  const book = new AgentThreadBook();
  const token = book.startLoading("bot-a");
  book.clear();

  expect(book.complete("bot-a", token, [task()])).toBe(false);
  expect(book.snapshot()).toEqual({});
});

it("ignores a late failure after clear", () => {
  const book = new AgentThreadBook();
  const token = book.startLoading("bot-a");
  book.clear();

  expect(book.fail("bot-a", token, "offline")).toBe(false);
  expect(book.snapshot()).toEqual({});
});

it("does not let an old load affect a new load after clear", () => {
  const book = new AgentThreadBook();
  const oldToken = book.startLoading("bot-a");
  book.clear();
  const newToken = book.startLoading("bot-a");
  expect(newToken).not.toBe(oldToken);

  expect(book.fail("bot-a", oldToken, "old failure")).toBe(false);
  expect(book.complete("bot-a", oldToken, [task({ id: "old" })])).toBe(false);
  expect(book.snapshot()["bot-a"]?.status).toBe("loading");

  expect(book.complete("bot-a", newToken, [task({ id: "new", title: "New" })])).toBe(true);
  expect(book.snapshot()["bot-a"]?.threads).toEqual([{ id: "new", title: "New", working: false }]);
});

it("makes an older load stale when a newer one starts", () => {
  const book = new AgentThreadBook();
  const first = book.startLoading("bot-a");
  const second = book.startLoading("bot-a");

  expect(book.complete("bot-a", first, [task({ id: "first" })])).toBe(false);
  expect(book.complete("bot-a", second, [task({ id: "second", title: "Second" })])).toBe(true);
  expect(book.snapshot()["bot-a"]?.threads).toEqual([
    { id: "second", title: "Second", working: false },
  ]);
});

it("reuses the same snapshot object until the book changes", () => {
  const book = new AgentThreadBook();
  const token = book.startLoading("bot-a");
  const loading = book.snapshot();
  expect(book.snapshot()).toBe(loading);

  book.complete("bot-a", token, [task()]);
  const ready = book.snapshot();
  expect(ready).not.toBe(loading);
  expect(book.snapshot()).toBe(ready);

  book.applyChanged("bot-a", [task({ title: "Renamed" })]);
  expect(book.snapshot()).not.toBe(ready);
});

it("loads through the controller only while online", async () => {
  const controller = new AgentThreadsController();
  let fetched = 0;
  let changes = 0;
  await controller.load(
    "bot-a",
    async () => {
      fetched += 1;
      return [task({ id: "ignored" })];
    },
    () => (changes += 1),
  );
  expect(fetched).toBe(0);
  expect(changes).toBe(0);
  expect(controller.online).toBe(false);
  expect(controller.snapshot()).toEqual({});

  controller.connection("connecting");
  controller.connection("online");
  await controller.load(
    "bot-a",
    async () => {
      fetched += 1;
      return [task({ id: "loaded", title: "Loaded" })];
    },
    () => (changes += 1),
  );
  expect(fetched).toBe(1);
  expect(changes).toBe(2);
  expect(controller.snapshot()["bot-a"]).toEqual({
    status: "ready",
    threads: [{ id: "loaded", title: "Loaded", working: false }],
    error: null,
  });
});

it("keeps last known threads offline and reloads them in the background after reconnecting", async () => {
  const controller = new AgentThreadsController();
  controller.connection("online");
  await controller.load(
    "bot-a",
    async () => [task({ id: "before", title: "Before" })],
    () => {},
  );

  const pending = deferred<readonly AgentTaskLike[]>();
  const oldLoad = controller.load(
    "bot-a",
    () => pending.promise,
    () => {},
  );
  controller.connection("offline");
  expect(controller.online).toBe(false);
  expect(controller.snapshot()["bot-a"]?.threads).toEqual([
    { id: "before", title: "Before", working: false },
  ]);

  pending.resolve([task({ id: "stale", title: "Stale" })]);
  await oldLoad;
  expect(controller.snapshot()["bot-a"]?.threads).toEqual([
    { id: "before", title: "Before", working: false },
  ]);

  controller.connection("online");
  expect(controller.snapshot()["bot-a"]).toEqual({
    status: "reloading",
    threads: [{ id: "before", title: "Before", working: false }],
    error: null,
  });

  const reload = deferred<readonly AgentTaskLike[]>();
  const loading = controller.load(
    "bot-a",
    () => reload.promise,
    () => {},
  );
  expect(controller.snapshot()["bot-a"]).toEqual({
    status: "loading",
    threads: [{ id: "before", title: "Before", working: false }],
    error: null,
  });
  reload.resolve([task({ id: "after", title: "After" })]);
  await loading;
  expect(controller.snapshot()["bot-a"]).toEqual({
    status: "ready",
    threads: [{ id: "after", title: "After", working: false }],
    error: null,
  });
});

it("shows a failed background reload as an error instead of old threads", async () => {
  const controller = new AgentThreadsController();
  controller.connection("online");
  await controller.load(
    "bot-a",
    async () => [task({ id: "before", title: "Before" })],
    () => {},
  );
  controller.connection("online", true);
  expect(controller.snapshot()["bot-a"]?.threads[0]?.id).toBe("before");

  await controller.load(
    "bot-a",
    async () => {
      throw new Error("reload failed");
    },
    () => {},
  );
  expect(controller.snapshot()["bot-a"]).toEqual({
    status: "failed",
    threads: [],
    error: "reload failed",
  });
});

it("reloads in the background on resync without offline and ignores late failure", async () => {
  const controller = new AgentThreadsController();
  controller.connection("online");
  await controller.load(
    "bot-a",
    async () => [task({ id: "before", title: "Before" })],
    () => {},
  );
  const pending = deferred<readonly AgentTaskLike[]>();
  const oldLoad = controller.load(
    "bot-a",
    () => pending.promise,
    () => {},
  );

  controller.connection("online", true);
  expect(controller.snapshot()["bot-a"]).toEqual({
    status: "reloading",
    threads: [{ id: "before", title: "Before", working: false }],
    error: null,
  });
  pending.reject(new Error("late failure"));
  await oldLoad;
  expect(controller.snapshot()["bot-a"]?.threads[0]?.id).toBe("before");

  await controller.load(
    "bot-a",
    async () => [task({ id: "after", title: "After" })],
    () => {},
  );
  expect(controller.snapshot()["bot-a"]?.threads[0]?.id).toBe("after");
  controller.connection("online");
  expect(controller.snapshot()["bot-a"]?.status).toBe("ready");
});

it("wipes cached threads and ignores old loads after a server switch", async () => {
  const controller = new AgentThreadsController();
  controller.connection("online");
  await controller.load(
    "bot-a",
    async () => [task({ id: "old-server", title: "Old" })],
    () => {},
  );
  const pending = deferred<readonly AgentTaskLike[]>();
  const oldLoad = controller.load(
    "bot-a",
    () => pending.promise,
    () => {},
  );

  controller.openWorkspace(false);
  expect(controller.snapshot()).toEqual({});
  pending.resolve([task({ id: "late-old", title: "Late old" })]);
  await oldLoad;
  expect(controller.snapshot()).toEqual({});

  await controller.load(
    "bot-a",
    async () => [task({ id: "new-server", title: "New" })],
    () => {},
  );
  expect(controller.snapshot()["bot-a"]?.threads).toEqual([
    { id: "new-server", title: "New", working: false },
  ]);
});

it("opens a new workspace online on a kept peer without an online event", async () => {
  const controller = new AgentThreadsController();
  controller.connection("connecting");
  controller.openWorkspace(false);
  expect(controller.online).toBe(true);
  await controller.load(
    "bot-a",
    async () => [task({ id: "kept", title: "Kept" })],
    () => {},
  );
  expect(controller.snapshot()["bot-a"]?.threads[0]?.id).toBe("kept");
});

it("lets a real offline during new workspace loading win and reload after reconnect", async () => {
  const controller = new AgentThreadsController();
  controller.connection("connecting");
  controller.openWorkspace(false);
  const pending = deferred<readonly AgentTaskLike[]>();
  const oldLoad = controller.load(
    "bot-a",
    () => pending.promise,
    () => {},
  );
  controller.connection("offline");
  expect(controller.online).toBe(false);
  pending.resolve([task({ id: "ignored", title: "Ignored" })]);
  await oldLoad;
  expect(controller.snapshot()["bot-a"]?.status).not.toBe("ready");
  expect(controller.snapshot()["bot-a"]?.threads).toEqual([]);

  controller.connection("online");
  expect(controller.snapshot()["bot-a"]?.status).toBe("reloading");
  await controller.load(
    "bot-a",
    async () => [task({ id: "reconnected", title: "Reconnected" })],
    () => {},
  );
  expect(controller.snapshot()["bot-a"]?.threads[0]?.id).toBe("reconnected");
});

it("applies live updates through the controller book", async () => {
  const controller = new AgentThreadsController();
  controller.connection("online");
  await controller.load(
    "bot-a",
    async () => [task({ id: "first", title: "First" })],
    () => {},
  );
  expect(controller.applyChanged("bot-a", [task({ id: "first", title: "Renamed" })])).toBe(true);
  expect(controller.snapshot()["bot-a"]?.threads[0]?.title).toBe("Renamed");
});
