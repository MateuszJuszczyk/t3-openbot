import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import {
  HostConnectionError,
  hostProblem,
} from "../../.openbot-src/apps/browser-extension/src/host-connection-error";
import { createReconnectLoop } from "../../.openbot-src/apps/browser-extension/src/reconnect-loop";
import { AgentThreadsController } from "../src/agent-threads";
import { HostReconnects } from "../src/host-reconnects";

type Update = Parameters<HostReconnects["update"]>[0];
type Step = () => void | Promise<void>;

const FIRST_RETRY_MS = 500;
const LONG_MS = 60 * 60_000;

/** The bridge's order of calls around the real reconnect loop, without its build-only imports. */
function bridge() {
  const threads = new AgentThreadsController();
  const connects: string[] = [];
  const connectTimes: number[] = [];
  const failures: unknown[] = [];
  const connectSteps: Step[] = [];
  const loadSteps: Step[] = [];
  let attempt = 0;
  let hostId = "";
  let status = "connecting";
  let offline = false;
  let workspace = false;

  const connect = async (host: string) => {
    connects.push(host);
    connectTimes.push(Date.now());
    await connectSteps.shift()?.();
  };
  const load = async () => {
    await loadSteps.shift()?.();
  };
  const showWorkspace = async () => {
    workspace = true;
    threads.openWorkspace(offline);
    status = "ready";
    reconnects.recover();
    await load();
  };
  const reconnects = new HostReconnects({
    createLoop: createReconnectLoop,
    hostProblem,
    ready: () => status === "ready",
    connect: async (host) => {
      if (host !== hostId) return null;
      await connect(host);
      return async () => {
        offline = false;
        if (!workspace) return showWorkspace();
        if (!threads.online) threads.connection("online");
        await load();
      };
    },
    fail: (_host, error) => failures.push(error),
  });

  const open = async (host: string, choice: "chosen" | "fallback" = "chosen") => {
    const current = ++attempt;
    reconnects.restart();
    threads.newWorkspace();
    threads.connection("connecting");
    workspace = false;
    hostId = host;
    status = "connecting";
    offline = false;
    try {
      reconnects.connecting();
      await connect(host);
      if (current !== attempt) return "stale";
      offline = reconnects.loss !== null;
      await showWorkspace();
      return "open";
    } catch {
      if (current !== attempt) return "stale";
      status = "failed";
      if (choice === "chosen") reconnects.waitForServer(host);
      return "off";
    }
  };

  return {
    connects,
    connectTimes,
    reconnects,
    failures,
    /** What the next connects and loads do before they resolve. */
    onConnect: (...steps: Step[]) => connectSteps.push(...steps),
    onLoad: (...steps: Step[]) => loadSteps.push(...steps),
    state: () => ({ status, offline, online: threads.online }),
    update(state: Update["state"], extra: Partial<Update> = {}) {
      const update: Update = { hostId, state, message: null, ...extra };
      if (update.hostId !== hostId) return;
      threads.connection(update.state, update.resync === true);
      offline = update.state === "offline";
      reconnects.update(update);
    },
    signOut() {
      attempt += 1;
      reconnects.stop();
    },
    open,
    /** Opens the first server that answers, or waits for the first one after `disconnect`. */
    async openFirst(hosts: [string, ...string[]], disconnect: () => Promise<void>) {
      const [initial, ...others] = hosts;
      if ((await open(initial)) !== "off") return;
      for (const host of others) if ((await open(host, "fallback")) !== "off") return;
      hostId = initial;
      status = "failed";
      offline = true;
      const current = attempt;
      await disconnect();
      if (current !== attempt) return;
      reconnects.waitForServer(initial);
    },
  };
}

const UP = { status: "ready", offline: false, online: true };
const DOWN = { status: "ready", offline: true, online: false };
const serverOff = () => {
  throw new HostConnectionError("server_off", "Computer is offline.");
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("opens a kept online peer that sends no update", async () => {
  const app = bridge();
  await app.open("a");
  expect(app.state()).toEqual(UP);
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.connects).toEqual(["a"]);
});

it("keeps an offline that arrives while the first connect settles and reconnects once", async () => {
  const app = bridge();
  app.onConnect(() => {
    app.update("connecting");
    app.update("online");
    app.update("offline");
  });
  await app.open("a");
  expect(app.state()).toEqual(DOWN);
  expect(app.connects).toEqual(["a"]);

  await vi.advanceTimersByTimeAsync(0);
  expect(app.state()).toEqual(UP);
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.connects).toEqual(["a", "a"]);
});

