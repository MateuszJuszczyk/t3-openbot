// Runs OpenBot's own voice services (speech recognition, reply voices, their settings and keys) in
// the local connector. In OpenBot they live in the desktop app's main process.
import { fork } from "node:child_process";
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { constants, existsSync } from "node:fs";
import { chmod, cp, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  defaultVoiceSettings,
  type LocalVoiceModelId,
  type VoiceModelStatus,
} from "@openbot/contracts/ipc";
import { runCauseEffect } from "@openbot-app/backend/effect-boundary";
import {
  parseSpeechApiKey,
  parseSpeechInput,
  parseSpeechSettings,
  parseVoiceApiKey,
  parseVoiceModelRequest,
  parseVoiceServerConnection,
  parseVoiceServerSave,
  parseVoiceSettings,
  parseVoiceStream,
  parseVoiceStreamAudio,
  parseVoiceTranscription,
} from "@openbot-app/main/ipc/voice-inputs";
import { SpeechPreferenceStore } from "@openbot-app/main/speech-preference-store";
import { VoiceApiKeyStore } from "@openbot-app/main/voice-api-key-store";
import { openScribeSocket } from "@openbot-app/main/voice-cloud-stream";
import {
  BARK_PLUS_MODEL_DIRECTORY,
  COHERE_TRANSCRIBE_MODEL_DIRECTORY,
  PARAKEET_MODEL_DIRECTORY,
  PARAKEET_ULTRA_MODEL_DIRECTORY,
  PARAKEET_UNIFIED_MODEL_DIRECTORY,
  QWEN3_ASR_MODEL_DIRECTORY,
  SENSE_VOICE_MODEL_DIRECTORY,
  SUPERTONIC_MODEL_DIRECTORY,
  WHISPER_TURBO_MODEL_DIRECTORY,
  ZIPFORMER_THAI_MODEL_DIRECTORY,
} from "@openbot-app/main/voice-model-service";
import { VoicePreferenceStore } from "@openbot-app/main/voice-preference-store";
import {
  createVoiceServerPreferenceStore,
  VoiceServerService,
} from "@openbot-app/main/voice-server-service";
import { VoiceSpeechService } from "@openbot-app/main/voice-speech-service";
import { VoiceTranscriptionService } from "@openbot-app/main/voice-transcription-service";

const MODEL_DIRECTORIES: Record<LocalVoiceModelId, string> = {
  "parakeet-tdt-0.6b-v3": PARAKEET_MODEL_DIRECTORY,
  "parakeet-unified-en-0.6b": PARAKEET_UNIFIED_MODEL_DIRECTORY,
  "bark-3.0-plus": BARK_PLUS_MODEL_DIRECTORY,
  "whisper-turbo": WHISPER_TURBO_MODEL_DIRECTORY,
  "cohere-transcribe-03-2026": COHERE_TRANSCRIBE_MODEL_DIRECTORY,
  "parakeet-ultra": PARAKEET_ULTRA_MODEL_DIRECTORY,
  "qwen3-asr-0.6b": QWEN3_ASR_MODEL_DIRECTORY,
  "sense-voice-small": SENSE_VOICE_MODEL_DIRECTORY,
  "zipformer-thai": ZIPFORMER_THAI_MODEL_DIRECTORY,
};

export interface VoiceServiceOptions {
  /** Where settings, keys and downloaded models are kept. */
  readonly directory: string;
  /** Holds the engine of the local models, laid out as in the OpenBot app. */
  readonly resourcesRoot: string;
  /** The OpenBot app's own downloaded models, copied instead of downloading them again. */
  readonly appModels: string;
  readonly hostScript: (name: "voice-speech-host" | "voice-transcription-host") => string;
  readonly locale: string;
  readonly emit: (event: { readonly type: string; readonly value: unknown }) => void;
}

