#!/usr/bin/env node
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { writeHostCalls } from "../openbot-embed/host-calls.mjs";

const repoRoot = NodePath.join(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const openbotRoot = NodePath.join(repoRoot, ".openbot-src");
const vendorDir = NodePath.join(repoRoot, "apps/web/src/openbot/vendor");
const PINNED_TAG = "v0.91.1";

function run(command, args, options = {}) {
  const result = NodeChildProcess.spawnSync(command, args, {
    stdio: "inherit",
    cwd: repoRoot,
    ...options,
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function ensureOpenBotSource() {
  if (NodeFS.existsSync(NodePath.join(openbotRoot, "package.json"))) return;
  NodeFS.mkdirSync(NodePath.dirname(openbotRoot), { recursive: true });
  run("git", [
    "clone",
    "--depth",
    "1",
    "--branch",
    PINNED_TAG,
    "https://github.com/openbot-hub/openbot.git",
    openbotRoot,
  ]);
}

function ensureDeps() {
  const lockMarker = NodePath.join(openbotRoot, "node_modules/.install-complete");
  if (NodeFS.existsSync(lockMarker)) return;
  run("bun", ["install", "--frozen-lockfile"], { cwd: openbotRoot });
  NodeFS.writeFileSync(lockMarker, `${new Date().toISOString()}\n`);
}

ensureOpenBotSource();
ensureDeps();

const embedCopy = NodePath.join(openbotRoot, "apps/browser-extension/src/t3-openbot-embed");
NodeFS.rmSync(embedCopy, { recursive: true, force: true });
NodeFS.cpSync(NodePath.join(repoRoot, "openbot-embed/src"), embedCopy, { recursive: true });

writeHostCalls(openbotRoot, NodePath.join(embedCopy, "host-calls.generated.ts"));

NodeFS.mkdirSync(vendorDir, { recursive: true });
const outputs = [
  "openbot-embed.mjs",
  "openbot-embed.css",
  "openbot-settings.mjs",
  "openbot-settings.css",
  "chunks",
  "assets",
];
for (const name of outputs) {
  const file = NodePath.join(vendorDir, name);
  if (NodeFS.existsSync(file)) NodeFS.rmSync(file, { recursive: true, force: true });
}

run(
  "bunx",
  ["vite", "build", "--config", NodePath.join(repoRoot, "openbot-embed/vite.embed.config.mjs")],
  { cwd: openbotRoot },
);

run(
  "bunx",
  ["vite", "build", "--config", NodePath.join(repoRoot, "openbot-embed/vite.embed.config.mjs")],
  { cwd: openbotRoot, env: { ...process.env, OPENBOT_EMBED_PART: "settings" } },
);

const voiceDir = NodePath.join(repoRoot, "openbot-embed/dist-voice");
NodeFS.rmSync(voiceDir, { recursive: true, force: true });
run(
  "bunx",
  ["vite", "build", "--config", NodePath.join(repoRoot, "openbot-embed/vite.voice.config.mjs")],
  { cwd: openbotRoot },
);

// Each local model runs in a process of its own, which loads a native module by path.
for (const host of ["voice-speech-host", "voice-transcription-host"]) {
  const entry = NodePath.join(openbotRoot, `src/main/${host}.ts`);
  const outfile = NodePath.join(voiceDir, `${host}.cjs`);
  run("bun", ["build", entry, "--target=node", "--format=cjs", `--outfile=${outfile}`]);
}

// The engine of the local voices, checked against OpenBot's own checksums. Without it the voice
// conversation still works with a cloud voice or the OpenBot app's engine.
const engine = NodeChildProcess.spawnSync("bun", ["scripts/prepare-voice.ts", "--runtime-only"], {
  stdio: "inherit",
  cwd: openbotRoot,
});
if (engine.status !== 0) {
  console.warn("Local voices need the OpenBot app here: their engine could not be downloaded.");
}

const embedPath = NodePath.join(vendorDir, "openbot-embed.mjs");
if (!NodeFS.existsSync(embedPath)) {
  console.error("Build failed: openbot-embed.mjs missing");
  process.exit(1);
}

const ROLLDOWN_PREFIX = "// \\0rolldown/runtime.js\n";
let embedSource = NodeFS.readFileSync(embedPath, "utf8");
if (embedSource.startsWith(ROLLDOWN_PREFIX)) {
  embedSource = embedSource.slice(ROLLDOWN_PREFIX.length);
}
// T3 Code keeps compiled code by address. The frontend adds this version to the address, so an
// update never runs an old entry that asks for chunks which are gone.
const version = NodeCrypto.createHash("sha256")
  .update(embedSource)
  .update(NodeFS.readFileSync(NodePath.join(vendorDir, "openbot-settings.mjs")))
  .digest("hex")
  .slice(0, 16);
NodeFS.writeFileSync(embedPath, `/* build ${version} */\n${embedSource}`);

const cssPath = NodePath.join(vendorDir, "openbot-embed.css");
const hostCssPath = NodePath.join(vendorDir, "openbot-embed-host.css");
if (NodeFS.existsSync(cssPath)) {
  const rawCss = NodeFS.readFileSync(cssPath, "utf8");
  const hostBlocks = [];
  let shadowCss = rawCss.replace(/@font-face\s*\{[^}]*\}/g, (block) => {
    hostBlocks.push(block);
    return "";
  });
  shadowCss = shadowCss.replace(/@property\s+[^{]+\{[^}]*\}/g, (block) => {
    hostBlocks.push(block);
    return "";
  });
  // Rewrite :root selectors so OpenBot CSS tokens apply to the Shadow DOM host.
  shadowCss = shadowCss
    .replace(/:root\[([^\]]+)\]/g, ":host([$1])")
    .replace(/:root:host\b/g, ":host")
    .replace(/:root,:host\b/g, ":host")
    .replace(/:host,:root\b/g, ":host")
    .replace(/:root\b/g, ":host")
    .replace(/html,\s*body,\s*#root/g, ":host, .openbot-shadow-root");

  const baseHostCss = [
    ":host { display: block; width: 100%; height: 100%; position: relative; }",
    ".openbot-shadow-root { width: 100%; height: 100%; position: relative; display: flex; flex-direction: column; overflow: hidden; }",
    "#openbot-embed-root { width: 100%; height: 100%; position: relative; display: flex; flex-direction: column; min-height: 0; }",
    ".openbot-embed-root { width: 100%; height: 100%; position: relative; min-height: 0; }",
    ".openbot-embed-root .account-login-screen { position: relative; inset: auto; min-height: 100%; width: 100%; }",
  ].join("\n");

  NodeFS.writeFileSync(hostCssPath, `${hostBlocks.join("\n")}\n`);
  NodeFS.writeFileSync(cssPath, `${baseHostCss}\n${shadowCss}`);
  console.log(
    `Shadow CSS processed: ${hostBlocks.length} host rules extracted, ${(shadowCss.length / 1024).toFixed(0)} KB shadow CSS`,
  );
} else {
  console.warn("Warning: openbot-embed.css missing after build");
}

console.log("OpenBot embed built:", embedPath);
