import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { loadSubject } from "./api";
import { Icon } from "./icons";
import { type Concept, estimate, field, indexLibrary, type Topic } from "./library";
import { Link } from "./navigation";

type SubjectProps = {
  snapshot: Awaited<ReturnType<typeof loadSubject>>;
  userID: string;
  conceptID: string | undefined;
};

function restoredTopics(key: string) {
  try {
    return new Set(localStorage.getItem(key)?.split(",").filter(Boolean));
  } catch {
    return new Set<string>();
  }
}

function ConceptContent({ concept }: { concept: Concept }) {
  return <>
    <h1>{concept.name}</h1>
    <div className="group">
      <p>{concept.explanation}</p>
      {!!concept.aliases.length && <p className="secondary">Also known as: {concept.aliases.join(", ")}</p>}
    </div>
    <h2>Topic</h2>
    <div className="group secondary">
      <p>{concept.path}</p>
      {concept.reason && <p>{concept.reason}</p>}
    </div>
    {!!concept.facts.length && <>
      <h2>Facts</h2>
      <ul className="group">
        {concept.facts.map(fact => <li className="fact" key={fact.id}>
          <div className="caption">{[field(fact, "kind"), field(fact, "origin")].filter(Boolean).join(" · ")}</div>
          <p>{field(fact, "statement")}</p>
          {field(fact, "qualifications") && <p className="secondary">{field(fact, "qualifications")}</p>}
          {field(fact, "reviewNote") && <p className="secondary">{field(fact, "reviewNote")}</p>}
        </li>)}
      </ul>
    </>}
  </>;
}

export function SubjectView({ snapshot, userID, conceptID }: SubjectProps) {
  const { subject, entries, recall } = snapshot;
  const index = useMemo(() => indexLibrary(entries), [entries]);
  const key = `knowledge.expandedTopics.${userID}.${subject.id}`;
  const [expanded, setExpanded] = useState(() => restoredTopics(key));
  const [search, setSearch] = useState("");
  const query = search.trim().toLocaleLowerCase();
  const matches = query ? index.concepts.filter(item => item.searchText.includes(query)) : [];
  const concept = index.concepts.find(item => item.id === conceptID);
  const subjectPath = `/subjects/${subject.id}`;
  const list = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLElement>(null);
  const previous = useRef<string>(undefined);

  useLayoutEffect(() => {
    if (conceptID) {
      detail.current?.focus();
    } else {
      const row = previous.current && document.getElementById(previous.current);
      (row || list.current)?.focus({ preventScroll: true });
    }
    previous.current = conceptID;
  }, [conceptID]);

  function expand(ids: Set<string>) {
    setExpanded(ids);
    try {
      localStorage.setItem(key, [...ids].join(","));
    } catch {
      // Private browsing may only allow in-memory expansion.
    }
  }

  function toggle(id: string) {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    expand(next);
  }

  function row(item: Concept) {
    const percentage = estimate(recall.proficiencyByConcept[item.id]);
    return <li key={item.id}>
      <Link id={item.id} className="row concept" href={`${subjectPath}/concepts/${item.id}`}>
        <span className="preview">
          <strong>{item.name}{item.locked && <span role="img" aria-label="Placement locked"><Icon name="lock" /></span>}</strong>
          {query && <span className="caption">{item.path}</span>}
          <span className="description">{item.explanation}</span>
          {item.reason && <span className="caption">{item.reason}</span>}
        </span>
        {percentage && <span className="caption">{percentage}<span className="sr-only"> recall estimate</span></span>}
        <Icon name="chevron" />
      </Link>
    </li>;
  }

  function branch(topic: Topic) {
    const open = expanded.has(topic.id);
    const percentage = estimate(recall.proficiencyByTopic[topic.id]);
    return <li key={topic.id}>
      <button className="row topic" aria-expanded={open} onClick={() => toggle(topic.id)}>
        <Icon name="folder" /><span className="name">{topic.name}</span>
        {percentage && <span className="caption">{percentage}<span className="sr-only"> recall estimate</span></span>}
        <span className="count">{topic.count}<span className="sr-only"> concepts</span></span>
        <Icon name="chevron" />
      </button>
      {open && <ul>
        {topic.children.map(branch)}
        {topic.concepts.map(row)}
        {!topic.count && <li className="row secondary">No concepts yet</li>}
      </ul>}
    </li>;
  }

  const allOpen = index.topicIDs.every(id => expanded.has(id));
  return <div className="reader">
    <title>{(concept?.name ?? subject.name) + " · Knowledge"}</title>
    <div ref={list} className="page" hidden={!!conceptID} tabIndex={-1}>
      <div className="content">
        <Link className="back to-library" href="/" back aria-label="Back to Knowledge"><Icon name="chevron" />Knowledge</Link>
        <h1>{subject.name}</h1>
        {!!index.concepts.length && <label className="search">
          <span>Find a concept or alias</span>
          <Icon name="magnifier" />
          <input type="search" aria-label="Find a concept or alias" placeholder="Find a concept or alias"
            value={search} onChange={event => setSearch(event.target.value)} />
        </label>}
        {query ? <>
          <h2 aria-live="polite">Concepts · {matches.length}</h2>
          {matches.length ? <ul className="group">{matches.map(row)}</ul> :
            <p className="empty">No results for “{search.trim()}”</p>}
        </> : <>
          {!!index.roots.length && <>
            <div className="topic-heading">
              <h2>Topics</h2>
              <button onClick={() => expand(new Set(allOpen ? [] : index.topicIDs))}>
                {allOpen ? "Collapse all" : "Expand all"}
              </button>
            </div>
            <ul className="group">{index.roots.map(branch)}</ul>
          </>}
          {!!index.unsorted.length && <>
            <h2>Unsorted · {index.unsorted.length}</h2>
            <ul className="group">{index.unsorted.map(row)}</ul>
          </>}
          {!index.concepts.length && !index.roots.length && <p className="empty">No concepts yet</p>}
        </>}
      </div>
    </div>
    {conceptID && <article className="page" ref={detail} tabIndex={-1}>
      <div className="content">
        <Link className="back" href={subjectPath} back aria-label={`Back to ${subject.name}`}><Icon name="chevron" />{subject.name}</Link>
        {concept ? <ConceptContent concept={concept} /> : <h1>Concept unavailable</h1>}
      </div>
    </article>}
  </div>;
}
