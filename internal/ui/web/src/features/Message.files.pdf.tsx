// PDF attachments open in the app, as in Slack's file viewer: every page
// drawn onto a canvas, scrolled top to bottom, with the page count, zoom
// (fit to width, smaller, larger) and Download. pdf.js loads only when a PDF
// is opened (Message.files.pdfjs.ts, a lazy module of its own); nothing of it
// is in the entry module. A page renders once it nears the screen and its
// canvas is released once it is far from it.
//
// A PDF runs nothing: no scripts, no forms, no annotation layer. Its web
// links become plain links over the page (http, https and mailto only, as
// Markdown allows) that open only when clicked, in a new window: the system
// browser in the desktop app, as every other link.
import { useEffect, useRef, useState } from "react";
import { IconZoomIn, IconZoomOut, IconArrowsHorizontal, IconLoader2 } from "@tabler/icons-react";
import { Button, IconButton } from "../ui/Button";
import type { OpenedPdf, PDFDocumentProxy } from "./Message.files.pdfjs";

export const PDF_PREVIEW_LIMIT = 16 * 1024 * 1024; // as videos that play here (INLINE_VIDEO_LIMIT)
export const pdfName = /\.pdf$/i;
// The package's m/pdf/ (build.sh), next to the entry module this file is part of.
const pdfAssets = new URL("m/pdf/", import.meta.url).href;
const safeLink = /^(https?:\/\/|mailto:)/i;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
// A canvas over this many pixels is drawn at a lower resolution (iOS and
// Android WebViews refuse larger canvases; memory stays bounded).
const MAX_CANVAS_PIXELS = 16 * 1024 * 1024;

/** pdfProblem says why these bytes cannot be shown as a PDF, or "". */
export function pdfProblem(bytes: Uint8Array): string {
  if (bytes.byteLength > PDF_PREVIEW_LIMIT) return "This PDF is too large to preview (over 16 MiB). Use Download.";
  // %PDF- within the first KiB, as pdf.js and other readers accept.
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
  if (!head.includes("%PDF-")) return "This file is not a PDF. Use Download.";
  return "";
}

function pdfError(e: unknown): string {
  const name = (e as { name?: string })?.name;
  if (name === "PasswordException") return "This PDF is protected with a password. Use Download.";
  if (name === "InvalidPDFException") return "This PDF is damaged or not a PDF. Use Download.";
  return "This PDF can’t be shown here. Use Download.";
}

type Size = { w: number; h: number };

export function PdfView({ bytes, name }: { bytes: Uint8Array; name: string }) {
  const [doc, setDoc] = useState<{ pdf: PDFDocumentProxy; first: Size } | null>(null);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true, opened: OpenedPdf | null = null;
    setDoc(null); setError("");
    import("./Message.files.pdfjs").then(async ({ openPdf }) => {
      if (!alive) return;
      opened = openPdf(bytes, pdfAssets);
      const pdf = await opened.doc;
      const page = await pdf.getPage(1);
      const vp = page.getViewport({ scale: 1 });
      if (!alive) return;
      setDoc({ pdf, first: { w: vp.width, h: vp.height } });
    }).catch(e => { if (alive) setError(pdfError(e)); });
    return () => { alive = false; void opened?.destroy(); };
  }, [bytes]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [!!doc]);
  if (error) return <p role="alert" className="rounded-xl bg-sunken p-3 text-[14px] text-text-2">{error}</p>;
  if (!doc) return <p role="status" className="flex items-center gap-2 py-6 text-[14px] text-text-2"><IconLoader2 size={18} className="animate-spin motion-reduce:animate-none" />Opening {name}…</p>;
  const at = ZOOMS.indexOf(zoom);
  const pages = doc.pdf.numPages;
  return (
    <div className="space-y-2" data-pdf-pages={pages}>
      <div role="toolbar" aria-label="PDF view" className="sticky top-0 z-10 flex flex-wrap items-center gap-1.5 bg-canvas py-1">
        <span className="mr-auto text-[13px] text-muted tnum">{pages === 1 ? "1 page" : pages + " pages"}</span>
        <IconButton label="Zoom out" disabled={at <= 0} onClick={() => setZoom(ZOOMS[Math.max(0, at - 1)])}><IconZoomOut size={20} /></IconButton>
        <Button size="sm" aria-pressed={zoom === 1} onClick={() => setZoom(1)} icon={<IconArrowsHorizontal size={18} />}>Fit width</Button>
        <IconButton label="Zoom in" disabled={at >= ZOOMS.length - 1} onClick={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, at + 1)])}><IconZoomIn size={20} /></IconButton>
        <span className="w-12 text-right text-[13px] text-muted tnum" aria-live="polite">{Math.round(zoom * 100)}%</span>
      </div>
      <div ref={box} className="overflow-x-auto">
        <div className="flex w-max min-w-full flex-col items-center gap-3">
          {width > 0 && Array.from({ length: pages }, (_, i) => <PdfPage key={i} pdf={doc.pdf} number={i + 1} guess={doc.first} width={width} zoom={zoom} />)}
        </div>
      </div>
    </div>
  );
}

