/// <reference path="../t3.d.ts" />
/** A link to a T3 Code thread in a message. T3 Code's own one asks T3 Code's server about it. */
import type { EnvironmentId } from "@t3tools/contracts";
import type { ThreadLink } from "@t3tools/shared/threadLinks";
import { MessagesSquareIcon } from "lucide-react";
import { ContextChip, ContextChipLabel } from "~/components/ContextChip";
import { titleOf, usePrimaryEnvironmentId } from "./threads";

export function MarkdownThreadLink({ environmentId, link, label }: { readonly environmentId: EnvironmentId; readonly link: ThreadLink; readonly label?: string | null | undefined }) {
  usePrimaryEnvironmentId();
  const at = link as unknown as { environmentId?: string; threadId: string }, machine = at.environmentId ?? environmentId;
  return (
    <button type="button" className="inline cursor-pointer align-baseline" onClick={() => void t3.threads.open({ environmentId: machine, threadId: at.threadId })}>
      <ContextChip kind="neutral"><MessagesSquareIcon className="size-3.5 shrink-0" /><ContextChipLabel>{titleOf(machine, at.threadId) ?? label ?? at.threadId}</ContextChipLabel></ContextChip>
    </button>
  );
}
