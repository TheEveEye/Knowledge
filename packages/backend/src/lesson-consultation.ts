import type { MaterialChoice, MaterialDelivery, MaterialSummary } from "@knowledge/contracts";
import { excerpt, type ReadingSelection } from "./lesson-excerpt.js";
import { publicReading, readingFocus } from "./lesson-reading.js";
import type { materialCatalog } from "./material-catalog.js";
import { evidenceKey } from "./material-evidence.js";

type Catalog = Awaited<ReturnType<typeof materialCatalog>>;
export type Addition = Pick<MaterialChoice,"id"|"version">;

const roles = new Set(["reading","reference","context","account","example","table"]);
const key = (part: MaterialDelivery["parts"][number]) => evidenceKey(part.sourceID,part.segmentID);

function complete(delivery: MaterialDelivery) {
  const { item, parts } = delivery;
  if (!roles.has(item.role) || !parts.length || parts.some(p => !roles.has(p.role))) return false;
  const table = parts.filter(p => p.reading?.role === "table" || p.reading?.role === "row");
  if (!table.length) return item.role !== "table";
  const headers = table.filter(p => p.reading?.role === "table");
  const rows = table.filter(p => p.reading?.role === "row");
  return headers.length > 0 && headers.every(h => h.reading?.cells?.length &&
    rows.some(r => r.reading?.parentID === h.segmentID)) &&
    rows.every(r => headers.some(h => h.segmentID === r.reading?.parentID &&
      h.reading?.cells?.length === r.reading?.cells?.length));
}

// Use the very same predicate for a preview, a save and every later
// delivery. Only the learner sees the menu. A model cannot request an ID.
export function readingOptions(catalog: Catalog, base: ReadingSelection[], remaining: number) {
  const source = base[0]?.item.item.sourceIDs[0];
  if (!source || remaining <= 0 || base.some(({item}) =>
    item.item.sourceIDs.length !== 1 || item.item.sourceIDs[0] !== source ||
    !catalog.canConsult(item.item.id) || !complete(publicReading(item)))) return;
  const used = new Set(base.flatMap(m => m.item.parts.map(key)));
  return (item: MaterialSummary): ReadingSelection | undefined => {
    if (item.sourceIDs.length !== 1 || item.sourceIDs[0] !== source || !catalog.canConsult(item.id)) return;
    const [delivery] = catalog.deliver({items:[{id:item.id,version:item.version}],sourceIDs:[source],intent:"tutor"});
    if (!delivery || delivery.help.length || delivery.parts.some(p => used.has(key(p)))) return;
    const projected = publicReading(delivery);
    if (projected.parts.length !== delivery.parts.length || !complete(projected)) return;
    const focus = readingFocus(projected.parts,item.role);
    if (!focus) return;
    const match: ReadingSelection = { item:projected, relation:"added", criterionIDs:[], segmentID:focus.segmentID };
    const row = excerpt(match,remaining);
    if (row && !row.excerpt && row.parts.length === projected.parts.length) return { ...match,item:delivery };
  };
}
