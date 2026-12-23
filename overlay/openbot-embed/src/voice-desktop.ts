import type {
  AgentEvent,
  GeminiLiveStatus,
  OpenBotDesktopApi,
  SpeechSettings,
  TeamRealtimeEvent,
} from "@openbot/contracts/ipc";
import { isConversationWithReadState, isQueuedMessageReceipt } from "@openbot/contracts/ipc";
import { TEAM_API_ROUTES } from "@openbot/contracts/team-api-routes";
import {
  AGENT_VOICES_CAPABILITY,
  AGENT_VOICES_ROUTES,
  type AgentSpokenVoiceName,
  decodeAgentVoicesSnapshot,
} from "@openbot/contracts/team-protocol/agent-voices-v1";
import { GEMINI_LIVE_VOICE_CAPABILITY } from "@openbot/contracts/team-protocol/gemini-live-voice-v1";
import {
  isLiveVoiceName,
  LIVE_VOICE_CAPABILITY,
} from "@openbot/contracts/team-protocol/live-voice-v1";
import {
  SPOKEN_MESSAGE_CAPABILITY,
  SPOKEN_MESSAGE_ROUTES,
} from "@openbot/contracts/team-protocol/spoken-message-v1";
import {
  VOICE_AGENT_PREPARE_CAPABILITY,
  VOICE_AGENT_PREPARE_ROUTE,
} from "@openbot/contracts/team-protocol/voice-agent-prepare-v1";
import { runTeamEffect } from "@openbot/team-client";
import {
  getGeminiLiveVoiceStatus,
  setGeminiLiveVoiceKey,
  startLiveVoice,
  type TeamApiRequest,
} from "@openbot/team-client/team-api-requests";
import { liveVoiceOf } from "@openbot-app/main/live-voice-choice";
import {
  claimDictatedSend,
  readDictatedReplies,
  setAgentSpeechVoices,
} from "@openbot-renderer/features/speech/speech-replies";
import {
  webGeminiLivePort,
  webLiveVoicePort,
} from "@openbot-renderer/features/web-client/web-live-voice";
import { Effect } from "effect";

import { connectorVoice } from "./connector-voice";

type HostEvent = AgentEvent | TeamRealtimeEvent;

export interface VoiceHost {
  readonly request: TeamApiRequest;
  readonly hostId: string;
  readonly granted: readonly string[];
  /** The agent's own chat, as opposed to one of its threads. */
  readonly isMainThread: (agentId: string, threadId: string) => boolean;
  readonly reloadChat: () => Promise<void>;
}

const ignore = () => undefined;
const run = <A, E extends { readonly cause: unknown }>(effect: Effect.Effect<A, E>) =>
  runTeamEffect(effect.pipe(Effect.mapError((error) => error.cause as never))) as Promise<A>;

/**
 * What OpenBot's desktop app gives its own voice conversation: the voice services, here served by
 * the local connector, and the connection to the bot's server.
 */
export class VoiceDesktop {
  private readonly listeners = new Set<(event: HostEvent) => void>();
  private spokenVoices = new Map<string, AgentSpokenVoiceName>();
  private liveSessions = new Set<string>();
  readonly voice;

  constructor(
    apiBaseUrl: string,
    private readonly host: () => VoiceHost,
  ) {
    this.voice = this.createVoice(apiBaseUrl);
    // OpenBot's own modules look for the desktop app here; see the build's desktop bridge.
    (globalThis as { __t3OpenBotDesktop?: unknown }).__t3OpenBotDesktop = {
      voice: this.voice,
      agent: {
        readConversationPage: ({ agentId, limit }: { agentId: string; limit: number }) =>
          this.host().request(
            "GET",
            `${TEAM_API_ROUTES.agent.conversationPage(agentId)}?limit=${limit}`,
            (value) => {
              if (!isConversationWithReadState(value)) throw new Error("Invalid conversation.");
              return value;
            },
          ),
        discardDraftAttachment: () => Promise.resolve(),
      },
    } satisfies { voice: Partial<OpenBotDesktopApi["voice"]>; agent: object };
    setAgentSpeechVoices((_serverId, agentId) => this.spokenVoices.get(agentId));
  }

