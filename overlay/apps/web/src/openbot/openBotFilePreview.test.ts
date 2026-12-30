import { describe, expect, it } from "vite-plus/test";

import {
  isLocalOpenBotHost,
  resolveOpenBotPreviewPath,
  splitOpenBotPreviewPath,
} from "./openBotFilePreview";
import type { OpenBotSnapshot } from "./openbot-api.types";

function makeSnapshot(overrides: Partial<OpenBotSnapshot>): OpenBotSnapshot {
  return {
    status: "ready",
    error: null,
    hosts: [],
    activeHostId: null,
    activeHostName: null,
    capabilities: null,
    agents: [],
    channels: [],
    folders: [],
    models: [],
    ...overrides,
  } as OpenBotSnapshot;
}

describe("isLocalOpenBotHost", () => {
  it("returns true for a host without hosted: true", () => {
    const snapshot = makeSnapshot({
      activeHostId: "local-1",
      hosts: [{ hostId: "local-1", name: "My PC", role: "owner" }],
    });
    expect(isLocalOpenBotHost(snapshot)).toBe(true);
  });

  it("returns false for a hosted/remote host", () => {
    const snapshot = makeSnapshot({
      activeHostId: "cloud-1",
      hosts: [{ hostId: "cloud-1", name: "Cloud", hosted: true, role: "member" }],
    });
    expect(isLocalOpenBotHost(snapshot)).toBe(false);
  });

  it("returns false when no host is active", () => {
    expect(isLocalOpenBotHost(makeSnapshot({}))).toBe(false);
  });
});

describe("splitOpenBotPreviewPath", () => {
  it("splits Windows backslash paths", () => {
    expect(splitOpenBotPreviewPath("C:\\Users\\alice\\notes\\todo.md")).toEqual({
      cwd: "C:\\Users\\alice\\notes",
      relativePath: "todo.md",
      fileName: "todo.md",
    });
  });

  it("splits Windows forward-slash paths", () => {
    expect(splitOpenBotPreviewPath("C:/Users/alice/notes/todo.md")).toEqual({
      cwd: "C:\\Users\\alice\\notes",
      relativePath: "todo.md",
      fileName: "todo.md",
    });
  });

  it("splits Windows drive-root files", () => {
    expect(splitOpenBotPreviewPath("C:\\readme.txt")).toEqual({
      cwd: "C:\\",
      relativePath: "readme.txt",
      fileName: "readme.txt",
    });
  });

  it("splits POSIX paths", () => {
    expect(splitOpenBotPreviewPath("/home/alice/project/src/index.ts")).toEqual({
      cwd: "/home/alice/project/src",
      relativePath: "index.ts",
      fileName: "index.ts",
    });
    expect(splitOpenBotPreviewPath("/tmp.txt")).toEqual({
      cwd: "/",
      relativePath: "tmp.txt",
      fileName: "tmp.txt",
    });
  });

  it("returns null for relative or empty paths", () => {
    expect(splitOpenBotPreviewPath("")).toBeNull();
    expect(splitOpenBotPreviewPath("src/app.ts")).toBeNull();
    expect(splitOpenBotPreviewPath("C:\\")).toBeNull();
  });
});

describe("resolveOpenBotPreviewPath", () => {
  it("joins relative paths using the host separator", () => {
    expect(resolveOpenBotPreviewPath("C:\\Users\\alice\\notes", "sub/a.md")).toBe(
      "C:\\Users\\alice\\notes\\sub\\a.md",
    );
    expect(resolveOpenBotPreviewPath("/home/alice/notes", "sub/a.md")).toBe(
      "/home/alice/notes/sub/a.md",
    );
  });

  it("keeps absolute paths unchanged", () => {
    expect(resolveOpenBotPreviewPath("C:\\Users\\alice", "D:\\other\\b.md")).toBe(
      "D:\\other\\b.md",
    );
  });
});
