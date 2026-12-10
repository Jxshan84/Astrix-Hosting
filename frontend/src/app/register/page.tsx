"use client";

import { FormEvent, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

// Disable interactive controls until React has attached event handlers.
const subscribe = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

export default function RegisterPage() {
  const router = useRouter();
  const ready = useSyncExternalStore(subscribe, clientReady, serverReady);

  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  async function register(e: FormEvent) {
    e.preventDefault();
    setError("");

    if (!acceptedTerms) {
      setError("You must accept the Privacy Policy and Terms of Service.");
      return;
    }
    setLoading(true);

    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          username,
          password,
          termsAccepted: true,
          privacyAccepted: true,
        })
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Registration failed.");
        return;
      }

      if (new URLSearchParams(window.location.search).get("welcome") === "claim") {
        await fetch("/api/welcome/claim", { method: "POST", credentials: "include" }).catch(() => undefined);
      }
      router.replace("/dashboard");
    } catch {
      setError("Unable to connect to Astrix Hosting.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-card">
        <span className="support-badge">ASTRIX HOSTING</span>
        <h1>Create account</h1>
        <p>Start managing your Astrix Hosting servers.</p>

        <div className="oauth-buttons">
          <a className="oauth-button" href="/api/auth/google">
            Continue with Google
          </a>
          <a className="oauth-button" href="/api/auth/discord">
            Continue with Discord
          </a>
        </div>

        <div className="auth-divider"><span>or create with email</span></div>

        <form onSubmit={register} aria-busy={!ready || loading}><fieldset className="auth-fields" disabled={!ready || loading}>
          <input
            type="text"
            placeholder="Username"
            autoComplete="username"
            aria-label="Username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />

          <input
            type="email"
            placeholder="Email address"
            autoComplete="email"
            aria-label="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />

          <p className="auth-hint">Link your Discord identity through verified Discord sign-in rather than entering an unverified ID.</p>

          <input
            type="password"
            placeholder="Password (8+ characters)"
            autoComplete="new-password"
            aria-label="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={8}
            required
          />

          <label style={{
          display:"flex",
          alignItems:"flex-start",
          gap:"10px",
          margin:"18px 0",
          color:"#aebbb2",
          fontSize:"13px",
          lineHeight:1.5,
          cursor:"pointer"
        }}>
          <input
            type="checkbox"
            checked={acceptedTerms}
            onChange={(e) => setAcceptedTerms(e.target.checked)}
            style={{marginTop:"3px"}}
          />
          <span>
            I agree to the{" "}
            <Link href="/terms" style={{color:"#C084FC"}}>Terms of Service</Link>
            {" "}and{" "}
            <Link href="/privacy" style={{color:"#C084FC"}}>Privacy Policy</Link>.
          </span>
        </label>

        {error && <div className="auth-error">{error}</div>}

          <button type="submit" disabled={!ready || loading}>
            {loading ? "Creating account..." : "Create Account"}
          </button>
        </fieldset></form>

        <p className="auth-footer">
          Already have an account?{" "}
          <Link href="/login">Sign in</Link>
        </p>
      </div>
    </main>
  );
}
