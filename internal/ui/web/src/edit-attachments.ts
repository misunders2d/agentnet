// Attachment state, optimistic projection and staging for editing sent messages (MEL-913).
// Reuses the Telegram Web A (f67a408) / tdesktop (5ff61571) edit-media flow:
// existing files stay visible with remove/replace/add controls, optimistic UI
// updates immediately on Save, and a failed save restores the original view
// while keeping both edited text and edited attachments for retry.
import type { Api, T } from "./api";
import type { Host } from "./host";
import type { Message } from "./message-changes";
import { youtubeLinks, youtubePreviewID } from "./youtube";

export type EditDraftItem =
  | { key: string; kind: "keep"; keepIndex: number; name: string; size: number; openable?: boolean; availability?: string; note?: string }
  | { key: string; kind: "new"; file: File; name: string; size: number; replaced?: boolean };

export interface HiddenEditFile {
  index: number;
  name: string;
  size: number;
  openable?: boolean;
  availability?: string;
  note?: string;
}

export interface EditSubmission {
  baseRev: number;
  baseRevisionKey?: string;
  baseVersion?: string;
  baseText?: string;
  filesChanged: boolean;
  items: EditDraftItem[];
  hiddenKept: HiddenEditFile[];
}

// Matches Go envelope.Blank: whitespace, default-ignorable code points, and U+2800.
const blankChars = /[\p{White_Space}\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF0-\uFFF8\u{1BCA0}-\u{1BCA3}\u{1D173}-\u{1D17A}\u{E0000}-\u{E0FFF}]/gu;

export const isBlankEditText = (text?: string): boolean => !(text || "").replace(blankChars, "");

// Explicit keep slots are required both when visible files changed and when a
// caption is cleared while attachments remain (Live.EditMessage refuses blank
// text unless files is explicitly present).
export function needsExplicitEditFiles(controlText: string | undefined, edit?: EditSubmission): boolean {
  if (!edit) return false;
  return edit.filesChanged || (edit.items.length > 0 && isBlankEditText(controlText));
}

let nextKey = 0;
export const nextEditFileKey = () => "ef" + ++nextKey;

const isThread = (m: Message): m is T.Message => "files" in m && !("attachments" in m);

export function messageFilesList(m: Message): T.FileView[] {
  return isThread(m) ? (m.files || []) : ((m as T.DMMessage).attachments || []);
}

export function initialEditAttachments(m: Message): { items: EditDraftItem[]; hiddenKept: HiddenEditFile[] } {
  const raw = messageFilesList(m);
  const hasPreview = raw.some((f) => youtubePreviewID(f.name));
  const originalLinks = hasPreview ? youtubeLinks(m.body || "") : undefined;
  const items: EditDraftItem[] = [];
  const hiddenKept: HiddenEditFile[] = [];
  raw.forEach((f, i) => {
    const index = (f as T.FileView).index ?? i;
    const yt = youtubePreviewID(f.name);
    if (yt && originalLinks?.has(yt)) {
      hiddenKept.push({ index, name: f.name, size: f.size, openable: f.openable, availability: f.availability, note: f.note });
      return;
    }
    items.push({ key: nextEditFileKey(), kind: "keep", keepIndex: index, name: f.name, size: f.size, openable: f.openable, availability: f.availability, note: f.note });
  });
  return { items, hiddenKept };
}

export function attachmentsDiffer(initial: EditDraftItem[], current: EditDraftItem[]): boolean {
  if (initial.length !== current.length) return true;
  for (let i = 0; i < current.length; i++) {
    const a = initial[i], b = current[i];
    if (b.kind !== "keep" || a.kind !== "keep" || a.keepIndex !== b.keepIndex) return true;
  }
  return false;
}

let nextFileId = 0;
const fileIds = new WeakMap<Blob, number>();
const fileIdentity = (f: Blob): number => {
  let id = fileIds.get(f);
  if (id === undefined) {
    id = ++nextFileId;
    fileIds.set(f, id);
  }
  return id;
};

export function editChangeSignature(control: T.ControlAction, edit?: EditSubmission): string {
  if (!needsExplicitEditFiles(control.text, edit) || !edit) {
    return JSON.stringify([control.text || "", edit?.baseRev ?? null, edit?.baseRevisionKey ?? "", edit?.baseVersion ?? ""]);
  }
  const parts = edit.items.map((it) =>
    it.kind === "keep"
      ? "k:" + it.keepIndex
      : "n:" + fileIdentity(it.file) + ":" + it.name + ":" + it.size + ":" + it.file.lastModified
  );
  const hidden = edit.hiddenKept.map((h) => h.index);
  return JSON.stringify([control.text || "", edit.baseRev, edit.baseRevisionKey || "", edit.baseVersion || "", parts, hidden]);
}

export interface OptimisticEditFiles {
  attachments?: T.FileView[];
  files?: T.FileView[];
  blobs: (Blob | undefined)[];
  sourceIndex: (number | undefined)[];
  expectedFiles: { name: string; size: number }[];
}

