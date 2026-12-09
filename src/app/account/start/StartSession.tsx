"use client";

import { isOnboardingPath } from "../onboarding/paths";
import { useState } from "react";
import { useRouter } from "next/navigation";

export default function StartSession() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();
  return <>
    <button type="button" disabled={busy} className="mt-4 min-h-11 rounded-[10px] bg-acd-green px-4 font-semibold text-white disabled:opacity-50"
      onClick={async () => {
        setBusy(true);
        setError("");
        try {
          const response = await fetch("/account/session/", { method: "POST", signal: AbortSignal.timeout(10_000) });
          if (!response.ok) throw new Error();
          const { next } = await response.json();
          if (!isOnboardingPath(next) && next !== "/account/profile/" && next !== "/account/for-you/") throw new Error();
          router.push(next);
        } catch {
          setError("This browser has no active candidate test identity.");
        } finally {
          setBusy(false);
        }
      }}>{busy ? "Opening session…" : "Continue with test identity"}</button>
    {error && <p role="alert" className="mt-3 text-acd-caution">{error}</p>}
  </>;
}
