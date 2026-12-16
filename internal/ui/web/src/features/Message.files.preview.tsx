// The viewer a file chip's Preview opens for CSV and PDF files. It opens at
// once, before the bytes are here: a loading line, then the table or pages,
// or a clear reason it can't show the file. Download works throughout: the
// bytes already fetched, or the chip's own download when there are none.
import { useEffect, useState } from "react";
import { IconLoader2 } from "@tabler/icons-react";
import { Sheet } from "../ui/Sheet";
import { Button } from "../ui/Button";
import { size as bytesText } from "../model";
import { errorText } from "../api";
import { CSV_PREVIEW_LIMIT, csvName, csvPreview, type CsvPreview } from "./Message.files.csvparse";
import { CsvView } from "./Message.files.csv";
import { PDF_PREVIEW_LIMIT, PdfView, pdfName, pdfProblem } from "./Message.files.pdf";

export type ViewerKind = "csv" | "pdf";
export const viewerKind = (name: string): ViewerKind | "" => csvName.test(name) ? "csv" : pdfName.test(name) ? "pdf" : "";

type Opened = { url: string; bytes: Uint8Array };
type State = { phase: "loading" } | { phase: "failed"; error: string; url?: string } | { phase: "ready"; url: string; bytes: Uint8Array; csv?: CsvPreview };

export function FilePreview({ kind, name, size, cacheKey, load, onDownload, onClose }: {
  kind: ViewerKind; name: string; size: number; cacheKey?: string; load: () => Promise<Opened>;
  onDownload: (url?: string) => void; onClose: () => void;
}) {
  const [open, setOpen] = useState(true);
  const limit = kind === "pdf" ? PDF_PREVIEW_LIMIT : CSV_PREVIEW_LIMIT;
  const tooLarge = (kind === "pdf" ? "This PDF" : "This CSV file") + " is too large to preview (over " + limit / 1024 / 1024 + " MiB). Use Download.";
  const [state, setState] = useState<State>(() => size > limit ? { phase: "failed", error: tooLarge } : { phase: "loading" });
  useEffect(() => {
    if (size > limit) { setState({ phase: "failed", error: tooLarge }); return; }
    setState({ phase: "loading" });
    let alive = true;
    load().then(({ url, bytes }) => {
      if (!alive) return;
      if (kind === "pdf") {
        const problem = pdfProblem(bytes);
        setState(problem ? { phase: "failed", error: problem, url } : { phase: "ready", url, bytes });
        return;
      }
      try { setState({ phase: "ready", url, bytes, csv: csvPreview(bytes) }); }
      catch (e) { setState({ phase: "failed", error: errorText(e), url }); }
    }, e => { if (alive) setState({ phase: "failed", error: "Couldn’t open " + name + ": " + errorText(e) }); });
    return () => { alive = false; };
  }, [cacheKey, kind, name, size]);
  const url = state.phase === "loading" ? undefined : state.url;
  return (
    <Sheet open={open} onOpenChange={next => { if (!next) { setOpen(false); onClose(); } }} title={name} wide
      description={bytesText(size)}
      footer={<Button variant="act" onClick={() => onDownload(url)}>Download</Button>}>
      <div data-file-viewer={kind} data-phase={state.phase}>
        {state.phase === "loading" && <p role="status" className="flex items-center gap-2 py-6 text-[14px] text-text-2"><IconLoader2 size={18} className="animate-spin motion-reduce:animate-none" />Opening {name}…</p>}
        {state.phase === "failed" && <p role="alert" className="rounded-xl bg-sunken p-3 text-[14px] text-text-2">{state.error}</p>}
        {state.phase === "ready" && (state.csv ? <CsvView preview={state.csv} /> : <PdfView bytes={state.bytes} name={name} />)}
      </div>
    </Sheet>
  );
}
