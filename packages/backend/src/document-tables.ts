import type { MaterialPart, SourceReading } from "@knowledge/contracts";

type Row = Pick<SourceReading, "role" | "cells" | "marks">;
export const divider = { method: "text", role: "annotation", marks: "Column alignment only" } as const;
export const isColumnDivider = (r?: SourceReading) =>
  r?.method === "text" && r.role === divider.role && r.marks === divider.marks;

// Keep the full original line as the quotation. Cell boundaries are
// additional reading information, including explicitly empty positions.
function cells(line: string) {
  if (line.length > 1800 || !line.includes("|") || /^(?: {4}| *\t| {0,3}(?:>|#{1,6}\s))/u.test(line)) return;
  const text = line.trim(), values: string[] = [];
  let value = "", code = 0, trailing = false;
  for (let i = text.startsWith("|") ? 1 : 0; i < text.length; i++) {
    const c = text[i]!;
    trailing = false;
    if (c === "\\" && /[\\|`]/u.test(text[i + 1] ?? "")) {
      value += text[++i];
    } else if (c === "`") {
      const start = i;
      while (text[i + 1] === "`") i++;
      const run = text.slice(start, i + 1);
      code = code === run.length ? 0 : code || run.length;
      value += run;
    } else if (c === "|" && !code) {
      values.push(value.trim());
      value = "";
      trailing = true;
    } else value += c;
  }
  if (!trailing) values.push(value.trim());
  if (code || values.length < 2 || values.length > 64 || values.some(s => s.length > 1200)) return;
  return values;
}

// The imported cells describe the original line. Never copy them over
// a learner's correction, even if some of those values still occur in it.
export function displayCells({ text, reading, correction }: MaterialPart) {
  const original = reading?.cells;
  if (!correction || !original) return original;
  if (reading.method !== "text" || reading.role !== "row" || /[\r\n]/u.test(correction) ||
      correction.length > 1800) return;
  const values = text.includes("|") ? cells(correction) :
    text.includes("\t") && !/["|]/u.test(correction) ? correction.split("\t").map(s => s.trim()) : undefined;
  if (values?.length === original.length && values.every(value => correction.includes(value))) return values;
}

// A spreadsheet pasted as plain text has tabs but no alignment row.
// Require distinct headings, equal widths and a repeated measurement
// column. Leave ambiguous indentation, quoted fields and ragged blocks alone.
function measurements(lines: string[], start: number) {
  if (!lines[start]!.includes("\t") || lines[start - 1]?.includes("\t")) return;
  const rows: string[][] = [];
  for (let i = start; lines[i]?.includes("\t"); i++) {
    const line = lines[i]!;
    if (!line.trim() || line.length > 1800 || /["|]|^ {4}|^ {0,3}(?:[#>]|[-*+]\s)/u.test(line)) return;
    const values = line.split("\t").map(s => s.trim());
    if (values.length > 64 || values.some(s => s.length > 1200) || (rows.length && values.length !== rows[0]!.length)) return;
    rows.push(values);
  }
  if (rows.length < 3 || lines[start + rows.length]?.trim()) return;
  const [header, ...data] = rows;
  const number = /^[+−-]?(?:\p{Nd}+(?:[.,]\p{Nd}+)?|[.,]\p{Nd}+)(?:[eE][+−-]?\p{Nd}+)?/u;
  if (!header || new Set(header).size !== header.length || header.some(s => s.length > 80 || !/\p{L}/u.test(s) || number.test(s))) return;
  if (header.some((_, column) => {
    const samples = data.map(r => r[column]!).filter(Boolean);
    if (samples.length < 2 || !samples.every(s => number.test(s))) return false;
    return new Set(samples.map(s => s.replace(number, "").trim())).size === 1;
  })) return rows;
}

/** Recognize explicit tables in files and pasted notes. A line containing
 * pipes, a list of alternatives or a code sample is insufficient. */
export function textTableRows(lines: string[]) {
  const rows = new Map<number, Row>();
  const rule = (values: string[]) => values.every(s => /^:?-{3,}:?$/u.test(s));
  let fence = "";
  for (const [i, line] of lines.entries()) {
    const marker = /^ {0,3}(`{3,}|~{3,})/u.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = "";
      continue;
    }
    if (marker) { fence = marker; continue; }
    const pasted = measurements(lines, i);
    if (pasted) {
      pasted.forEach((data, j) => rows.set(i + j, { role: j ? "row" : "table", cells: data }));
      continue;
    }
    if (!lines[i + 1]?.includes("---")) continue;
    const header = cells(line), alignment = cells(lines[i + 1]!);
    if (!header?.some(Boolean) || !alignment || alignment.length !== header.length || !rule(alignment) || rule(header)) continue;
    // A malformed trailing row must not leave a complete-looking prefix.
    const body: string[][] = [];
    for (let j = i + 2; lines[j]?.includes("|"); j++) {
      const data = cells(lines[j]!);
      if (!data || data.length !== header.length || rule(data)) { body.length = 0; break; }
      body.push(data);
    }
    if (!body.length) continue;
    rows.set(i, { role: "table", cells: header });
    rows.set(i + 1, divider);
    body.forEach((data, j) => rows.set(i + 2 + j, { role: data.some(Boolean) ? "row" : "blank", cells: data }));
  }
  return rows;
}
