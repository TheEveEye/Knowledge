import type { MaterialDraft, MaterialLink, MaterialPart, SourcePassage } from "@knowledge/contracts";
import { interpretMaterial, materialID, previewText } from "./material-reading.js";

// Reuse the stored reading in its original order, never the (possibly
// interleaved) order of the old guesses. An omitted or edited segment forms
// a boundary. A figure annotation can be skipped without joining two rows.
export function regroupMaterials(sourceID: string, passages: SourcePassage[], items: MaterialDraft[]) {
  const owners = new Map<string,{ item: MaterialDraft; part: MaterialPart }>();
  const pinned = new Set<string>();
  const positions = new Map(passages.map((p,i) => [p.id,i]));
  for (const m of items) {
    if (m.structure || m.priorVersion || m.protectedFields.some(field=>field !== "labels") || m.author && m.role === "account" || m.missingContext ||
        m.links.some(l => l.origin === "learner" || l.relation === "assesses") ||
        m.parts.some(p => p.sourceID !== sourceID || p.correction || !positions.has(p.segmentID))) pinned.add(m.id);
    for (const part of m.parts) {
      const previous = owners.get(part.segmentID);
      if (previous) { pinned.add(previous.item.id); pinned.add(m.id); }
      owners.set(part.segmentID,{item:m,part});
    }
  }
  // Protected relationships keep both their identity and their target.
  for (const m of items) if (pinned.has(m.id)) {
    for (const l of m.links) if (l.origin === "learner" || m.protectedFields.includes("links")) pinned.add(l.targetID);
  }
  const eligible = (id: string) => {
    const row = owners.get(id);
    return row && !pinned.has(row.item.id) ? row : undefined;
  };
  const hint = (p: SourcePassage) => ({ segmentID:p.id, role:owners.get(p.id)!.part.role,
    author:owners.get(p.id)!.item.author, continues:null, references:[], doubt:null });
  const units: MaterialDraft[] = [];
  let run: SourcePassage[] = [];
  const finish = () => {
    if (run.length) units.push(...interpretMaterial(sourceID,run,run.map(hint)));
    run = [];
  };
  for (const p of passages) {
    if (eligible(p.id)) run.push(p);
    else if (p.reading?.role !== "annotation") finish();
  }
  finish();

  const results: MaterialDraft[] = [], covered = new Set<string>(), destinations = new Map<string,string>();
  const inferred = new Map<MaterialDraft,MaterialLink[]>();
  const members = new Map<MaterialDraft,MaterialDraft[]>();
  const keep = (m: MaterialDraft, prior: MaterialDraft[]) => {
    results.push(m);
    members.set(m,prior);
    for (const p of m.parts) {
      covered.add(p.segmentID);
      const old = owners.get(p.segmentID)!.item;
      if (old.parts[0]!.segmentID === p.segmentID) destinations.set(old.id,m.id);
    }
  };
  const aliases = new Map<string,string>();
  for (const unit of units) {
    // Split around exclusions. In particular, a new label rule is never
    // consent to reopen a previously private annotation or solution.
    for (const [bucket,group] of Map.groupBy(unit.parts,p => {
      const { item,part } = owners.get(p.segmentID)!;
      return item.selected ? "included" : "excluded/" + part.visibility + "/" + (part.reading?.parentID ?? "");
    })) {
      const selected = bucket === "included";
      const parts = group.map(p => {
        const {part,item} = owners.get(p.segmentID)!;
        if (part.visibility !== "open" || !selected) return part;
        return { ...p, ...(part.concern && { concern:part.concern }),
          ...(item.author && item.author !== unit.author && { contextAuthor:item.author }) };
      });
      const first = parts[0]!, old = owners.get(first.segmentID)!.item;
      const prior = [...new Set(parts.map(p=>owners.get(p.segmentID)!.item))];
      const id = first.segmentID === old.parts[0]!.segmentID ? old.id : materialID(sourceID,first.segmentID);
      const primary = first.segmentID === unit.parts[0]!.segmentID;
      const item: MaterialDraft = { ...unit,id,selected,parts,order:positions.get(first.segmentID)!,
        collection:old.collection, role:primary && selected ? unit.role : first.role,
        author:prior.length === 1 ? old.author : unit.author,
        title:primary && selected ? unit.title : previewText(first.text).slice(0,100) || "Protected material",
        issue:prior.find(m=>m.issue)?.issue ?? parts.find(p=>p.concern)?.concern ?? (primary ? unit.issue : null),
        links:[] };
      if (primary) aliases.set(unit.id,id);
      if (primary && selected) inferred.set(item,unit.links);
      keep(item,prior);
    }
  }
  // A former heading or divider may no longer be a standalone proposal.
  // Keep the original decision even then. Never fabricate a second copy.
  for (const m of items) {
    const parts = m.parts.filter(p => !covered.has(p.segmentID));
    if (!parts.length) continue;
    if (pinned.has(m.id)) {
      keep(m,[m]);
    } else {
      const first = parts[0]!;
      keep({ ...m,structure:2,parts,links:[],order:positions.get(first.segmentID)!,
        id:first === m.parts[0] ? m.id : materialID(sourceID,first.segmentID) },[m]);
    }
  }
  const ids = new Set(results.map(m=>m.id));
  for (const [item,prior] of members) {
    if (pinned.has(item.id)) continue;
    const add = (l: MaterialLink, targetID: string) => {
      if (item.id !== targetID && !item.links.some(x => x.targetID === targetID && x.relation === l.relation))
        item.links.push({ ...l,targetID });
    };
    for (const l of inferred.get(item) ?? []) {
      const target = aliases.get(l.targetID);
      if (target && ids.has(target)) add(l,target);
    }
    for (const m of prior) {
      if (!m.parts.every(p => item.parts.some(q => q.segmentID === p.segmentID))) continue;
      for (const l of m.links) {
        if (l.origin === "inferred" && ["related","possibleMatch"].includes(l.relation)) continue;
        if (l.origin === "inferred" && l.relation === "uses" && item.links.some(x=>x.relation === "uses")) continue;
        add(l,destinations.get(l.targetID) ?? l.targetID);
      }
    }
  }
  return { items:results.sort((a,b)=>a.order-b.order),members };
}
