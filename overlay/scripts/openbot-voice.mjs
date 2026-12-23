// Serves OpenBot's own voice services to the T3 Code window: its settings screen, speech
// recognition and reply voices.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const HERE = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const BUILT = NodePath.join(HERE, "../openbot-embed/dist-voice");
const HOME = NodeOS.homedir();
// Ten minutes of recorded speech, in base64.
const MAX_BODY_BYTES = 27 * 1024 * 1024;
const HEARTBEAT_MS = 20_000;

// oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone script has no Effect runtime.
const mac = process.platform === "darwin";
// The engine the build downloaded matches this OpenBot version; the app's own is the fallback.
const ENGINES = [
  NodePath.join(HERE, "../.openbot-src/.openbot-build/voice"),
  "/Applications/OpenBot.app/Contents/Resources/voice",
  NodePath.join(HOME, "Applications/OpenBot.app/Contents/Resources/voice"),
  "/opt/OpenBot/resources/voice",
];
const APP_DATA = mac
  ? NodePath.join(HOME, "Library/Application Support/OpenBot")
  : NodePath.join(process.env.XDG_CONFIG_HOME || NodePath.join(HOME, ".config"), "OpenBot");
const DATA =
  process.env.T3_OPENBOT_VOICE_HOME ??
  (mac
    ? NodePath.join(HOME, "Library/Application Support/t3-openbot/voice")
    : NodePath.join(
        process.env.XDG_DATA_HOME || NodePath.join(HOME, ".local/share"),
        "t3-openbot/voice",
      ));

const pack = (_key, value) =>
  value instanceof Uint8Array
    ? {
        $bytes: Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString("base64"),
      }
    : value;
const unpack = (_key, value) =>
  value !== null && typeof value === "object" && typeof value.$bytes === "string"
    ? new Uint8Array(Buffer.from(value.$bytes, "base64"))
    : value;

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Error("The recording is too long.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function createVoice({ sendJson }) {
  const windows = new Set();
  let service = null;

  const start = async () => {
    const { createVoiceService } = await import(
      NodeURL.pathToFileURL(NodePath.join(BUILT, "voice-service.mjs")).href
    );
    const engine =
      ENGINES.find((path) => NodeFS.existsSync(NodePath.join(path, "runtime/sherpa-onnx.node"))) ??
      ENGINES[0];
    return createVoiceService({
      directory: DATA,
      resourcesRoot: engine,
      appModels: NodePath.join(APP_DATA, "runtimes"),
      hostScript: (name) => NodePath.join(BUILT, `${name}.cjs`),
      locale: Intl.DateTimeFormat().resolvedOptions().locale,
      emit: (event) => {
        for (const res of windows) res.write(`data: ${JSON.stringify(event)}\n\n`);
      },
    });
  };
  const running = () => {
    service ??= start().catch((error) => {
      service = null;
      throw error;
    });
    return service;
  };

  /** Handles `/voice/…`; false for every other request. */
  const handle = async (req, res, pathname, cors) => {
    if (!pathname.startsWith("/voice/")) return false;
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors);
      res.end();
      return true;
    }
    const name = pathname.slice("/voice/".length);
    if (req.method === "GET" && name === "events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        ...cors,
      });
      res.write(": linked\n\n");
      windows.add(res);
      const heartbeat = setInterval(() => res.write(": ping\n\n"), HEARTBEAT_MS);
      res.on("close", () => {
        clearInterval(heartbeat);
        windows.delete(res);
      });
      return true;
    }
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "Method not allowed" }, cors);
      return true;
    }
    // A web page can send JSON only after a preflight, which the proxy answers for T3 Code alone.
    // The desktop app itself sends some requests without an Origin.
    if (!req.headers["content-type"]?.startsWith("application/json")) {
      sendJson(res, 415, { error: "Expected JSON" }, cors);
      return true;
    }
    try {
      const body = await readBody(req);
      const input = body ? JSON.parse(body, unpack) : undefined;
      const value = await (await running()).call(name, input);
      res.writeHead(200, { "Content-Type": "application/json", ...cors });
      res.end(JSON.stringify({ value: value ?? null }, pack));
    } catch (error) {
      const message = error instanceof Error ? error.message : "The voice service failed.";
      sendJson(res, 400, { error: message }, cors);
    }
    return true;
  };

  return {
    handle,
    stop: async () => {
      if (service) await (await service).stop();
    },
  };
}