  readonly onHostEvent = (listener: (event: HostEvent) => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private has(capability: string): boolean {
    return this.host().granted.includes(capability);
  }

  private createVoice(apiBaseUrl: string) {
    const request: TeamApiRequest = (...args) => this.host().request(...args);
    const onHostEvent = this.onHostEvent;
    const live = webLiveVoicePort(() => request, onHostEvent);
    const gemini = webGeminiLivePort(() => request, onHostEvent);
    const local = connectorVoice(apiBaseUrl);
    const geminiStatus = (): Promise<GeminiLiveStatus> =>
      this.has(GEMINI_LIVE_VOICE_CAPABILITY)
        ? run(getGeminiLiveVoiceStatus(request))
        : Promise.resolve({ available: false });
    return {
      ...local,
      ...live,
      ...gemini,
      startLive: async (input: { agentId: string; sdp: string }) => {
        const voice = liveVoiceOf(await local.getSpeechSettings());
        const session = await run(
          startLiveVoice(request, { ...input, ...(isLiveVoiceName(voice) ? { voice } : {}) }),
        );
        this.liveSessions.add(session.sessionId);
        return session;
      },
      startGeminiLive: async (input: { agentId: string }) => {
        const session = await gemini.startGeminiLive(input);
        this.liveSessions.add(session.sessionId);
        return session;
      },
      getGeminiLiveStatus: geminiStatus,
      setGeminiLiveKey: ({ key }: { key: string | null }) =>
        run(setGeminiLiveVoiceKey(request, key)),
      prepareAgent: async (agentId: string) => {
        if (!this.has(VOICE_AGENT_PREPARE_CAPABILITY)) return;
        await request("POST", VOICE_AGENT_PREPARE_ROUTE, ignore, { agentId });
      },
      // Only the desktop app of the bot's own computer keeps recordings.
      keepRecording: () => Promise.reject(new Error("Recordings are not kept here.")),
    };
  }

  handleEvent(event: { readonly type: string }): void {
    const hostEvent = event as HostEvent;
    for (const listener of [...this.listeners]) listener(hostEvent);
    if (hostEvent.type === "live-voice" || hostEvent.type === "gemini-live-voice") {
      if (hostEvent.kind === "ended") this.liveSessions.delete(hostEvent.sessionId);
      return;
    }
    if (hostEvent.type === "agent-voices-changed") {
      this.takeVoices(hostEvent);
      return;
    }
    const { hostId, isMainThread } = this.host();
    readDictatedReplies(hostEvent as AgentEvent, hostId, isMainThread);
  }

  /** The host ends a live call with its connection, but can no longer say so. */
  connectionLost(): void {
    for (const sessionId of this.liveSessions) {
      for (const type of ["live-voice", "gemini-live-voice"] as const) {
        const event = { type, kind: "ended", sessionId, error: null } as HostEvent;
        for (const listener of [...this.listeners]) listener(event);
      }
    }
    this.liveSessions.clear();
  }

  private takeVoices(value: { readonly agents: readonly unknown[] }): void {
    const { agents } = decodeAgentVoicesSnapshot({ agents: value.agents });
    this.spokenVoices = new Map(
      agents.flatMap(({ agentId, spoken }) => (spoken ? [[agentId, spoken] as const] : [])),
    );
  }

  /** Reads which voice each bot was given in OpenBot. */
  async loadVoices(): Promise<void> {
    if (!this.has(AGENT_VOICES_CAPABILITY)) return;
    const value = await this.host()
      .request("POST", AGENT_VOICES_ROUTES.read, decodeAgentVoicesSnapshot, {})
      .catch(() => null);
    if (value) this.takeVoices(value);
  }

  /** The kind of conversation OpenBot would open with these settings. */
  async chooseKind(
    settings: SpeechSettings,
  ): Promise<"gemini-live" | "codex-live" | "transcribed"> {
    if (settings.geminiLive && (await this.voice.getGeminiLiveStatus()).available)
      return "gemini-live";
    return settings.codexLive && this.has(LIVE_VOICE_CAPABILITY) ? "codex-live" : "transcribed";
  }

  /** Sends what was said as the user's message in the bot's chat. */
  async send(agentId: string, text: string): Promise<boolean> {
    const { request, hostId, reloadChat } = this.host();
    const dictatedSent = claimDictatedSend({ serverId: hostId, agentId });
    const message = {
      text,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      clientMessageId: crypto.randomUUID(),
    };
    const decode = (value: unknown) => {
      if (!isQueuedMessageReceipt(value)) throw new Error("The message was not confirmed.");
      return value;
    };
    try {
      const receipt = this.has(SPOKEN_MESSAGE_CAPABILITY)
        ? await request("POST", SPOKEN_MESSAGE_ROUTES.send, decode, { agentId, ...message })
        : await request("POST", TEAM_API_ROUTES.agent.messages(agentId), decode, {
            ...message,
            attachmentDraftIds: [],
            replyToMessageId: null,
          });
      dictatedSent?.(receipt.messageId);
      void reloadChat().catch(ignore);
      return true;
    } catch {
      return false;
    }
  }
}