export function buildOptimisticEditFiles(m: Message, edit: EditSubmission, text: string): OptimisticEditFiles {
  const links = edit.hiddenKept.length ? youtubeLinks(text) : undefined;
  const keptHidden = edit.hiddenKept.filter((h) => {
    const yt = youtubePreviewID(h.name);
    return !!yt && !!links?.has(yt);
  });
  const blobs: (Blob | undefined)[] = [];
  const sourceIndex: (number | undefined)[] = [];
  const expectedFiles: { name: string; size: number }[] = [];
  const rows: T.FileView[] = [];
  let idx = 0;
  for (const it of edit.items) {
    if (it.kind === "keep") {
      rows.push({ index: idx, name: it.name, size: it.size, openable: !!it.openable, availability: it.availability, note: it.note });
      blobs.push(undefined);
      sourceIndex.push(it.keepIndex);
    } else {
      rows.push({ index: idx, name: it.name, size: it.size, openable: false });
      blobs.push(it.file);
      sourceIndex.push(undefined);
    }
    expectedFiles.push({ name: it.name, size: it.size });
    idx++;
  }
  for (const h of keptHidden) {
    rows.push({ index: idx, name: h.name, size: h.size, openable: !!h.openable, availability: h.availability, note: h.note });
    blobs.push(undefined);
    sourceIndex.push(h.index);
    expectedFiles.push({ name: h.name, size: h.size });
    idx++;
  }
  if (isThread(m)) {
    return { files: rows, blobs, sourceIndex, expectedFiles };
  }
  return { attachments: rows, blobs, sourceIndex, expectedFiles };
}

export async function sendEditWithAttachments(
  host: Host,
  calls: Api,
  control: T.ControlAction,
  edit?: EditSubmission,
  isActive?: () => boolean,
): Promise<{ note: string }> {
  if (isActive && !isActive()) throw Error("stale or disconnected workspace");
  const baseFields = edit
    ? { base_rev: edit.baseRev, ...(edit.baseRevisionKey ? { base_revision_key: edit.baseRevisionKey } : {}) }
    : undefined;
  if (!needsExplicitEditFiles(control.text, edit) || !edit) {
    return calls.edit(baseFields ? { ...control, ...baseFields } : control);
  }
  const stagedIds: string[] = [];
  try {
    const slots: T.EditAttachment[] = [];
    for (const it of edit.items) {
      if (isActive && !isActive()) throw Error("stale or disconnected workspace");
      if (it.kind === "keep") {
        slots.push({ keep: it.keepIndex });
      } else {
        const staged = await host.stage(it.file);
        if (typeof staged === "string") stagedIds.push(staged);
        if (isActive && !isActive()) throw Error("stale or disconnected workspace");
        slots.push({ file: staged as string });
      }
    }
    if (isActive && !isActive()) throw Error("stale or disconnected workspace");
    const links = edit.hiddenKept.length ? youtubeLinks(control.text || "") : undefined;
    for (const h of edit.hiddenKept) {
      const yt = youtubePreviewID(h.name);
      if (yt && links?.has(yt)) slots.push({ keep: h.index });
    }
    return await calls.edit({ ...control, files: slots, ...baseFields });
  } catch (err) {
    if (stagedIds.length) void calls.discard(stagedIds).catch(() => {});
    throw err;
  }
}

// Retained in-progress attachment drafts bound to the originating Store and
// workspace/device identity (File objects cannot be serialized alongside
// retained text). No arbitrary eviction cap: entries clear on cancel, confirmed
// save, discard, and Store.stop() (and WeakMap GC when a Store is disposed).
type RetainedEditFilesEntry = { items: EditDraftItem[] };
const retainedDraftFiles = new WeakMap<object, Map<string, RetainedEditFilesEntry>>();

export interface RetainedEditScope {
  host: { workspace: { id: string } };
  get(): { overview: { me?: { address?: string; fingerprint?: string } } | null };
}

const retainedScopeOf = (scope: RetainedEditScope, key: string) => {
  const me = scope.get().overview?.me;
  return JSON.stringify([scope.host.workspace.id, me?.address, me?.fingerprint, key]);
};

export function getRetainedEditFiles(scope: RetainedEditScope, key: string): EditDraftItem[] | undefined {
  return retainedDraftFiles.get(scope)?.get(retainedScopeOf(scope, key))?.items;
}

export function setRetainedEditFiles(scope: RetainedEditScope, key: string, items: EditDraftItem[]) {
  let map = retainedDraftFiles.get(scope);
  if (!map) {
    map = new Map();
    retainedDraftFiles.set(scope, map);
  }
  map.set(retainedScopeOf(scope, key), { items });
}

export function captureRetainedEditFiles(scope: RetainedEditScope, key: string): () => void {
  const map = retainedDraftFiles.get(scope);
  const fullKey = retainedScopeOf(scope, key);
  const submitted = map?.get(fullKey);
  return () => {
    if (map && submitted && map.get(fullKey) === submitted) map.delete(fullKey);
  };
}

export function discardRetainedEditFiles(scope: RetainedEditScope, key: string) {
  retainedDraftFiles.get(scope)?.delete(retainedScopeOf(scope, key));
}

export function clearRetainedEditFiles(scope: RetainedEditScope) {
  retainedDraftFiles.get(scope)?.clear();
  retainedDraftFiles.delete(scope);
}
