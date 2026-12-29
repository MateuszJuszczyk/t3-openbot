import type { OpenBotAgentThreads, OpenBotThreadSummary } from "./types";

export interface AgentTaskLike {
  readonly id: string;
  readonly title: string;
  readonly state: string;
}

/** Open threads of a bot, newest first as the server lists them. */
export function mapAgentThreads(tasks: readonly AgentTaskLike[]): OpenBotThreadSummary[] {
  return tasks
    .filter((task) => task.state !== "closed")
    .map((task) => ({
      id: task.id,
      title: task.title,
      working: task.state === "running",
    }));
}

interface StoredAgentThreads {
  readonly status: OpenBotAgentThreads["status"];
  readonly tasks: readonly AgentTaskLike[];
  readonly error: string | null;
}

/** Threads the sidebar asked for, kept live by `agent-tasks-changed` events. */
export class AgentThreadBook {
  private readonly entries = new Map<string, StoredAgentThreads>();
  private readonly tokens = new Map<string, number>();
  private nextToken = 0;
  private version = 0;
  private cachedVersion = -1;
  private cachedSnapshot: Readonly<Record<string, OpenBotAgentThreads>> = {};

  /** Starts a load and returns its token; older tokens for the bot stop applying. */
  startLoading(agentId: string): number {
    const token = ++this.nextToken;
    const previous = this.entries.get(agentId);
    this.tokens.set(agentId, token);
    this.entries.set(agentId, {
      status: "loading",
      tasks: previous?.tasks ?? [],
      error: null,
    });
    this.version += 1;
    return token;
  }

  complete(agentId: string, token: number, tasks: readonly AgentTaskLike[]): boolean {
    if (this.tokens.get(agentId) !== token) return false;
    this.tokens.delete(agentId);
    this.entries.set(agentId, { status: "ready", tasks, error: null });
    this.version += 1;
    return true;
  }

  fail(agentId: string, token: number, error: string): boolean {
    if (this.tokens.get(agentId) !== token) return false;
    this.tokens.delete(agentId);
    this.entries.set(agentId, {
      status: "failed",
      tasks: [],
      error,
    });
    this.version += 1;
    return true;
  }

  /** Applies a server event only for bots whose threads were requested. */
  applyChanged(agentId: string, tasks: readonly AgentTaskLike[]): boolean {
    if (!this.entries.has(agentId)) return false;
    this.tokens.delete(agentId);
    this.entries.set(agentId, { status: "ready", tasks, error: null });
    this.version += 1;
    return true;
  }

  /** Makes in-flight loads stale while keeping the last known threads visible. */
  invalidate(): void {
    this.tokens.clear();
    for (const [agentId, entry] of this.entries) {
      if (entry.status !== "loading" || entry.tasks.length === 0) continue;
      this.entries.set(agentId, { status: "ready", tasks: entry.tasks, error: null });
      this.version += 1;
    }
  }

  clear(): void {
    if (this.entries.size === 0 && this.tokens.size === 0) return;
    this.entries.clear();
    this.tokens.clear();
    this.version += 1;
  }

  /** Keeps the last list visible while every entry waits for a background reload. */
  markReloading(): void {
    this.tokens.clear();
    let changed = false;
    for (const [agentId, entry] of this.entries) {
      if (entry.status === "reloading") continue;
      this.entries.set(agentId, { status: "reloading", tasks: entry.tasks, error: null });
      changed = true;
    }
    if (changed) this.version += 1;
  }

  /** Stable object until the book changes, so subscribers skip unrelated publishes. */
  snapshot(): Readonly<Record<string, OpenBotAgentThreads>> {
    if (this.cachedVersion === this.version) return this.cachedSnapshot;
    const snapshot: Record<string, OpenBotAgentThreads> = {};
    for (const [agentId, entry] of this.entries) {
      snapshot[agentId] = {
        status: entry.status,
        threads: mapAgentThreads(entry.tasks),
        error: entry.error,
      };
    }
    this.cachedSnapshot = snapshot;
    this.cachedVersion = this.version;
    return snapshot;
  }
}

export type ThreadsConnectionState = "connecting" | "online" | "offline";

/** Connection-scoped thread loading shared by the bridge; pure so its timing rules are testable. */
export class AgentThreadsController {
  private readonly book = new AgentThreadBook();
  private onlineState = false;
  private reloadOnOnline = false;

  get online(): boolean {
    return this.onlineState;
  }

  snapshot(): Readonly<Record<string, OpenBotAgentThreads>> {
    return this.book.snapshot();
  }

  async load(
    agentId: string,
    fetchTasks: () => Promise<readonly AgentTaskLike[]>,
    onChange: () => void,
  ): Promise<void> {
    if (!this.onlineState) return;
    const token = this.book.startLoading(agentId);
    onChange();
    try {
      const tasks = await fetchTasks();
      if (this.book.complete(agentId, token, tasks)) onChange();
    } catch (error) {
      const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
      const message = cause instanceof Error ? cause.message : "Could not load threads.";
      if (this.book.fail(agentId, token, message)) onChange();
    }
  }

  applyChanged(agentId: string, tasks: readonly AgentTaskLike[]): boolean {
    return this.book.applyChanged(agentId, tasks);
  }

  connection(state: ThreadsConnectionState, resync = false): void {
    if (state !== "online") {
      this.onlineState = false;
      this.reloadOnOnline = true;
      this.book.invalidate();
      return;
    }
    this.onlineState = true;
    if (resync || this.reloadOnOnline) {
      this.reloadOnOnline = false;
      this.book.markReloading();
    }
  }

  newWorkspace(): void {
    this.book.clear();
  }

  /** A new workspace wipes old-server threads, then is online unless it started offline. */
  openWorkspace(offline: boolean): void {
    this.newWorkspace();
    this.connection(offline ? "offline" : "online");
  }
}
