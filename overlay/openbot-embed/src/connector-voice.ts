import type { OpenBotDesktopApi, SpeechSettings } from "@openbot/contracts/ipc";

type DesktopVoice = OpenBotDesktopApi["voice"];

const RETRY_MS = 5_000;
const BYTES_PER_CALL = 0x8000;

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += BYTES_PER_CALL)
    binary += String.fromCharCode(...bytes.subarray(at, at + BYTES_PER_CALL));
  return btoa(binary);
}

const pack = (_key: string, value: unknown) =>
  value instanceof Uint8Array ? { $bytes: toBase64(value) } : value;
const unpack = (_key: string, value: unknown) => {
  const encoded = (value as { $bytes?: unknown } | null)?.$bytes;
  return typeof encoded === "string"
    ? Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0))
    : value;
};

/** OpenBot's voice services, which the local connector runs in place of the desktop app. */
export function connectorVoice(apiBaseUrl: string) {
  const call = async (name: string, input?: unknown): Promise<never> => {
    const response = await fetch(`${apiBaseUrl}/voice/${name}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      ...(input === undefined ? {} : { body: JSON.stringify(input, pack) }),
    }).catch(() => {
      throw new Error("The OpenBot connector is not running.");
    });
    const answer = JSON.parse(await response.text(), unpack) as {
      value?: unknown;
      error?: unknown;
    };
    if (response.ok) return answer.value as never;
    throw new Error(
      typeof answer.error === "string"
        ? answer.error
        : "The OpenBot connector is too old for voice. Run its installer again.",
    );
  };

  const listeners = new Map<string, Set<(value: never) => void>>();
  let following: AbortController | null = null;
  const follow = async (signal: AbortSignal) => {
    const response = await fetch(`${apiBaseUrl}/voice/events`, { signal });
    if (!response.ok || !response.body) return;
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      const blocks = (buffer + value).split("\n\n");
      buffer = blocks.pop() ?? "";
      for (const block of blocks) {
        if (!block.startsWith("data: ")) continue;
        const event = JSON.parse(block.slice("data: ".length)) as { type: string; value: never };
        for (const listener of listeners.get(event.type) ?? []) listener(event.value);
      }
    }
  };
  const on =
    <T>(type: string) =>
    (listener: (value: T) => void) => {
      const own = listeners.get(type) ?? new Set();
      listeners.set(type, own.add(listener as (value: never) => void));
      if (!following) {
        const abort = new AbortController();
        following = abort;
        void (async () => {
          while (!abort.signal.aborted) {
            await follow(abort.signal).catch(() => undefined);
            if (!abort.signal.aborted)
              await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
          }
        })();
      }
      return () => {
        own.delete(listener as (value: never) => void);
        if ([...listeners.values()].some((entry) => entry.size > 0)) return;
        following?.abort();
        following = null;
      };
    };

  const plain = <Name extends keyof DesktopVoice>(name: Name) =>
    ((input?: unknown) => call(name, input)) as unknown as DesktopVoice[Name];
  return {
    getModelStatuses: plain("getModelStatuses"),
    prepareModel: plain("prepareModel"),
    downloadModel: plain("downloadModel"),
    cancelModelDownload: plain("cancelModelDownload"),
    removeModel: plain("removeModel"),
    getSettings: plain("getSettings"),
    setSettings: plain("setSettings"),
    transcribe: plain("transcribe"),
    setApiKey: plain("setApiKey"),
    startStream: plain("startStream"),
    appendStream: plain("appendStream"),
    finishStream: plain("finishStream"),
    cancelStream: plain("cancelStream"),
    getSpeechSettings: (() => call("getSpeechSettings")) as () => Promise<SpeechSettings>,
    setSpeechSettings: plain("setSpeechSettings"),
    getSpeechModelStatus: plain("getSpeechModelStatus"),
    setSpeechApiKey: plain("setSpeechApiKey"),
    downloadSpeechModel: plain("downloadSpeechModel"),
    cancelSpeechModelDownload: plain("cancelSpeechModelDownload"),
    removeSpeechModel: plain("removeSpeechModel"),
    speak: plain("speak"),
    warmSpeech: plain("warmSpeech"),
    getServer: plain("getServer"),
    probeServer: plain("probeServer"),
    setServer: plain("setServer"),
    onModelStatus: on("modelStatus") as DesktopVoice["onModelStatus"],
    onSpeechModelStatus: on("speechModelStatus") as DesktopVoice["onSpeechModelStatus"],
    onServerSettings: on("serverSettings") as DesktopVoice["onServerSettings"],
  };
}
