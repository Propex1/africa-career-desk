"use client";

import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { useRouter } from "next/navigation";

type Revision = {
  caseId: string;
  sourceRevision: string;
  evidenceRevision: string;
  recordRevision: string;
  proposalSetRevision: string;
  previousDecisionId: string | null;
};

const control = "block min-h-11 w-full rounded-lg border border-acd-control bg-white px-3 py-2";
const button = "min-h-11 rounded-lg bg-acd-green px-4 text-sm font-semibold text-white disabled:opacity-50";

const subscribe = () => () => {};

export default function ReviewForm({ revision, proposals, legalRequired, conflicting }: {
  revision: Revision;
  proposals: { id: string; label: string }[];
  legalRequired: boolean;
  conflicting: boolean;
}) {
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  const router = useRouter();
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const pending = useRef(false);
  const [status, setStatus] = useState<"idle" | "sending" | "retry" | "invalid" | "stale" | "recorded">("idle");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || status === "stale" || status === "recorded") return;
    const fields = new FormData(event.currentTarget);
    const body = JSON.stringify({
      ...revision,
      proposalId: fields.get("proposalId"),
      action: fields.get("action"),
      eligibility: fields.get("eligibility"),
      reason: String(fields.get("reason") ?? "").trim(),
      legalReviewAcknowledged: fields.has("legalReviewAcknowledged"),
    });
    if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };

    pending.current = true;
    setStatus("sending");
    try {
      const response = await fetch("/editorial/review/", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": attempt.current.key },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) {
        setStatus("recorded");
        router.refresh();
      } else if (response.status === 409) {
        setStatus("stale");
      } else {
        setStatus(response.status === 400 ? "invalid" : "retry");
      }
    } catch {
      setStatus("retry");
    } finally {
      pending.current = false;
    }
  }

  return (
    <form method="post" onSubmit={submit} className="mt-6 border-t border-acd-border pt-5">
      <h2 className="font-serif text-[24px] font-medium">Record editorial decision</h2>
      <p className="text-sm text-acd-muted">Publication requires separate approval.</p>
      {conflicting && <p className="mt-2 text-sm text-acd-caution">Review the competing proposals before choosing one.</p>}
      <fieldset className="mt-4 grid gap-3" disabled={!hydrated || ["sending", "stale", "recorded"].includes(status)}>
        <div className="grid gap-1">
          <label htmlFor="review-proposalId" className="text-sm font-semibold">Proposal</label>
          <select id="review-proposalId" name="proposalId" className={control} required defaultValue={proposals.length === 1 ? proposals[0].id : ""}>
            <option value="">Choose a current proposal</option>
            {proposals.map(proposal => <option key={proposal.id} value={proposal.id}>{proposal.label}</option>)}
          </select>
        </div>
        <div className="grid gap-1">
          <label htmlFor="review-action" className="text-sm font-semibold">Decision</label>
          <select id="review-action" name="action" className={control} required defaultValue="">
            <option value="">Choose a decision</option>
            <option value="accept">Accept proposal</option>
            <option value="reject">Reject proposal</option>
            <option value="request-evidence">Request evidence</option>
          </select>
        </div>
        <div className="grid gap-1">
          <label htmlFor="review-eligibility" className="text-sm font-semibold">Eligibility</label>
          <select id="review-eligibility" name="eligibility" className={control} required defaultValue="">
            <option value="">Choose an eligibility outcome</option>
            <option value="in-scope">In scope</option>
            <option value="needs-review">Needs review</option>
            <option value="outside-future-scope">Outside future scope</option>
          </select>
        </div>
        <div className="grid gap-1">
          <label htmlFor="review-reason" className="text-sm font-semibold">Reason</label>
          <textarea id="review-reason" className={control} name="reason" rows={3} required maxLength={2000} />
        </div>
        {legalRequired && <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
          <input type="checkbox" name="legalReviewAcknowledged" required /> I reviewed the Investment Legal evidence.
        </label>}
        <button type="submit" className={`${button} justify-self-start`}>
          {status === "sending" ? "Recording…" : status === "retry" ? "Retry decision" : "Record decision"}
        </button>
      </fieldset>
      {status === "invalid" && <p role="alert" className="mt-3 text-acd-caution">The review is incomplete or invalid. Check your choices and reason.</p>}
      {status === "recorded" && <p role="status" className="mt-3 text-acd-green">Decision recorded.</p>}
      {status === "retry" && <p role="alert" className="mt-3 text-acd-caution">The service did not confirm your decision. Retry with the same details.</p>}
      {status === "stale" && <div className="mt-3">
        <p role="alert" className="text-acd-caution">The case or submission changed. Reload the evidence before recording another decision.</p>
        <button type="button" className={`${button} mt-2`} onClick={() => window.location.reload()}>Reload case</button>
      </div>}
    </form>
  );
}