type Link = { url: string; x: number; y: number; w: number; h: number }; // at scale 1

function PdfPage({ pdf, number, guess, width, zoom }: { pdf: PDFDocumentProxy; number: number; guess: Size; width: number; zoom: number }) {
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  const [size, setSize] = useState<Size | null>(null);
  const [links, setLinks] = useState<Link[]>([]);
  const [drawn, setDrawn] = useState(false);
  const [failed, setFailed] = useState(false);
  const s = size || guess;
  const scale = width / s.w * zoom;
  // A page is drawn while within about a screen of view and let go once
  // further away, so a long PDF holds only the canvases near the screen.
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    // The margin counts from the viewer's own scrolling box (a margin on the
    // window would be clipped by it).
    let root: HTMLElement | null = el.parentElement;
    while (root && !(root.scrollHeight > root.clientHeight && /auto|scroll/.test(getComputedStyle(root).overflowY))) root = root.parentElement;
    const io = new IntersectionObserver(seen => setNear(seen[seen.length - 1].isIntersecting), { root, rootMargin: "800px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!near) {
      const c = canvas.current;
      if (c && c.width) { c.width = 0; c.height = 0; }
      setDrawn(false);
      return;
    }
    let cancelled = false, task: { cancel: () => void; promise: Promise<void> } | null = null;
    void pdf.getPage(number).then(async page => {
      if (cancelled) return;
      const one = page.getViewport({ scale: 1 });
      if (!size || size.w !== one.width || size.h !== one.height) { setSize({ w: one.width, h: one.height }); return; } // drawn at its own size next
      const vp = page.getViewport({ scale });
      const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_CANVAS_PIXELS / (vp.width * vp.height)));
      const c = canvas.current;
      if (!c) return;
      const draw = document.createElement("canvas");
      draw.width = Math.max(1, Math.floor(vp.width * ratio));
      draw.height = Math.max(1, Math.floor(vp.height * ratio));
      task = page.render({ canvas: draw, viewport: vp, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined });
      await task.promise;
      if (cancelled) return;
      // Swap in the finished drawing at once: the old one stays until then.
      c.width = draw.width; c.height = draw.height;
      c.getContext("2d")?.drawImage(draw, 0, 0);
      setDrawn(true);
      if (!links.length) {
        const found: Link[] = [];
        for (const a of await page.getAnnotations({ intent: "display" })) {
          if (a.subtype !== "Link" || typeof a.url !== "string" || !safeLink.test(a.url) || !Array.isArray(a.rect)) continue;
          const [x1, y1] = one.convertToViewportPoint(a.rect[0], a.rect[1]), [x2, y2] = one.convertToViewportPoint(a.rect[2], a.rect[3]);
          found.push({ url: a.url, x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) });
        }
        if (!cancelled && found.length) setLinks(found);
      }
    }).catch(e => { if (!cancelled && (e as { name?: string })?.name !== "RenderingCancelledException") setFailed(true); });
    return () => { cancelled = true; task?.cancel(); };
  }, [near, scale, size]);
  const w = Math.floor(s.w * scale), h = Math.floor(s.h * scale);
  return (
    <div ref={frame} role="img" aria-label={"Page " + number} data-pdf-page={number} data-drawn={drawn ? "" : undefined}
      className="relative shrink-0 overflow-hidden bg-white shadow-sm ring-1 ring-outline/25" style={{ width: w, height: h }}>
      <canvas ref={canvas} className="block size-full" />
      {!drawn && !failed && <span className="absolute inset-0 grid place-items-center text-muted"><IconLoader2 size={22} className="animate-spin motion-reduce:animate-none" /></span>}
      {failed && <span className="absolute inset-0 grid place-items-center p-3 text-center text-[13px] text-text-2">Page {number} can’t be shown.</span>}
      {links.map((l, i) => <a key={i} href={l.url} target="_blank" rel="noopener noreferrer" title={l.url} aria-label={"Link: " + l.url}
        className="absolute rounded-sm hover:bg-accent/15 focus-visible:outline-2 focus-visible:outline-accent"
        style={{ left: l.x * scale, top: l.y * scale, width: l.w * scale, height: l.h * scale }} />)}
    </div>
  );
}
