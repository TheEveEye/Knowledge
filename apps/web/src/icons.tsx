const paths = {
  book: "M6 3h12a1 1 0 0 1 1 1v14H6a2 2 0 0 0 0 4h13M4 20V5a2 2 0 0 1 2-2m2 0v15m10 0v4",
  books: "M3 5h4v16H3zM7 8h5v13H7zm1 3h3m-3 7h3m1-14 4-1 5 17-4 1z",
  folder: "M2 7V5a1 1 0 0 1 1-1h6l2 2h10a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1zM2 9h20",
  chevron: "m9 5 7 7-7 7",
  magnifier: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6",
  lock: "M6 10h12v10H6zm2 0V7a4 4 0 0 1 8 0v3",
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg className={name} aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={name === "chevron" ? 2.5 : 1.65} strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}
