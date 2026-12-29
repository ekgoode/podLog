/** Spreadsheet (CSV) files for downloads. */

type Cell = string | number | boolean | null | undefined;

/**
 * One cell. Text that a spreadsheet would run as a formula (starting with
 * =, +, -, @, tab or return) gets a leading apostrophe, since names and notes
 * are typed by people.
 */
export function csvCell(value: Cell): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "number") return String(value);
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** A whole file: a header row, then the rows. Starts with a BOM so Excel reads accents. */
export function csv(header: string[], rows: Cell[][]): string {
  return "\uFEFF" + [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** A download named `podlog-<pod>-<what>-<date>.csv`. */
export function csvResponse(body: string, podName: string, what: string): Response {
  const slug = podName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "pod";
  const date = new Date().toISOString().slice(0, 10);
  return new Response(body, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="podlog-${slug}-${what}-${date}.csv"`,
      "cache-control": "no-store",
    },
  });
}
