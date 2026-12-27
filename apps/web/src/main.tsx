import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { connectionMessage, loadLibrary, loadSubject, SessionEnded } from "./api";
import { Icon } from "./icons";
import { Link, SetPath, usePath } from "./navigation";
import { SignIn } from "./SignIn";
import { SubjectView } from "./SubjectView";
import "./style.css";

type Library = Awaited<ReturnType<typeof loadLibrary>>;
type Snapshot = Awaited<ReturnType<typeof loadSubject>>;

function App() {
  const { path, setPath } = usePath();
  const route = /^\/subjects\/([^/]+)(?:\/concepts\/([^/]+))?$/.exec(path);
  const subjectID = route?.[1];
  const conceptID = route?.[2];
  const [library, setLibrary] = useState<Library>();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [login, setLogin] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [opening, setOpening] = useState(false);
  const nav = useRef<HTMLElement>(null);
  const retry = useRef<() => void>(null);

  useEffect(() => {
    if (login !== null) return;
    let controller = new AbortController();

    async function refresh(renew: boolean) {
      controller.abort();
      controller = new AbortController();
      const { signal } = controller;
      try {
        const current = !renew && library ? library : await loadLibrary(signal);
        if (signal.aborted) return;
        setLibrary(current);
        const subject = current.subjects.find(item => item.id === subjectID);
        const result = subject && await loadSubject(subject.id, signal);
        if (signal.aborted) return;
        setSnapshot(result);
        setFailed(false);
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof SessionEnded) {
          setLogin(library || opening ? "Your Knowledge session has ended. Sign in again." : "");
          setLibrary(undefined);
          setSnapshot(undefined);
          setFailed(false);
        } else {
          setFailed(true);
        }
      } finally {
        if (!signal.aborted) {
          setRetrying(false);
          setOpening(false);
        }
      }
    }

    function offline() {
      controller.abort();
      setRetrying(false);
      setFailed(true);
    }
    function reconnect() {
      setRetrying(true);
      void refresh(true);
    }
    function resume() {
      if (!document.hidden && navigator.onLine) reconnect();
    }

    retry.current = reconnect;
    if (!navigator.onLine) offline();
    else void refresh(false);
    window.addEventListener("offline", offline);
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      controller.abort();
      retry.current = null;
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [login, subjectID]);

  useEffect(() => {
    if (!subjectID && library) nav.current?.focus();
  }, [subjectID, library?.userID]);

  if (login !== null || (opening && !failed && !library)) {
    return <SignIn message={login ?? ""} opening={opening} onSuccess={() => { setOpening(true); setLogin(null); }} />;
  }

  const subject = library?.subjects.find(item => item.id === subjectID);
  const loaded = snapshot && snapshot.subject.id === subject?.id;
  const loading = subject && !loaded;
  return <SetPath value={setPath}>
    {failed && <main className="center reconnect">
      {!library && <title>Reconnect to Knowledge</title>}
      <h1>Reconnect to Knowledge</h1>
      <p role="alert">{connectionMessage}</p>
      <button className="primary" aria-live="polite" disabled={retrying} onClick={() => retry.current?.()}>
        {retrying ? <span className="progress">Connecting…</span> : "Try again"}
      </button>
    </main>}
    {!library ? !failed && <main className="center">
      <title>Knowledge</title>
      <p className="progress" role="status">Loading library…</p>
    </main> : <main className={subjectID && !loading ? "split selected" : "split"} hidden={failed}>
      <nav ref={nav} tabIndex={-1} aria-label="Library">
        <h1>{subjectID && !loading ? <Link href="/" back>Knowledge</Link> : "Knowledge"}</h1>
        <h2>Subjects</h2>
        <ul className="subjects">
          {library.subjects.map(item => <li key={item.id}>
            <Link href={`/subjects/${item.id}`} aria-current={item.id === subjectID ? "page" : undefined} aria-label={item.name}
              back={!!conceptID && item.id === subjectID}>
              <Icon name="book" />
              {item.id === subjectID && loading ? <span className="progress" role="status">Loading subject…</span> : item.name}
              <Icon name="chevron" />
            </Link>
          </li>)}
        </ul>
        {!library.subjects.length && <p>No subjects yet</p>}
      </nav>
      {!subjectID || loading ? <div className="center choose">
        <title>Knowledge</title>
        {!loading && <><Icon name="books" />
          <h2>{library.subjects.length ? "Choose a subject" : "No subjects yet"}</h2>
        </>}
      </div> : !subject || !loaded ? <div className="page">
        <title>Knowledge</title>
        <Link className="back" back href="/"><Icon name="chevron" />Knowledge</Link>
        <h1>Subject unavailable</h1>
      </div> : <SubjectView key={subject.id} snapshot={snapshot} userID={library.userID} conceptID={conceptID} />}
    </main>}
  </SetPath>;
}

createRoot(document.getElementById("root")!).render(<App />);
