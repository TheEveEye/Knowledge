import type { JSONObject, SourceReading } from "@knowledge/contracts";
import { objectiveText, sourceKey, type ObjectiveInput } from "./objectives-design.js";
import { asJSON } from "./structured.js";
import { teachingText } from "./tutor-material.js";

export type ReadingContext = {
  original: string;
  page: number | null;
  reading: SourceReading | null;
  parent: string | null;
  section: string | null;
  previous: string[] | null;
  children?: string[];
};

const tableCell = teachingText(80);

/** Give the independent reader the structure of the original evidence.
 * The author gets only the forms used by already approved material. Neither
 * context nor the form of a representation creates a new proof key. */
export function attachReadings(input: ObjectiveInput, context: Map<string, ReadingContext>) {
  const witnesses = Map.groupBy([...input.proofs], ([, { ref }]) => sourceKey(ref.sourceID, ref.segmentID));
  // A passage can be cited as both a fragment and a whole row. Key its
  // structure and incoming links to the whole quotation when available.
  // The actual proof order and claim bindings stay untouched.
  for (const [location, matches] of witnesses) {
    if (matches.length < 2) continue;
    const original = context.get(location)?.original;
    const whole = matches.findIndex(([, { ref }]) => objectiveText(ref.quote) === original);
    if (whole > 0) matches.unshift(...matches.splice(whole, 1));
  }
  const referenceOnly: JSONObject = {}, forms = new Map<string, Set<string>>();
  const cellsByLocation = new Map<string, { key: string; cells: string[] }>();
  let budget = Math.min(3_000, 48_000 - Buffer.byteLength(JSON.stringify({ ...input.data, referenceOnly })));
  for (const [location, matches] of witnesses) {
    const source = context.get(location);
    if (!source) continue;
    const { reading: r, page, parent, previous, section } = source;
    const [key, { ref }] = matches[0]!;
    const related = (id: string) => witnesses.get(sourceKey(ref.sourceID, id))?.[0]?.[0];
    const label = r?.parentID ? related(r.parentID) : undefined;
    const links = (r?.links ?? []).flatMap(link => {
      const target = related(link.targetID);
      return target ? [{ target, label: link.label }] : [];
    });
    const form = r?.role === "figure" || r?.links?.length ? "diagram"
      : r?.role === "row" || r?.role === "table" ? "table"
      : r?.role === "equation" || r?.role === "step" ? "calculation" : null;
    if (form && !r?.uncertainty) for (const [, { material }] of matches) {
      const id = input.unitKeys.get(material.id)!;
      if (!forms.has(id)) forms.set(id, new Set());
      forms.get(id)!.add(form);
    }

    // Explicit ancestry wins over proximity, even across a page break.
    // For older fragments without ancestry keep a short local reading aid.
    const quote = objectiveText(ref.quote);
    const lines = previous?.map(objectiveText) ?? [];
    const nearby = lines.find(line => /^[^:：]{1,90}[:：](?:\s|$)/u.test(line)) ?? lines[0];
    const heading = objectiveText(section ?? "");
    const detail = {
      ...((r?.method === "vision" || r?.cells?.length || (r?.method === "layout" && r.marks && quote === source.original)) &&
        { role: r.role, page, region: r.region, turn: r.turn, marks: r.marks, uncertainty: r.uncertainty }),
      ...(label ? { parent: label } : parent ? { parentText: parent } : {}),
      ...(links.length && { links }),
      ...(heading && heading !== quote && heading !== parent && heading.length <= 180 && { heading }),
      ...(nearby && nearby !== quote && nearby !== heading && { nearby }),
    };
    if (!Object.keys(detail).length) continue;
    const samePassage = matches.slice(1).map(([k]) => k);
    const item = { ...detail, ...(samePassage.length && { samePassage }) };
    // A row's flattened quote can lose empty positions or delimiters.
    // Never reveal uncited cells of a partial quotation as new evidence.
    const cells = r?.cells;
    const full = cells?.length && quote === source.original ? { ...item, cells } : item;
    for (const value of full === item ? [item] : [full, item]) {
      const cost = Buffer.byteLength(JSON.stringify({ [key]: value }));
      if (cost > budget) continue;
      referenceOnly[key] = asJSON(value);
      if ("cells" in value && cells?.length && r && !r.uncertainty && !r.marks && !r.links?.length && quote === source.original &&
          (r.method === "text" || quote === objectiveText(cells.join(" | "))) &&
          (r.role === "table" || r.role === "row") && (!r.parentID || parent) &&
          cells.every(c => c && tableCell.parse(c) === c)) {
        cellsByLocation.set(location, { key, cells });
      }
      budget -= cost;
      break;
    }
  }
  if (Object.keys(referenceOnly).length) input.data.referenceOnly = referenceOnly;
  if (forms.size) input.curriculum.sourceForms = Object.fromEntries([...forms].map(([key, values]) => [key, [...values]]));
  // The verifier sees the exact ordered keys of a small, whole table.
  // No generated cell text and no stitching across originals or groups.
  for (const [location, header] of cellsByLocation) {
    const children = context.get(location)?.children;
    if (!children || children.length < 2 || children.length > 5 || header.cells.length < 2 ||
        header.cells.length > 6 || new Set(header.cells).size !== header.cells.length) continue;
    const { sourceID } = input.proofs.get(header.key)!.ref;
    const rows = children.flatMap(id => {
      const location = sourceKey(sourceID, id);
      const row = context.get(location)?.reading?.role === "row" && cellsByLocation.get(location);
      return row && row.cells.length === header.cells.length ? [row] : [];
    });
    if (rows.length !== children.length) continue;
    const tableKeys = [header, ...rows].map(r => r.key);
    if (Buffer.byteLength(JSON.stringify({ tableKeys })) > budget) continue;
    input.data.tableKeys = tableKeys;
    input.table = { keys: tableKeys, headings: header.cells, rows: rows.map(r => r.cells) };
    break;
  }
}