/** Keeps keys unreadable in the settings files; the secret itself is readable only by this user. */
async function fileCipher(directory: string) {
  const path = join(directory, "secret");
  let secret = await readFile(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (secret?.length !== 32) {
    secret = randomBytes(32);
    await writeFile(path, secret, { mode: 0o600 });
  }
  const key = secret;
  return {
    canPersist: () => true,
    encrypt(value: string) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const sealed = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), sealed]);
    },
    decrypt(value: Buffer) {
      const decipher = createDecipheriv("aes-256-gcm", key, value.subarray(0, 12));
      decipher.setAuthTag(value.subarray(12, 28));
      return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString(
        "utf8",
      );
    },
  };
}

function hostProcess<Request, Response>(script: string) {
  const child = fork(script, [], { serialization: "advanced", stdio: "ignore" });
  child.on("error", () => child.kill());
  return {
    send: (request: Request) => void child.send(request as never),
    onResponse: (listener: (response: Response) => void) =>
      void child.on("message", (message) => listener(message as Response)),
    onExit: (listener: () => void) => void child.once("exit", () => listener()),
    kill: () => void child.kill(),
  };
}

export async function createVoiceService(options: VoiceServiceOptions) {
  const { directory, resourcesRoot } = options;
  const models = join(directory, "models");
  await mkdir(models, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const cipher = await fileCipher(directory);
  const file = (name: string) => join(directory, name);
  const keys = async (name: string) => {
    const store = new VoiceApiKeyStore({ path: file(name), cipher });
    await runCauseEffect(store.load());
    return store;
  };

  const elevenlabs = await keys("elevenlabs-key.json");
  const voicePreferences = new VoicePreferenceStore(file("voice-preference.json"), () =>
    defaultVoiceSettings(options.locale),
  );
  await runCauseEffect(voicePreferences.load());
  const speechPreferences = new SpeechPreferenceStore(file("speech-preference.json"));
  await runCauseEffect(speechPreferences.load());
  const serverPreferences = createVoiceServerPreferenceStore(file("voice-server.json"));
  await runCauseEffect(serverPreferences.load());

  const voice = new VoiceTranscriptionService({
    resourcesRoot,
    modelDirectories: Object.fromEntries(
      Object.entries(MODEL_DIRECTORIES).map(([id, name]) => [id, join(models, name)]),
    ) as Record<LocalVoiceModelId, string>,
    preferences: voicePreferences,
    apiKeys: { elevenlabs, groq: await keys("groq-key.json") },
    spawnHost: () => hostProcess(options.hostScript("voice-transcription-host")),
    openStreamSocket: openScribeSocket,
  });
  const speech = new VoiceSpeechService({
    resourcesRoot,
    modelDirectory: join(models, SUPERTONIC_MODEL_DIRECTORY),
    preferences: speechPreferences,
    spawnHost: () => hostProcess(options.hostScript("voice-speech-host")),
    apiKeys: { elevenlabs, xai: await keys("xai-key.json") },
  });
  const server = new VoiceServerService({
    preferences: serverPreferences,
    apiKeys: await keys("voice-server-key.json"),
  });
  voice.on("modelStatus", (value) => options.emit({ type: "modelStatus", value }));
  speech.on("modelStatus", (value) => options.emit({ type: "speechModelStatus", value }));
  server.on("settings", (value) => options.emit({ type: "serverSettings", value }));

  const adopting = new Map<string, Promise<void>>();
  /** Takes over a model the OpenBot app already downloaded. */
  const adopt = (name: string): Promise<void> => {
    const target = join(models, name);
    const source = join(options.appModels, name);
    if (existsSync(target) || !existsSync(source)) return Promise.resolve();
    const running = adopting.get(name);
    if (running) return running;
    const part = `${target}.copy`;
    const copy = (async () => {
      await rm(part, { recursive: true, force: true });
      await cp(source, part, { recursive: true, mode: constants.COPYFILE_FICLONE });
      if (!existsSync(target)) await rename(part, target);
    })()
      .catch(() => rm(part, { recursive: true, force: true }))
      .finally(() => adopting.delete(name));
    adopting.set(name, copy);
    return copy;
  };
  const adoptVoice = () => {
    const { modelId } = voice.getSettings();
    const name = (MODEL_DIRECTORIES as Partial<Record<string, string>>)[modelId];
    return name ? adopt(name) : Promise.resolve();
  };

  const methods: Record<string, (input: unknown) => unknown> = {
    getModelStatuses: async () => {
      await adoptVoice();
      return runCauseEffect(voice.getModelStatuses());
    },
    prepareModel: async (): Promise<VoiceModelStatus> => {
      if (server.dictates()) {
        const { modelId } = voice.getSettings();
        return { modelId, phase: "ready", progress: 100, message: null };
      }
      await adoptVoice();
      return runCauseEffect(voice.prepareModel());
    },
    downloadModel: async (input) => {
      const { modelId } = parseVoiceModelRequest(input);
      const name = (MODEL_DIRECTORIES as Partial<Record<string, string>>)[modelId];
      if (name) await adopt(name);
      return runCauseEffect(voice.downloadModel(modelId));
    },
    cancelModelDownload: (input) =>
      runCauseEffect(voice.cancelModelDownload(parseVoiceModelRequest(input).modelId)),
    removeModel: (input) =>
      runCauseEffect(voice.removeModel(parseVoiceModelRequest(input).modelId)),
    getSettings: () => voice.getSettings(),
    setSettings: (input) => runCauseEffect(voice.setSettings(parseVoiceSettings(input))),
    transcribe: (input) => {
      const { audio } = parseVoiceTranscription(input);
      return runCauseEffect(
        server.dictates()
          ? server.transcribe(audio, voice.getSettings().language)
          : voice.transcribe(audio),
      );
    },
    setApiKey: async (input) => {
      const { provider, key } = parseVoiceApiKey(input);
      const status = await runCauseEffect(voice.setApiKey(provider, key));
      if (provider === "elevenlabs") await runCauseEffect(speech.announceStatus());
      return status;
    },
    startStream: () => runCauseEffect(voice.startStream()),
    appendStream: (input) => runCauseEffect(voice.appendStream(parseVoiceStreamAudio(input))),
    finishStream: (input) => runCauseEffect(voice.finishStream(parseVoiceStream(input))),
    cancelStream: (input) => voice.cancelStream(parseVoiceStream(input)),
    getSpeechSettings: () => speech.getSettings(),
    setSpeechSettings: (input) => runCauseEffect(speech.setSettings(parseSpeechSettings(input))),
    getSpeechModelStatus: async () => {
      await adopt(SUPERTONIC_MODEL_DIRECTORY);
      return runCauseEffect(speech.getModelStatus());
    },
    setSpeechApiKey: async (input) => {
      const { provider, key } = parseSpeechApiKey(input);
      if (provider === "xai") return runCauseEffect(speech.setXaiApiKey(key));
      await runCauseEffect(voice.setApiKey("elevenlabs", key));
      return runCauseEffect(speech.announceStatus());
    },
    downloadSpeechModel: () => runCauseEffect(speech.downloadModel()),
    cancelSpeechModelDownload: () => runCauseEffect(speech.cancelModelDownload()),
    removeSpeechModel: () => runCauseEffect(speech.removeModel()),
    speak: (value) => {
      const input = parseSpeechInput(value);
      if (!server.speaks()) return runCauseEffect(speech.speak(input));
      if (input.localOnly) throw new Error("The voice server is not local.");
      return runCauseEffect(server.speak(input.text));
    },
    warmSpeech: () => (server.speaks() ? undefined : runCauseEffect(speech.warm())),
    getServer: () => server.get(),
    probeServer: (input) => runCauseEffect(server.probe(parseVoiceServerConnection(input))),
    setServer: (input) => runCauseEffect(server.set(parseVoiceServerSave(input).server)),
  };

  return {
    async call(name: string, input: unknown): Promise<unknown> {
      const method = Object.hasOwn(methods, name) ? methods[name] : undefined;
      if (!method) throw new Error("Unknown voice request.");
      return method(input);
    },
    async stop(): Promise<void> {
      await Promise.all([runCauseEffect(speech.shutdown()), runCauseEffect(voice.shutdown())]);
    },
  };
}