it("reconnects once when the server is lost during the first load", async () => {
  const app = bridge();
  app.onLoad(() => app.update("offline"));
  await app.open("a");
  expect(app.state()).toEqual(DOWN);
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.state()).toEqual(UP);
  expect(app.connects).toEqual(["a", "a"]);
});

it("ends online when a real online follows the offline during connect", async () => {
  const app = bridge();
  app.onConnect(() => {
    app.update("offline");
    app.update("online");
  });
  await app.open("a");
  expect(app.state()).toEqual(UP);
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.connects).toEqual(["a"]);
});

it("tries again when an offline arrives while a reconnect settles", async () => {
  const app = bridge();
  await app.open("a");
  app.onConnect(() => {
    app.update("connecting");
    app.update("offline");
  });
  app.update("offline");
  await vi.advanceTimersByTimeAsync(0);
  expect(app.connects).toEqual(["a", "a"]);
  expect(app.state()).toEqual(DOWN);

  await vi.advanceTimersByTimeAsync(FIRST_RETRY_MS - 1);
  expect(app.connects).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.connects).toHaveLength(3);
  expect(app.state()).toEqual(UP);
});

it("waits longer after each reconnect that is lost while settling", async () => {
  const app = bridge();
  await app.open("a");
  const lost = () => app.update("offline");
  app.onConnect(lost, lost);
  app.update("offline");
  await vi.advanceTimersByTimeAsync(FIRST_RETRY_MS);
  expect(app.connects).toHaveLength(3);
  await vi.advanceTimersByTimeAsync(FIRST_RETRY_MS);
  expect(app.connects).toHaveLength(3);
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.connects).toHaveLength(4);
  expect(app.state()).toEqual(UP);
});

it("ends online after a reconnect to a kept peer that sends no update", async () => {
  const app = bridge();
  await app.open("a");
  app.update("offline");
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.state()).toEqual(UP);
  expect(app.connects).toEqual(["a", "a"]);
});

it("tries again when the server is lost while a reconnect reloads", async () => {
  const app = bridge();
  await app.open("a");
  app.onLoad(() => app.update("offline"));
  app.update("offline");
  await vi.advanceTimersByTimeAsync(0);
  expect(app.state()).toEqual(DOWN);
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.state()).toEqual(UP);
  expect(app.connects).toHaveLength(3);
});

it.each([0, 1, 2, 3, 4, 5, 6, 7, 8])(
  "reconnects after an offline %i microtasks into the end of a reconnect",
  async (hops) => {
    const app = bridge();
    await app.open("a");
    app.onLoad(() => {
      let late = Promise.resolve();
      for (let hop = 0; hop < hops; hop += 1) late = late.then(() => undefined);
      void late.then(() => app.update("offline"));
    });
    app.update("offline");
    await vi.advanceTimersByTimeAsync(LONG_MS);
    expect(app.state()).toEqual(UP);
    expect(app.connects).toHaveLength(3);
  },
);

it("shows no workspace on a peer lost while waiting for a server that was off", async () => {
  const app = bridge();
  app.onConnect(serverOff, () => app.update("offline"));
  await app.open("a");
  expect(app.state().status).toBe("failed");
  await vi.advanceTimersToNextTimerAsync();
  expect(app.connects).toHaveLength(2);
  expect(app.state()).toEqual({ status: "failed", offline: true, online: false });

  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.connects).toHaveLength(3);
  expect(app.state()).toEqual(UP);
});

it("tries again when the server is lost while a late first workspace loads", async () => {
  const app = bridge();
  app.onConnect(serverOff);
  app.onLoad(() => app.update("offline"));
  await app.open("a");
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.connects).toHaveLength(3);
  expect(app.state()).toEqual(UP);
});

it("stays offline without retrying when the loss carries an error code", async () => {
  const app = bridge();
  await app.open("a");
  app.onConnect(() => app.update("offline", { code: "protocol_error" }));
  app.update("offline");
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.connects).toHaveLength(2);
  expect(app.failures).toEqual([]);
  expect(app.state()).toEqual(DOWN);
});

it("ignores another server and drops a reconnect when the user opens one", async () => {
  const app = bridge();
  await app.open("a");
  app.update("offline");
  await app.open("b");
  app.update("offline", { hostId: "a" });
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.connects).toEqual(["a", "b"]);
  expect(app.state()).toEqual(UP);
});

