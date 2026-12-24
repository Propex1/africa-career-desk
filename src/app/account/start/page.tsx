import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { candidateEntryMode } from "@/lib/candidate-session";
import AccountEntry from "./AccountEntry";
import StartSession from "./StartSession";
import VerificationCode from "./VerificationCode";
import "./entry.css";

export const metadata: Metadata = { title: "Candidate account", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function StartPage({ searchParams }: {
  searchParams: Promise<{ mode?: string; token?: string; emailChanged?: string; next?: string }>;
}) {
  await connection();
  const { mode, token, emailChanged, next } = await searchParams;
  // Allow direct top-level document links. API requests and mutations keep same-origin checks.
  const entryMode = await candidateEntryMode(true);
  if (!entryMode) notFound();
  const multiAccountMode = entryMode === "multi-account";
  const flow = mode === "verify" && multiAccountMode ? "verify"
    : mode === "signup" || mode === "recover" || mode === "reset" ? mode : "login";
  const signup = flow === "signup" || flow === "verify";

  return <section className="candidate-entry">
    <div className="candidate-entry-form">
      {entryMode === "fixture" ? <div className="candidate-entry-inner">
        <h1>Local rehearsal account</h1>
        <p>This replay uses a disposable test identity.</p>
        <StartSession />
      </div> : flow === "verify" ? <VerificationCode /> : <AccountEntry key={flow} flow={flow} ownerEmailMode={entryMode === "owner-email"}
        emailChanged={multiAccountMode && flow === "login" && emailChanged === "1"}
        previewEntry={multiAccountMode && flow === "login" && next === "preview"}
        editorialEntry={multiAccountMode && flow === "login" && next === "editorial"}
        multiAccountMode={multiAccountMode} token={!multiAccountMode && typeof token === "string" ? token : undefined} />}
    </div>
    <aside className="candidate-entry-panel" aria-label="Why create an account">
      <Image src="/brand/africa-map-dots-light.svg" alt="" width={536} height={569} />
      <div>
        <h2>{signup ? "Your next finance role in Africa starts here." : "Pick up where you left off."}</h2>
        <p>{signup ? "Curated finance and investment opportunities across Africa, picked for your interests." : "Your matches, saved roles and job alerts, all in one place."}</p>
        <ul>
          <li><span aria-hidden="true">✓</span>A For You feed built from your preferences</li>
          <li><span aria-hidden="true">✓</span>Save roles and track your applications</li>
          <li><span aria-hidden="true">✓</span>Daily or weekly job alerts, or none</li>
        </ul>
        <small>Private Markets · Development Finance · Investment Banking · Asset Management · Corporate Finance</small>
      </div>
    </aside>
  </section>;
}
