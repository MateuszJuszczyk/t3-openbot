import type { hostProblem } from "@openbot-ext/host-connection-error";
import type { createReconnectLoop } from "@openbot-ext/reconnect-loop";
import type { RemoteTeamConnectionUpdate } from "@openbot/team-client/remote-peer";

type ReconnectLoop = ReturnType<typeof createReconnectLoop>;

interface HostReconnectsOptions {
  /** OpenBot's own code, passed in so this file runs without the embed's build aliases. */
  readonly createLoop: typeof createReconnectLoop;
  readonly hostProblem: typeof hostProblem;
  /** Whether a server is open, so losing it calls for a reconnect. */
  readonly ready: () => boolean;
  /** Connects and returns how to bring the workspace back, or null without a server. */
  readonly connect: (hostId: string) => Promise<(() => Promise<void>) | null>;
  readonly fail: (hostId: string, error: unknown) => void;
}

/**
 * Reconnects to the open server. `connect()` can resolve for a peer that is lost a moment later,
 * and the loop ignores calls while it runs, so the last real update decides what happens next.
 */
export class HostReconnects {
  private readonly options: HostReconnectsOptions;
  /** Null until a server is opened, and again once stopped. */
  private loop: ReconnectLoop | null = null;
  /** The current loop's running attempt; one from a replaced loop no longer matches. */
  private running: object | null = null;
  private lastLoss: RemoteTeamConnectionUpdate | null = null;
  private recovery: ReturnType<typeof setTimeout> | undefined;

  constructor(options: HostReconnectsOptions) {
    this.options = options;
  }

  /** The update that lost the current connection, or null while nothing says it is gone. */
  get loss(): RemoteTeamConnectionUpdate | null {
    return this.lastLoss;
  }

  /** Call right before `connect()`: a kept peer sends no update, so older ones must not count. */
  connecting(): void {
    this.lastLoss = null;
  }

  update(update: RemoteTeamConnectionUpdate): void {
    if (update.state !== "offline") this.lastLoss = null;
    // One failure can be reported twice; the report without a code must not allow a retry.
    else if (update.code || !this.lastLoss?.code) this.lastLoss = update;
    // `online` comes before `connect()` is done, so a running attempt has not succeeded yet.
    if (!this.running && (update.state === "online" || update.code)) this.loop?.reset();
    this.recover();
  }

  /** Reconnects a lost server; also call it once a server is open, as it may be lost by then. */
  recover(): void {
    clearTimeout(this.recovery);
    if (!this.lastLoss) return;
    // A later task: a loop that is just finishing would ignore the call.
    this.recovery = setTimeout(() => {
      const loss = this.lastLoss;
      if (loss && !loss.code && this.options.ready()) void this.loop?.reconnect(loss.hostId);
    }, 0);
  }

  /** Starts over for a newly opened server; the old loop may still run and ignore new calls. */
  restart(): void {
    this.stop();
    this.loop = this.createLoop();
  }

  /** Nothing reconnects after this until `restart()`. */
  stop(): void {
    this.loop?.stop();
    this.loop = null;
    this.running = null;
    this.lastLoss = null;
    clearTimeout(this.recovery);
  }

  waitForServer(hostId: string): void {
    this.loop?.waitForServer(hostId);
  }

  networkRestored(hostId: string | null): void {
    this.loop?.networkRestored(hostId);
  }

  private createLoop(): ReconnectLoop {
    return this.options.createLoop({
      connectAgain: async (hostId, connected) => {
        const run = {};
        this.running = run;
        this.connecting();
        try {
          const resume = await this.options.connect(hostId);
          if (!resume || this.running !== run || !this.stillConnected()) return;
          await resume();
          if (this.running === run && this.stillConnected()) connected();
        } catch (error) {
          if (this.running === run && !this.refused(error)) throw error;
        } finally {
          if (this.running === run) this.running = null;
        }
      },
      fail: this.options.fail,
    });
  }

  /** Throws for a loss worth another try, as only an error makes the running loop schedule one. */
  private stillConnected(): boolean {
    if (!this.lastLoss) return true;
    if (this.lastLoss.code) return false;
    throw new Error(this.lastLoss.message ?? "The connection was lost.");
  }

  /** A loss with a code is final, unless the error itself says what is wrong with the server. */
  private refused(error: unknown): boolean {
    const problem = this.options.hostProblem(error);
    return Boolean(this.lastLoss?.code) && (problem === null || problem === "unavailable");
  }
}
