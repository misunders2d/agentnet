// Attachment editor inside EditBox (MEL-913): lists current files/images with
// per-item remove and replace, plus multi-file add, enforcing the host's limits.
import { useEffect, useRef, useState } from "react";
import { IconFile, IconPaperclip, IconPhoto, IconRefresh, IconX } from "@tabler/icons-react";
import type { T } from "../api";
import type { EditDraftItem } from "../edit-attachments";
import { useApp } from "../context";
import { bytes } from "./Composer.files";
import { isThreadMsg, type AnyMsg } from "./Message.model";

const imageExt = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i;
const sniffImageType = (b: Uint8Array): string => {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return "";
};

function EditItemThumb({ m, item, stale }: { m: AnyMsg; item: EditDraftItem; stale?: boolean }) {
  const { api } = useApp();
  const [src, setSrc] = useState<string>("");
  const isImg = item.kind === "new" ? (item.file.type.startsWith("image/") || imageExt.test(item.name)) : (item.openable !== false && imageExt.test(item.name));
  const rev = m.revision || 0;
  const revKey = m.revision_key || "";
  const qRev = isThreadMsg(m) ? 0 : m.queued_send?.rev || 0;
  useEffect(() => {
    if (!isImg) { setSrc(""); return; }
    if (item.kind === "new") {
      const u = URL.createObjectURL(item.file);
      setSrc(u);
      return () => URL.revokeObjectURL(u);
    }
    if (stale) return;
    let alive = true, made = "";
    api.file(m.id, item.keepIndex, m.dir).then(({ bytes: raw }) => {
      if (!alive) return;
      const mime = sniffImageType(raw);
      if (!mime) return;
      made = URL.createObjectURL(new Blob([raw as BlobPart], { type: mime }));
      setSrc(made);
    }).catch(() => {});
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [api, isImg, stale, item.kind, item.kind === "new" ? item.file : item.keepIndex, m.id, m.dir, rev, revKey, qRev]);

  if (src) return <img src={src} alt="" className="size-10 shrink-0 rounded-lg bg-sunken object-cover" />;
  return (
    <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-sunken text-text-2" aria-hidden="true">
      {isImg ? <IconPhoto size={18} stroke={1.7} /> : <IconFile size={18} stroke={1.7} />}
    </span>
  );
}

export function EditAttachmentsEditor({
  m,
  items,
  limits,
  limitError,
  stale,
  onRemove,
  onReplace,
  onAdd,
}: {
  m: AnyMsg;
  items: EditDraftItem[];
  limits?: T.FileLimits;
  limitError: string;
  stale?: boolean;
  onRemove: (key: string) => void;
  onReplace: (key: string, file: File) => void;
  onAdd: (files: File[]) => void;
}) {
  const addInput = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const replacingKey = useRef<string | null>(null);
  const canAdd = !!limits && items.length < limits.max_count;

  return (
    <div className="flex flex-col gap-1.5" data-edit-attachments>
      {items.length > 0 && (
        <ul aria-label="Message attachments" className="flex flex-col gap-1.5">
          {items.map((item, idx) => {
            const tooBig = !!limits && item.size > limits.max_file;
            const tag = item.kind === "new" ? (item.replaced ? "Replaced" : "New") : "";
            return (
              <li key={item.key} data-edit-file={idx} data-edit-file-kind={item.kind}
                className="flex min-w-0 items-center gap-2 rounded-xl bg-surface px-2 py-1.5 text-ink stroke">
                <EditItemThumb m={m} item={item} stale={stale} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold leading-snug">{item.name}</p>
                  <p className={"text-[14px] leading-tight tnum " + (tooBig ? "font-semibold text-danger" : "text-muted")}>
                    {bytes(item.size)}{tooBig ? " · too big" : ""}{tag ? " · " + tag : ""}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  {limits && (
                    <button type="button" data-edit-replace={idx} aria-label={"Replace " + item.name} title="Replace file"
                      onClick={() => { replacingKey.current = item.key; replaceInput.current?.click(); }}
                      className="grid size-11 fine-only:size-8 place-items-center rounded-lg text-text-2 hover:bg-sunken hover:text-ink">
                      <IconRefresh size={16} stroke={1.9} />
                    </button>
                  )}
                  <button type="button" data-edit-remove={idx} aria-label={"Remove " + item.name} title="Remove file"
                    onClick={() => onRemove(item.key)}
                    className="grid size-11 fine-only:size-8 place-items-center rounded-lg text-text-2 hover:bg-sunken hover:text-danger">
                    <IconX size={16} stroke={2.1} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {limitError && <p role="alert" data-edit-file-error className="text-[14px] font-semibold text-danger">{limitError}</p>}
      {limits && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" data-edit-add-files aria-label="Add files" disabled={!canAdd}
            onClick={() => addInput.current?.click()}
            className="inline-flex min-h-11 fine-only:min-h-8 items-center gap-1.5 rounded-xl bg-surface px-2.5 text-[14px] font-semibold text-ink stroke hover:bg-sunken disabled:opacity-40">
            <IconPaperclip size={16} stroke={1.9} aria-hidden="true" />
            <span>Add files</span>
          </button>
          <input ref={addInput} type="file" multiple hidden data-edit-add-input aria-label="Choose files to add"
            onChange={(e) => {
              const picked = [...(e.currentTarget.files || [])].filter((f) => f.size > 0);
              e.currentTarget.value = "";
              if (picked.length) onAdd(picked);
            }} />
          <input ref={replaceInput} type="file" hidden data-edit-replace-input aria-label="Choose replacement file"
            onChange={(e) => {
              const picked = e.currentTarget.files?.[0];
              const target = replacingKey.current;
              replacingKey.current = null;
              e.currentTarget.value = "";
              if (picked && picked.size > 0 && target) onReplace(target, picked);
            }} />
        </div>
      )}
    </div>
  );
}
