import * as Schema from "effect/Schema";
import type { DragEvent } from "react";

export const Shortcuts = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    // Dashboard pages have no agent.
    agentId: Schema.NullOr(Schema.String),
  }),
);
export type Shortcut = (typeof Shortcuts.Type)[number];
export const emptyShortcuts: readonly Shortcut[] = [];
export const shortcutKey = (item: Shortcut) => JSON.stringify([item.agentId, item.id]);

const mime = "application/x-openbot-shortcut";
let drag: { host: string; item: Shortcut } | null = null;

export function shortcutDrag(host: string | null, item: Shortcut) {
  return {
    draggable: Boolean(host),
    onDragStart(event: DragEvent) {
      if (!host) return;
      drag = { host, item };
      event.dataTransfer.effectAllowed = "copy";
      event.dataTransfer.setData(mime, item.id);
    },
    onDragEnd() {
      drag = null;
    },
  };
}

export function draggedShortcut(host: string | null, transfer: DataTransfer) {
  return drag && drag.host === host && transfer.types.includes(mime) ? drag.item : null;
}
