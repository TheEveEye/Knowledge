import type { LibraryBootstrap, SubjectSnapshot } from "@knowledge/contracts";

export const connectionMessage = "Knowledge could not connect to the server. Check your connection and try again.";

function request(path: string, options: RequestInit) {
  return fetch(path, {
    ...options,
    mode: "same-origin",
    credentials: "same-origin",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.any([AbortSignal.timeout(20_000), ...(options.signal ? [options.signal] : [])]),
  });
}

export async function signIn(email: string, password: string) {
  const response = await request("/api/auth/sign-in/email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: email.trim(), password }),
  });
  // Only the browser-managed session cookie is used. Never retain a native token.
  if (response.ok) return;
  if (response.status === 429) return "Please wait before trying again.";
  if (response.status >= 500) return "Account services are temporarily unavailable. Please try again later.";
  const error = await response.json();
  if (error.code === "EMAIL_NOT_VERIFIED") return "Verify your email before signing in.";
  if (error.code === "INVALID_EMAIL_OR_PASSWORD" || response.status === 401) return "The email or password is incorrect.";
  return "Check the information you entered and try again.";
}

export class SessionEnded extends Error {}

async function read<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await request(path, { signal });
  if (response.status === 401) throw new SessionEnded();
  if (!response.ok) throw new Error(connectionMessage);
  return response.json();
}

export async function loadLibrary(signal: AbortSignal) {
  const { user } = await read<{ user: { id: string } }>("/api/me", signal);
  const { subjects } = await read<LibraryBootstrap>("/api/v1/library", signal);
  subjects.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { userID: user.id, subjects };
}

export async function loadSubject(id: string, signal: AbortSignal) {
  const snapshot = await read<SubjectSnapshot>(`/api/v1/subjects/${id}/snapshot`, signal);
  // A full read without knownRevisionID must include the entries, even if empty.
  if (snapshot.subject.id !== id || !Array.isArray(snapshot.entries)) throw new Error(connectionMessage);
  return { subject: snapshot.subject, entries: snapshot.entries, recall: snapshot.recall };
}
