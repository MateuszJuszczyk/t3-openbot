import { useAtomValue } from "@effect/atom-react";
import { ThreadId, type EditorId, type EnvironmentId } from "@t3tools/contracts";
import { compileResolvedKeybindingsConfig, DEFAULT_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { lazy, Suspense } from "react";

import { Button } from "../components/ui/button";
import { Spinner } from "../components/ui/spinner";
import { DraftId } from "../composerDraftStore";
import { serverEnvironment } from "../state/server";
import {
  type OpenBotPreviewFile,
  resolveOpenBotPreviewPath,
  splitOpenBotPreviewPath,
} from "./openBotFilePreview";

const FilePreviewPanel = lazy(() => import("../components/files/FilePreviewPanel"));

const EMPTY_EDITORS: ReadonlyArray<EditorId> = [];
const PREVIEW_DRAFT_ID = DraftId.make("openbot-file-preview");
const PREVIEW_THREAD_ID = ThreadId.make("openbot-file-preview");
const DEFAULT_RESOLVED_KEYBINDINGS = compileResolvedKeybindingsConfig([...DEFAULT_KEYBINDINGS]);

const noop = () => {};

interface OpenBotFilePreviewPanelProps {
  readonly environmentId: EnvironmentId;
  readonly file: OpenBotPreviewFile;
  readonly onOpenFile: (path: string, line?: number) => void;
  readonly onClose: () => void;
}

export function OpenBotFilePreviewPanel({
  environmentId,
  file,
  onOpenFile,
  onClose,
}: OpenBotFilePreviewPanelProps) {
  const gt = useGT();
  const split = splitOpenBotPreviewPath(file.path);
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const availableEditors = serverConfig?.availableEditors ?? EMPTY_EDITORS;
  const threadRef = { environmentId, threadId: PREVIEW_THREAD_ID };

  if (!split) {
    return null;
  }

  return (
    <aside
      aria-label={gt`File preview`}
      className="flex h-full min-h-0 w-[min(46vw,680px)] min-w-[320px] max-w-[75vw] shrink-0 flex-col border-s border-border bg-background"
    >
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <div className="min-w-0 flex-1 truncate text-xs font-medium">{split.fileName}</div>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Close file preview`}
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <Suspense
          fallback={
            <div className="flex h-full items-center justify-center">
              <Spinner size="sm" />
            </div>
          }
        >
          <FilePreviewPanel
            key={file.path}
            environmentId={environmentId}
            cwd={split.cwd}
            projectName={split.fileName}
            relativePath={split.relativePath}
            threadRef={threadRef}
            composerDraftTarget={PREVIEW_DRAFT_ID}
            keybindings={DEFAULT_RESOLVED_KEYBINDINGS}
            availableEditors={availableEditors}
            openInShortcutEnabled={false}
            revealLine={file.line ?? null}
            revealRequestId={file.requestId}
            onOpenFile={(nextPath) => {
              onOpenFile(resolveOpenBotPreviewPath(split.cwd, nextPath));
            }}
            onNavigateFolder={(relativePath) => {
              if (!relativePath) return;
              onOpenFile(resolveOpenBotPreviewPath(split.cwd, relativePath));
            }}
            folderTrail={undefined}
            onPendingChange={noop}
            selectedFilePending={false}
            workspaceMutationId={null}
          />
        </Suspense>
      </div>
    </aside>
  );
}
