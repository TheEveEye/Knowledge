import type { LibraryEntity, RecallProficiency } from "@knowledge/contracts";

export function field(entry: LibraryEntity, key: string) {
  const value = entry.fields[key];
  return typeof value === "string" ? value : "";
}

function aliases(entry: LibraryEntity) {
  const names = entry.fields.aliases;
  if (!Array.isArray(names)) return [];
  const key = (name: string) => name.toLocaleLowerCase().replace(/[‘’]/g, "'");
  const seen = new Set([key(field(entry, "name"))]);
  return names.flatMap(value => {
    const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
    if (!name || seen.has(key(name))) return [];
    seen.add(key(name));
    return [name];
  });
}

export type Concept = {
  id: string;
  name: string;
  explanation: string;
  aliases: string[];
  path: string;
  locked: boolean;
  reason: string;
  searchText: string;
  facts: LibraryEntity[];
};

export type Topic = {
  id: string;
  name: string;
  path: string;
  children: Topic[];
  concepts: Concept[];
  count: number;
};

const order = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

// Match the native library index. Only reachable topics own concepts, and
// placements with a missing or retired destination still appear in Unsorted.
export function indexLibrary(entries: LibraryEntity[]) {
  const active = entries.filter(entry => !entry.isRetired);
  const children = Object.groupBy(active.filter(entry => entry.kind === "topic"), entry => field(entry, "parentID"));
  const byTopic = new Map<string, Topic>();
  function branches(parent = "", path = "", depth = 0): Topic[] {
    if (depth >= 3) return [];
    return (children[parent] ?? [])
      .sort((a, b) => Number(a.fields.sortOrder ?? 0) - Number(b.fields.sortOrder ?? 0)
        || order.compare(field(a, "name"), field(b, "name")) || a.id.localeCompare(b.id))
      .map(entry => {
        const name = field(entry, "name");
        const fullPath = path ? `${path} › ${name}` : name;
        const topic: Topic = {
          id: entry.id, name, path: fullPath, count: 0, concepts: [],
          children: branches(entry.id, fullPath, depth + 1),
        };
        byTopic.set(topic.id, topic);
        return topic;
      });
  }
  const roots = branches();
  const placements = new Map<string, LibraryEntity>();
  for (const entry of active) {
    if (entry.kind === "placement") placements.set(field(entry, "conceptID"), entry);
  }
  const facts = Object.groupBy(active.filter(entry => entry.kind === "fact"), entry => field(entry, "conceptID"));
  const unsorted: Concept[] = [];
  const concepts = active.filter(entry => entry.kind === "concept")
    .sort((a, b) => order.compare(field(a, "name"), field(b, "name")))
    .map(entry => {
      const placement = placements.get(entry.id);
      const topic = placement && byTopic.get(field(placement, "topicID"));
      const path = topic?.path ?? "Unsorted";
      const name = field(entry, "name");
      const otherNames = aliases(entry);
      const concept: Concept = {
        id: entry.id, name, aliases: otherNames, path, explanation: field(entry, "explanation"),
        locked: placement?.fields.isLocked === true,
        reason: placement?.fields.topicID === null ? field(placement, "reason") : "",
        searchText: [name, ...otherNames, path].join(" ").toLocaleLowerCase(),
        facts: facts[entry.id] ?? [],
      };
      (topic?.concepts ?? unsorted).push(concept);
      return concept;
    });
  // Children were indexed before their parents.
  for (const topic of byTopic.values()) {
    topic.count = topic.children.reduce((sum, child) => sum + child.count, topic.concepts.length);
  }
  return { roots, topicIDs: [...byTopic.keys()], concepts, unsorted };
}

export function estimate(value: RecallProficiency | undefined) {
  if (!value?.assessedTargets || !value.units) return;
  return Math.round(100 * Math.max(0, Math.min(1, value.readinessSum / value.units))) + "%";
}