it("reconnects the new server while a reconnect to the old one still hangs", async () => {
  const app = bridge();
  await app.open("a");
  let finishOld = () => {};
  app.onConnect(() => new Promise<void>((resolve) => (finishOld = resolve)));
  app.update("offline");
  await vi.advanceTimersByTimeAsync(0);
  expect(app.connects).toEqual(["a", "a"]);

  app.onConnect(() => app.update("offline"));
  await app.open("b");
  await vi.advanceTimersByTimeAsync(0);
  expect(app.connects).toEqual(["a", "a", "b", "b"]);
  finishOld();
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.connects).toEqual(["a", "a", "b", "b"]);
  expect(app.state()).toEqual(UP);
});

const RETRY_DELAYS_MS = [500, 1_200, 2_700, 4_800];
const reject = () => {
  throw new Error("The connection closed.");
};

/** Loses the open server and returns the waits between the attempts that follow. */
async function waitsAfterLoss(app: ReturnType<typeof bridge>) {
  app.update("offline");
  await vi.advanceTimersByTimeAsync(LONG_MS);
  const times = app.connectTimes.slice(1);
  return times.slice(1).map((time, index) => time - (times[index] ?? 0));
}

/** The peer's real order: it reports online once authenticated, before `connect()` settles. */
function dropWhileSettling(app: ReturnType<typeof bridge>, extra: Partial<Update> = {}) {
  app.update("connecting");
  app.update("online");
  app.update("offline", extra);
}

it.each(["fulfils", "rejects"])(
  "backs off when each connect goes online, is lost and then %s",
  async (end) => {
    const app = bridge();
    await app.open("a");
    const drop = () => {
      dropWhileSettling(app);
      if (end === "rejects") reject();
    };
    app.onConnect(drop, drop, drop, drop);
    expect(await waitsAfterLoss(app)).toEqual(RETRY_DELAYS_MS);
    expect(app.state()).toEqual(UP);
  },
);

it.each(["fulfils", "rejects"])("backs off when each reload is lost and then %s", async (end) => {
  const app = bridge();
  await app.open("a");
  const online = () => {
    app.update("connecting");
    app.update("online");
  };
  const drop = () => {
    app.update("offline");
    if (end === "rejects") reject();
  };
  app.onConnect(online, online, online, online);
  app.onLoad(drop, drop, drop, drop);
  expect(await waitsAfterLoss(app)).toEqual(RETRY_DELAYS_MS);
  expect(app.state()).toEqual(UP);
});

it("starts the delays over once a reconnect has settled", async () => {
  const app = bridge();
  await app.open("a");
  const drop = () => dropWhileSettling(app);
  app.onConnect(drop, drop, () => {}, drop);
  await waitsAfterLoss(app);
  expect(app.connects).toHaveLength(4);

  app.update("offline");
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.connects).toHaveLength(6);
  expect((app.connectTimes[5] ?? 0) - (app.connectTimes[4] ?? 0)).toBe(FIRST_RETRY_MS);
});

const unavailable = () => {
  throw new HostConnectionError("unavailable", "Could not connect.");
};

it.each([
  ["connect fulfils", "connect", () => {}],
  ["connect rejects", "connect", reject],
  ["connect reports the server unavailable", "connect", unavailable],
  ["resume fulfils", "resume", () => {}],
  ["resume rejects", "resume", reject],
])("never retries a loss with a code when %s", async (_name, step, end) => {
  const app = bridge();
  await app.open("a");
  const drop = () => {
    dropWhileSettling(app, { code: "protocol_error" });
    end();
  };
  if (step === "connect") app.onConnect(drop);
  else app.onLoad(drop);
  expect(await waitsAfterLoss(app)).toEqual([]);
  expect(app.failures).toEqual([]);
  expect(app.state()).toEqual(DOWN);
});

it("keeps a coded loss when the same failure is reported again without a code", async () => {
  const app = bridge();
  await app.open("a");
  app.onConnect(() => {
    dropWhileSettling(app, { code: "protocol_error" });
    app.update("offline");
    reject();
  });
  expect(await waitsAfterLoss(app)).toEqual([]);
});

it("cancels a pending retry when a loss with a code follows", async () => {
  const app = bridge();
  await app.open("a");
  app.onConnect(() => dropWhileSettling(app));
  app.update("offline");
  await vi.advanceTimersByTimeAsync(0);
  app.update("offline", { code: "protocol_error" });
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.connects).toHaveLength(2);
});

it.each(["update_required", "identity_changed"] as const)(
  "still reports %s after a loss with a code",
  async (problem) => {
    const app = bridge();
    await app.open("a");
    const error = new HostConnectionError(problem, "Cannot use this server.");
    app.onConnect(() => {
      dropWhileSettling(app, { code: "protocol_error" });
      throw error;
    });
    expect(await waitsAfterLoss(app)).toEqual([]);
    expect(app.failures).toEqual([error]);
  },
);

