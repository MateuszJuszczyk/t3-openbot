import { createContext, useContext } from "react";

import type { OpenBotSnapshot } from "./openbot-api.types";

export interface OpenBotPreviewFile {
  readonly path: string;
  readonly line: number | undefined;
  readonly requestId: number;
}

export interface OpenBotFilePreviewContextValue {
  readonly activeFile: OpenBotPreviewFile | null;
  readonly openFile: (path: string, line?: number) => void;
  readonly closeFile: () => void;
}

export const OpenBotFilePreviewContext = createContext<OpenBotFilePreviewContextValue | null>(null);

export function useOpenBotFilePreview(): OpenBotFilePreviewContextValue | null {
  return useContext(OpenBotFilePreviewContext);
}

/**
 * Only enable local file preview when the connected OpenBot host is not marked as hosted/remote.
 * File paths printed by hosted/remote agents belong to another machine.
 */
export function isLocalOpenBotHost(snapshot: OpenBotSnapshot): boolean {
  if (!snapshot.activeHostId) return false;
  const activeHost = snapshot.hosts.find((host) => host.hostId === snapshot.activeHostId);
  if (!activeHost) return false;
  return activeHost.hosted !== true;
}

export interface SplitPreviewPath {
  readonly cwd: string;
  readonly relativePath: string;
  readonly fileName: string;
}

const WINDOWS_DRIVE_ROOT_RE = /^[A-Za-z]:[\\/]$/;
const WINDOWS_ABS_RE = /^[A-Za-z]:[\\/]/;
const UNC_PREFIX_RE = /^(\\\\[^\\]+\\[^\\]+)[\\/]?(.*)$/;

/**
 * Splits an absolute local path into a directory (`cwd`) and filename (`relativePath`)
 * so T3's `FilePreviewPanel` can scope `draft-workspace-file` reads without a real thread.
 */
export function splitOpenBotPreviewPath(rawPath: string): SplitPreviewPath | null {
  const normalizedInput = rawPath.trim();
  if (!normalizedInput) return null;

  // Windows UNC path: \\server\share\dir\file.ext
  const uncMatch = UNC_PREFIX_RE.exec(normalizedInput);
  if (uncMatch) {
    const shareRoot = uncMatch[1]!;
    const rest = (uncMatch[2] ?? "").replaceAll("/", "\\").replace(/\\+$/, "");
    if (!rest) return null;
    const lastSep = rest.lastIndexOf("\\");
    if (lastSep === -1) {
      return { cwd: shareRoot, relativePath: rest, fileName: rest };
    }
    const dir = rest.slice(0, lastSep);
    const fileName = rest.slice(lastSep + 1);
    if (!fileName) return null;
    return { cwd: `${shareRoot}\\${dir}`, relativePath: fileName, fileName };
  }

  // Windows drive path: C:\dir\file.ext or C:/dir/file.ext
  if (WINDOWS_ABS_RE.test(normalizedInput)) {
    const unified = normalizedInput.replaceAll("/", "\\").replace(/\\+$/, "");
    if (WINDOWS_DRIVE_ROOT_RE.test(`${unified}\\`) || /^[A-Za-z]:$/.test(unified)) {
      return null;
    }
    const lastSep = unified.lastIndexOf("\\");
    if (lastSep === -1) return null;
    const fileName = unified.slice(lastSep + 1);
    if (!fileName) return null;
    const rawDir = unified.slice(0, lastSep);
    const cwd = /^[A-Za-z]:$/.test(rawDir) ? `${rawDir}\\` : rawDir;
    return { cwd, relativePath: fileName, fileName };
  }

  // POSIX path: /dir/file.ext or /file.ext
  if (normalizedInput.startsWith("/")) {
    const trimmed = normalizedInput.replace(/\/+$/, "");
    if (!trimmed) return null;
    const lastSep = trimmed.lastIndexOf("/");
    const fileName = trimmed.slice(lastSep + 1);
    if (!fileName) return null;
    const cwd = lastSep === 0 ? "/" : trimmed.slice(0, lastSep);
    return { cwd, relativePath: fileName, fileName };
  }

  return null;
}

/**
 * Resolves a path emitted by `FilePreviewPanel` (absolute or relative to `cwd`)
 * back into an absolute path for the OpenBot preview pane.
 */
export function resolveOpenBotPreviewPath(cwd: string, nextPath: string): string {
  const trimmed = nextPath.trim();
  if (!trimmed) return cwd;
  if (WINDOWS_ABS_RE.test(trimmed) || UNC_PREFIX_RE.test(trimmed) || trimmed.startsWith("/")) {
    return trimmed;
  }
  const useBackslash = WINDOWS_ABS_RE.test(cwd) || UNC_PREFIX_RE.test(cwd);
  const sep = useBackslash ? "\\" : "/";
  const cleanedCwd =
    cwd === "/" || WINDOWS_DRIVE_ROOT_RE.test(cwd) ? cwd : cwd.replace(/[\\/]+$/, "");
  const cleanedNext = trimmed.replace(/^[\\/]+/, "").replaceAll(useBackslash ? "/" : "\\", sep);
  return cleanedCwd.endsWith(sep)
    ? `${cleanedCwd}${cleanedNext}`
    : `${cleanedCwd}${sep}${cleanedNext}`;
}
