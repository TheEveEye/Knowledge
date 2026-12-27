import { createContext, useContext, useEffect, useState, type ComponentProps } from "react";

export const SetPath = createContext<(path: string) => void>(() => {});

export function usePath() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const changed = () => setPath(location.pathname);
    window.addEventListener("popstate", changed);
    return () => window.removeEventListener("popstate", changed);
  }, []);
  return { path, setPath };
}

// Keep real links for new tabs and keyboard navigation. A direct visit has
// no in-app parent to pop, so replace that entry when going up one level.
export function Link({ href, back, ...props }: ComponentProps<"a"> & { href: string; back?: boolean }) {
  const setPath = useContext(SetPath);
  return <a {...props} href={href} onClick={event => {
    if (event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    if (back && history.state?.from === href) {
      history.back();
      return;
    }
    if (back) history.replaceState(null, "", href);
    else if (location.pathname !== href) history.pushState({ from: location.pathname }, "", href);
    setPath(href);
  }} />;
}