it("still waits for a server that is off after a loss with a code", async () => {
  const app = bridge();
  await app.open("a");
  app.onConnect(() => {
    dropWhileSettling(app, { code: "protocol_error" });
    serverOff();
  });
  const waits = await waitsAfterLoss(app);
  expect(waits).toHaveLength(1);
  expect(waits[0]).toBeGreaterThanOrEqual(15_000);
});

it("cancels a pending retry when the peer comes back by itself", async () => {
  const app = bridge();
  await app.open("a");
  app.onConnect(() => dropWhileSettling(app));
  app.update("offline");
  await vi.advanceTimersByTimeAsync(FIRST_RETRY_MS / 2);
  expect(vi.getTimerCount()).toBe(1);
  app.update("online");
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.connects).toHaveLength(2);
  expect(app.state()).toEqual(UP);
});

it.each(["stop", "restart"] as const)("%s cancels a reconnect that is due", async (method) => {
  const app = bridge();
  await app.open("a");
  app.update("offline");
  app.reconnects[method]();
  expect(vi.getTimerCount()).toBe(0);
  expect(app.reconnects.loss).toBeNull();
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.connects).toEqual(["a"]);
});

it.each(["fulfils", "rejects"])(
  "does nothing after sign-out while a reconnect %s, and reconnects after a new open",
  async (end) => {
    const app = bridge();
    await app.open("a");
    let finish = () => {};
    let loads = 0;
    app.onLoad(() => void (loads += 1));
    app.onConnect(async () => {
      await new Promise<void>((resolve) => (finish = resolve));
      if (end === "rejects") reject();
    });
    app.update("offline");
    await vi.advanceTimersByTimeAsync(0);
    expect(app.connects).toHaveLength(2);

    app.signOut();
    app.update("offline");
    finish();
    await vi.advanceTimersByTimeAsync(LONG_MS);
    expect(app.connects).toHaveLength(2);
    expect(loads).toBe(0);

    await app.open("a");
    app.update("offline");
    await vi.advanceTimersByTimeAsync(LONG_MS);
    expect(app.connects).toHaveLength(4);
    expect(app.state()).toEqual(UP);
  },
);

/** Every server is off, and the disconnect before the wait hangs until `finish`. */
async function waitingForFirstServer() {
  const app = bridge();
  app.onConnect(serverOff, serverOff);
  let finish = () => {};
  const disconnecting = new Promise<void>((resolve) => (finish = resolve));
  const done = app.openFirst(["a", "b"], () => disconnecting);
  await vi.advanceTimersByTimeAsync(0);
  expect(app.connects).toEqual(["a", "b"]);
  return {
    app,
    finish: async () => {
      finish();
      await done;
    },
  };
}

it("drops the wait for the first server once the user opened another", async () => {
  const { app, finish } = await waitingForFirstServer();
  await app.open("b");
  await finish();
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.connects).toEqual(["a", "b", "b"]);
  expect(app.state()).toEqual(UP);
});

it("drops the wait for the first server after sign-out", async () => {
  const { app, finish } = await waitingForFirstServer();
  app.signOut();
  await finish();
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.connects).toEqual(["a", "b"]);
});

it("drops the wait for the first server after sign-out and a new sign-in", async () => {
  const { app, finish } = await waitingForFirstServer();
  app.signOut();
  await app.open("b");
  await finish();
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.connects).toEqual(["a", "b", "b"]);
  expect(app.state()).toEqual(UP);
});

it("never connects to a server that is not the selected one", async () => {
  const app = bridge();
  await app.open("b");
  app.reconnects.waitForServer("a");
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.connects).toEqual(["b"]);
  expect(app.state()).toEqual(UP);
});

it("still waits for and reconnects to the first server when all are off", async () => {
  const { app, finish } = await waitingForFirstServer();
  await finish();
  await vi.advanceTimersByTimeAsync(14_999);
  expect(app.connects).toEqual(["a", "b"]);
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.connects).toEqual(["a", "b", "a"]);
  expect(app.state()).toEqual(UP);
});

it("still waits for and reconnects to a chosen server that is off", async () => {
  const app = bridge();
  app.onConnect(serverOff, serverOff);
  await app.open("a");
  await vi.advanceTimersByTimeAsync(LONG_MS);
  expect(app.connects).toEqual(["a", "a", "a"]);
  expect(app.state()).toEqual(UP);
});
