import { isProgressBubbleItemId } from "@openbot/contracts/conversation-narration";
import { VoicePill } from "@openbot/ui/features/conversation/VoicePill";
import { lookProfile } from "@openbot-ext/agent-look";
import { createCodexLiveConversation } from "@openbot-renderer/features/conversation/stores/codex-live-conversation-store";
import { createGeminiLiveConversation } from "@openbot-renderer/features/conversation/stores/gemini-live-conversation-store";
import { createVoiceConversation } from "@openbot-renderer/features/conversation/stores/voice-conversation-store";
import { useVoiceTalkKey } from "@openbot-renderer/features/conversation/voice-talk-key";
import {
  setVoiceTalkMode,
  useVoiceTalkMode,
} from "@openbot-renderer/features/conversation/voice-talk-mode";
import { cycleSpeechSpeed, speechSpeed } from "@openbot-renderer/features/speech/speech-speed";
import { createEffect, createSignal, onCleanup, Show } from "solid-js";

import type { BridgeController } from "./bridge-controller";

type Kind = "gemini-live" | "codex-live" | "transcribed";

function platform(): "darwin" | "win32" | "linux" {
  if (/mac/iu.test(navigator.platform)) return "darwin";
  return /win/iu.test(navigator.platform) ? "win32" : "linux";
}

/** OpenBot's voice conversation with one bot, as its desktop app shows it over the chat. */
export function VoiceConversation(props: {
  controller: BridgeController;
  agentId: string;
  onOpenSettings: () => void;
  onEnd: () => void;
}) {
  const { desktop } = props.controller;
  const [kind, setKind] = createSignal<Kind | null>(null);
  void desktop.loadVoices();
  void desktop.voice
    .getSpeechSettings()
    .then((settings) => desktop.chooseKind(settings))
    .then(setKind, () => setKind("transcribed"));
  return (
    <Show when={kind()} keyed>
      {(shown) => <Conversation {...props} kind={shown} />}
    </Show>
  );
}

function Conversation(props: {
  controller: BridgeController;
  agentId: string;
  kind: Kind;
  onOpenSettings: () => void;
  onEnd: () => void;
}) {
  const { controller, agentId, kind } = props;
  const { desktop } = controller;
  const [snapshot, setSnapshot] = createSignal(controller.getSnapshot());
  onCleanup(controller.subscribe(() => setSnapshot(controller.getSnapshot())));
  const agent = () => {
    void snapshot();
    const state = controller.getWorkspace()?.state;
    const found = state?.agents.find((entry) => entry.id === agentId);
    return state && found ? lookProfile(found, state) : undefined;
  };
  const serverId = controller.getSnapshot().activeHostId ?? "";
  const [open, setOpen] = createSignal(true);

  const conversation =
    kind === "codex-live"
      ? createCodexLiveConversation({ agentId, serverId, port: desktop.voice })
      : kind === "gemini-live"
        ? createGeminiLiveConversation({ agentId, serverId, port: desktop.voice })
        : createVoiceConversation({
            agentId,
            serverId,
            voice: desktop.voice as never,
            agent: {
              importAttachmentData: () => Promise.resolve([]),
              discardDraftAttachment: () => Promise.resolve(),
            } as never,
            hearsAudio: () => false,
            submit: async (draft, _target, _snapshot, voice) => {
              const sent = await desktop.send(agentId, draft.text);
              if (!sent) voice.onFailed();
              return sent;
            },
            serverOnline: () => !snapshot().offline && snapshot().status === "ready",
            progressUpdate: (message) => isProgressBubbleItemId(message.id, agent()?.provider),
            keepsRecording: false,
            inChannel: false,
          });
  const talkMode = useVoiceTalkMode();
  createEffect(talkMode, (mode) => conversation.setTalkMode(mode));
  const talkKey = useVoiceTalkKey(() => platform());
  const transcribed = kind === "transcribed";
  const needsSettings = () =>
    "settingsHelp" in conversation && conversation.settingsHelp()
      ? props.onOpenSettings
      : undefined;
  return (
    <Show when={agent()}>
      {(shown) => (
        <VoicePill
          agent={shown()}
          phase={conversation.phase()}
          muted={conversation.muted()}
          levels={conversation.levels()}
          error={conversation.error()}
          onOpenVoiceSettings={needsSettings()}
          downloadProgress={conversation.downloadProgress()}
          onToggleMute={conversation.toggleMute}
          talkMode={talkMode()}
          onTalkModeChange={setVoiceTalkMode}
          talkKey={talkKey()}
          talking={conversation.talking()}
          onTalkStart={conversation.startTalking}
          onTalkEnd={conversation.stopTalking}
          onTalkCancel={conversation.cancelTalking}
          onInterrupt={conversation.interrupt}
          onEnd={() => setOpen(false)}
          speed={transcribed ? speechSpeed() : undefined}
          onCycleSpeed={transcribed ? cycleSpeechSpeed : undefined}
          open={open()}
          onClosed={() => props.onEnd()}
        />
      )}
    </Show>
  );
}
