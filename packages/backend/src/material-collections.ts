import type { MaterialDraft, SourcePassage } from "@knowledge/contracts";
import { hash } from "./core.js";
import { regroupMaterials } from "./material-regroup.js";
import { materialID } from "./material-reading.js";

// An older item may straddle two points in an outline. Build a read-only
// projection from the approved segments. Keep the saved editions addressable
// for prior sessions, links and edits. Nothing in an excluded draft is read.
type Position = { id: string; sourceID: string; annotation: boolean };
export function legacyCollections(items: MaterialDraft[], positions: Position[]) {
  const bySource = Map.groupBy(positions,p=>p.sourceID);
  const protectedSegments = new Set<string>();
  const groups = new Map<string,{ members: string[]; edition: string }>();
  const result: MaterialDraft[] = [];
  for (const [sourceID,source] of Map.groupBy(items.filter(m => !m.structure && m.parts.length),m => m.parts[0]!.sourceID)) {
    const order = bySource.get(sourceID);
    if (!order) continue;
    const byID = new Map(source.flatMap(m => m.parts).map(p=>[p.segmentID,p]));
    // Keep positional placeholders, including for unavailable labels.
    // Compressing the order would move a group ahead of earlier originals.
    const passages = order.map<SourcePassage>(({id,annotation}) => {
      const part = byID.get(id);
      if (!part) return { id, text:"", page:null, section:null,
        ...(annotation && { reading:{ method:"vision", role:"annotation", parentID:null } }) };
      return { id, text:part.text, page:part.page, section:null, ...(part.reading && { reading:part.reading }) };
    });
    const { members } = regroupMaterials(sourceID,passages,source);
    const ids = new Map<string,string>();
    for (const [m,prior] of members) {
      if (m === prior[0]) continue;
      const changed = m.parts.filter(p=>p.visibility !== "open" && byID.get(p.segmentID)?.visibility === "open");
      for (const p of changed) protectedSegments.add(sourceID+"/"+p.segmentID);
      if (prior.length === 1 && prior[0]!.parts.length === m.parts.length && m.role === prior[0]!.role &&
          !changed.length && !m.links.some(l=>l.relation === "uses" || l.relation === "continues")) continue;
      const id = materialID(sourceID,"reading:"+m.parts[0]!.segmentID);
      ids.set(m.id,id);
      groups.set(id,{ members:prior.map(i=>i.id), edition:hash(prior) });
    }
    for (const m of members.keys()) {
      const id = ids.get(m.id);
      if (id) result.push({ ...m,id,links:m.links.map(l=>({ ...l,targetID:ids.get(l.targetID) ?? l.targetID })) });
    }
  }
  return { groups, result, protectedSegments };
}
