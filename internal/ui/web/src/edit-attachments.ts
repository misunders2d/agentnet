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
  filesChanged: boolean;
  items: EditDraftItem[];
  hiddenKept: HiddenEditFile[];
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

export function editChangeSignature(control: T.ControlAction, edit?: EditSubmission): string {
  if (!edit?.filesChanged) return control.text || "";
  const parts = edit.items.map((it) => it.kind === "keep" ? "k:" + it.keepIndex : "n:" + it.name + ":" + it.size + ":" + it.file.lastModified);
  return JSON.stringify([control.text || "", parts]);
}

export interface OptimisticEditFiles {
  attachments?: T.FileView[];
  files?: T.FileView[];
  blobs: (Blob | undefined)[];
  sourceIndex: (number | undefined)[];
  expectedNames: string[];
}

export function buildOptimisticEditFiles(m: Message, edit: EditSubmission, text: string): OptimisticEditFiles {
  const links = edit.hiddenKept.length ? youtubeLinks(text) : undefined;
  const keptHidden = edit.hiddenKept.filter((h) => {
    const yt = youtubePreviewID(h.name);
    return !!yt && !!links?.has(yt);
  });
  const blobs: (Blob | undefined)[] = [];
  const sourceIndex: (number | undefined)[] = [];
  const expectedNames: string[] = [];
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
    expectedNames.push(it.name);
    idx++;
  }
  for (const h of keptHidden) {
    rows.push({ index: idx, name: h.name, size: h.size, openable: !!h.openable, availability: h.availability, note: h.note });
    blobs.push(undefined);
    sourceIndex.push(h.index);
    expectedNames.push(h.name);
    idx++;
  }
  if (isThread(m)) {
    return { files: rows, blobs, sourceIndex, expectedNames };
  }
  return { attachments: rows, blobs, sourceIndex, expectedNames };
}

export async function sendEditWithAttachments(
  host: Host,
  calls: Api,
  control: T.ControlAction,
  edit?: EditSubmission,
): Promise<{ note: string }> {
  if (!edit?.filesChanged) {
    return calls.edit(edit ? { ...control, base_rev: edit.baseRev } : control);
  }
  const stagedIds: string[] = [];
  try {
    const slots: T.EditAttachment[] = [];
    for (const it of edit.items) {
      if (it.kind === "keep") {
        slots.push({ keep: it.keepIndex });
      } else {
        const staged = await host.stage(it.file);
        if (typeof staged === "string") stagedIds.push(staged);
        slots.push({ file: staged as string });
      }
    }
    const links = edit.hiddenKept.length ? youtubeLinks(control.text || "") : undefined;
    for (const h of edit.hiddenKept) {
      const yt = youtubePreviewID(h.name);
      if (yt && links?.has(yt)) slots.push({ keep: h.index });
    }
    return await calls.edit({ ...control, files: slots, base_rev: edit.baseRev });
  } catch (err) {
    if (stagedIds.length) void calls.discard(stagedIds).catch(() => {});
    throw err;
  }
}

// Retained in-progress attachment drafts keyed by editDraftKey (File objects
// cannot be serialized into sessionStorage alongside retained text).
const retainedDraftFiles = new Map<string, EditDraftItem[]>();
const MAX_RETAINED_DRAFTS = 24;

export function getRetainedEditFiles(key: string): EditDraftItem[] | undefined {
  return retainedDraftFiles.get(key);
}

export function setRetainedEditFiles(key: string, items: EditDraftItem[]) {
  retainedDraftFiles.delete(key);
  retainedDraftFiles.set(key, items);
  while (retainedDraftFiles.size > MAX_RETAINED_DRAFTS) {
    const oldest = retainedDraftFiles.keys().next().value;
    if (oldest !== undefined) retainedDraftFiles.delete(oldest);
  }
}

export function discardRetainedEditFiles(key: string) {
  retainedDraftFiles.delete(key);
}
