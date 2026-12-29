/// <reference path="../t3.d.ts" />
/** T3 Code's threads for the author's `@` list and links, from what t3-forge gives a mod. */
import type { EnvironmentId } from "@t3tools/contracts";
import { useEffect, useSyncExternalStore } from "react";

let threads: readonly T3ListedThread[] = [], shells: readonly any[] = [], machines: readonly { environmentId: EnvironmentId; label: string }[] = [], here: EnvironmentId | null = null, readAt = 0;
const listeners = new Set<() => void>(), subscribe = (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); };

export async function readThreads() {
  if (Date.now() - readAt < 2000) return;
  readAt = Date.now();
  threads = await t3.threads.list().catch(() => threads);
  // A folder is only known for threads on this computer.
  here = (threads.find((thread) => thread.folder !== null || thread.projectFolder !== null)?.environmentId ?? threads[0]?.environmentId ?? null) as EnvironmentId | null;
  machines = [...new Map(threads.map((thread) => [thread.environmentId, thread.device])).entries()].map(([environmentId, label]) => ({ environmentId: environmentId as EnvironmentId, label }));
  shells = threads.map((thread) => ({
    environmentId: thread.environmentId, id: thread.threadId, title: thread.title, archivedAt: null, updatedAt: thread.activeAt, createdAt: thread.createdAt,
    lineage: { parentThreadId: thread.parent, relationshipToParent: thread.parent === null ? null : "subagent", rootThreadId: thread.threadId }, handoff: null, delegatedFrom: null,
  }));
  for (const listener of listeners) listener();
}
export function useVisibleThreadShells(enabled = true) {
  useEffect(() => { if (enabled) void readThreads(); }, [enabled]);
  const all = useSyncExternalStore(subscribe, () => shells);
  return enabled ? all : [];
}
export function usePrimaryEnvironmentId() {
  useEffect(() => void readThreads(), []);
  return useSyncExternalStore(subscribe, () => here);
}
export const useEnvironmentIdentities = () => useSyncExternalStore(subscribe, () => machines);
export const titleOf = (environmentId: string, threadId: string) => threads.find((thread) => thread.environmentId === environmentId && thread.threadId === threadId)?.title ?? null;
/** The author asks T3 Code's server for older settled threads. A mod has those T3 Code has loaded. */
export const useThreadSearch = () => ({ matches: [], query: "", isPending: false, isSettled: true, failed: false });
export { useDebouncedValue } from "~/state/queries";
