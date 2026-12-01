// CSV attachments preview as a table. parseCsv reads RFC 4180: fields split
// by commas, records by CRLF or LF; a quoted field may hold commas, line
// breaks and doubled quotes. It stops after maxRows records and keeps at most
// maxColumns fields of each, saying when it cut. Text that breaks the format
// (an unterminated quote, a quote inside an unquoted field, text after a
// closing quote) throws: the preview then shows the raw text instead.
export const CSV_PREVIEW_LIMIT = 8 * 1024 * 1024;
export const CSV_ROWS = 500; // rows under the header row
export const CSV_COLUMNS = 50;
export const csvName = /\.csv$/i;

export interface CsvTable { rows: string[][]; moreRows: boolean; moreColumns: boolean; columns: number }

export function parseCsv(text: string, maxRows = CSV_ROWS + 1, maxColumns = CSV_COLUMNS): CsvTable {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false, i = 0, moreColumns = false, columns = 0;
  const n = text.length;
  if (text.charCodeAt(0) === 0xfeff) i = 1;
  const endField = () => {
    if (row.length < maxColumns) row.push(field); else moreColumns = true;
    field = ""; quoted = false;
  };
  const endRow = () => {
    endField();
    columns = Math.max(columns, row.length);
    rows.push(row);
    row = [];
  };
  while (i < n) {
    if (rows.length === maxRows) return { rows, moreRows: true, moreColumns, columns };
    const c = text[i];
    if (c === ",") { endField(); i++; if (i === n) endRow(); continue; }
    if (c === "\r" || c === "\n") {
      endRow();
      i += c === "\r" && text[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    if (quoted) throw new Error("Text follows a closing quote (row " + (rows.length + 1) + ").");
    if (c === '"' && field === "") {
      // A quoted field: up to the closing quote; "" inside is one quote.
      let j = i + 1;
      for (;;) {
        const q = text.indexOf('"', j);
        if (q < 0) throw new Error("A quoted field is not closed (row " + (rows.length + 1) + ").");
        field += text.slice(j, q);
        if (text[q + 1] === '"') { field += '"'; j = q + 2; continue; }
        i = q + 1;
        break;
      }
      quoted = true;
      if (i === n) endRow();
      continue;
    }
    const stop = nextSpecial(text, i);
    const chunk = text.slice(i, stop);
    if (chunk.includes('"')) throw new Error("A quote appears inside an unquoted field (row " + (rows.length + 1) + ").");
    field += chunk;
    i = stop;
    if (i === n) endRow();
  }
  return { rows, moreRows: false, moreColumns, columns };
}

function nextSpecial(text: string, from: number): number {
  for (let k = from; k < text.length; k++) {
    const c = text.charCodeAt(k);
    if (c === 44 || c === 10 || c === 13) return k; // , \n \r
  }
  return text.length;
}

export type CsvPreview = { table: CsvTable } | { raw: string; problem: string; cut: boolean };
export const CSV_RAW_LIMIT = 256 * 1024;

/** csvPreview decodes a CSV file for its preview. Bytes that are too large,
 *  not UTF-8 or binary throw (Download stays); text that is not valid CSV
 *  comes back raw, with the reason. */
export function csvPreview(bytes: Uint8Array): CsvPreview {
  if (bytes.byteLength > CSV_PREVIEW_LIMIT) throw new Error("This CSV file is too large to preview (over 8 MiB). Use Download.");
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new Error("This file is not UTF-8 text. Use Download."); }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) throw new Error("This file contains binary data. Use Download.");
  try { return { table: parseCsv(text) }; }
  catch (e) {
    const cut = text.length > CSV_RAW_LIMIT;
    return { raw: cut ? text.slice(0, CSV_RAW_LIMIT) : text, problem: (e as Error).message, cut };
  }
}
