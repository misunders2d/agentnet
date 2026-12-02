// A CSV attachment's preview: a table of its first rows, the first row as its
// header, as Slack's file viewer shows a CSV. Cells are text, never markup.
// When the text is not valid CSV, the raw text with the reason.
import { CSV_COLUMNS, CSV_RAW_LIMIT, type CsvPreview } from "./Message.files.csvparse";

export function CsvView({ preview }: { preview: CsvPreview }) {
  if ("raw" in preview) return (
    <div className="space-y-2">
      <p role="status" className="rounded-xl bg-sunken p-3 text-[14px] text-text-2">
        Couldn’t read this file as a table. {preview.problem} Showing its text{preview.cut ? ", the first " + CSV_RAW_LIMIT / 1024 + " KiB" : ""}.
      </p>
      <pre data-csv-raw="" className="whitespace-pre-wrap break-words text-[14px] [overflow-wrap:anywhere]">{preview.raw}</pre>
    </div>);
  const { rows, moreRows, moreColumns, columns } = preview.table;
  if (!rows.length) return <p role="status" className="text-[14px] text-text-2">This CSV file is empty.</p>;
  const cells = (row: string[]) => Array.from({ length: columns }, (_, i) => row[i] ?? "");
  const [head, ...body] = rows;
  return (
    <div className="space-y-2">
      <p role="status" className="text-[13px] text-muted tnum">
        {moreRows ? "Showing the first " + body.length + " rows." : body.length === 1 ? "1 row." : body.length + " rows."}
        {moreColumns && " Showing the first " + CSV_COLUMNS + " columns."}
        {(moreRows || moreColumns) && " Download for the whole file."}
      </p>
      <div className="max-h-[60dvh] overflow-auto rounded-xl border border-outline/25">
        <table data-csv-table="" className="min-w-full border-collapse text-left text-[13px]">
          <thead className="sticky top-0 bg-sunken">
            <tr>{cells(head).map((c, i) => <th key={i} scope="col" className="whitespace-pre border-b border-outline/25 px-2.5 py-1.5 font-semibold">{c}</th>)}</tr>
          </thead>
          <tbody>
            {body.map((row, r) => <tr key={r} className="even:bg-surface/60">
              {cells(row).map((c, i) => <td key={i} className="max-w-[24rem] whitespace-pre-wrap border-b border-outline/15 px-2.5 py-1 align-top [overflow-wrap:anywhere]">{c}</td>)}
            </tr>)}
          </tbody>
        </table>
      </div>
    </div>
  );
}
