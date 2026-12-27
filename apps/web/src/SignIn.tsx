import { useState, type FormEvent } from "react";
import { connectionMessage, signIn } from "./api";
import lightMark from "./assets/knowledge-mark-light.png";
import darkMark from "./assets/knowledge-mark-dark.png";

type SignInProps = { message: string; opening: boolean; onSuccess: () => void };

export function SignIn({ message, opening, onSuccess }: SignInProps) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const busy = pending || opening;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setPending(true);
    try {
      const problem = await signIn(email, password);
      if (problem) setError(problem);
      else onSuccess();
    } catch {
      setError(connectionMessage);
    } finally {
      setPending(false);
    }
  }

  return <main className="login">
    <title>Log in · Knowledge</title>
    <form onSubmit={submit} aria-labelledby="login-title">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcSet={darkMark} />
        <img src={lightMark} width="64" height="64" alt="Knowledge" />
      </picture>
      <h1 id="login-title">Log in</h1>
      <div className="group credentials">
        <input aria-label="Email address" placeholder="Email address" name="email" type="email"
          autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={254}
          value={email} onChange={event => setEmail(event.target.value)} readOnly={busy} />
        <input aria-label="Password" placeholder="Password" name="password" type="password"
          autoComplete="current-password" required maxLength={128}
          value={password} onChange={event => setPassword(event.target.value)} readOnly={busy} />
      </div>
      {!busy && (error || message) && <p role="alert">{error || message}</p>}
      <button className="primary" type="submit" aria-live="polite" disabled={busy || !email.includes("@") || !password}>
        {busy ? <span className="progress">Connecting…</span> : "Continue"}
      </button>
    </form>
  </main>;
}
