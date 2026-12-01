// The PDF engine: pdf.js (pdfjs-dist), loaded only when a PDF is opened
// (Message.files.pdf.tsx imports this module lazily, so it is its own file in
// the package's m/chunks/). Its worker and its two image decoders' JavaScript
// fallbacks ship in m/pdf/ (build.sh); assets is that directory's URL.
//
// Pages are drawn onto canvases only: no annotation layer, no forms, no XFA
// and no scripting (pdf.js runs a PDF's JavaScript only through its separate
// scripting sandbox, which is not bundled). pdf.js 6 no longer has an eval
// path (its isEvalSupported option is gone); the page's CSP allows no eval in
// the page or the worker either. WebAssembly is off: the CSP has no
// wasm-unsafe-eval and packages serve no .wasm, so JPEG 2000 and JBIG2 images
// use pdf.js's own JavaScript decoders.
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from "pdfjs-dist";

export type { PDFDocumentProxy };

export interface OpenedPdf { doc: Promise<PDFDocumentProxy>; destroy: () => Promise<void> }

export function openPdf(data: Uint8Array, assets: string): OpenedPdf {
  GlobalWorkerOptions.workerSrc = assets + "pdf.worker.min.mjs";
  const task = getDocument({
    data: data.slice(), // pdf.js hands its copy to the worker
    useWasm: false,
    wasmUrl: assets,
    enableXfa: false,
    stopAtErrors: false,
  });
  return { doc: task.promise, destroy: () => task.destroy() };
}
