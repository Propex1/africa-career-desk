import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { CAREER_AREAS } from "@/data/career-taxonomy";
import ReviewForm from "./ReviewForm";
import { localEditorial, type CaseDetail, type QueueItem } from "./local-editorial";

export const metadata: Metadata = {
  title: "Editorial workspace",
  robots: { index: false, follow: false },
};

const panel = "min-w-0 rounded-[18px] border border-acd-border bg-white p-5";
const heading = "font-serif text-[24px] font-medium";
const label = (value: string) => value.replaceAll("-", " ");

function sourceLink(url: string) {
  try {
    const parsed = new URL(url);
    return ["https:", "http:"].includes(parsed.protocol) ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

function Evidence({ detail }: { detail: CaseDetail }) {
  const current = detail.current;
  if (!current) return <p>This case has no current source record. Earlier decisions are shown below.</p>;
  const { title, company, sourceUrl, evidence } = current.input;
  const href = sourceLink(sourceUrl);

  return (
    <>
      <h2 className={heading}>{title}</h2>
      <p className="text-acd-muted">{company}</p>
      <dl className="my-5 grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="font-semibold">Review status</dt><dd className="capitalize">{label(current.review_status)}</dd></div>
        <div><dt className="font-semibold">Publication readiness</dt><dd className="capitalize">{label(current.publication_readiness)}</dd></div>
      </dl>
      {current.legal_required && <p className="mb-3 rounded-lg bg-acd-caution-bg p-3 text-acd-caution">Investment Legal review required</p>}
      {current.conflicting && <p className="mb-3 rounded-lg bg-acd-caution-bg p-3 text-acd-caution">Conflicting proposals</p>}
      {href && <a className="font-semibold text-acd-green underline" href={href} target="_blank" rel="noreferrer">Open source</a>}
      <h3 className="mt-5 font-semibold">Source evidence</h3>
      {evidence.summary && <p className="mt-2">{evidence.summary}</p>}
      {evidence.aboutRole && <p className="mt-2">{evidence.aboutRole}</p>}
      {([["Responsibilities", evidence.responsibilities], ["Requirements", evidence.requirements]] as const).map(([name, items]) =>
        items.length > 0 && <section key={name} className="mt-4">
          <h4 className="font-semibold">{name}</h4>
          <ul className="mt-1 list-disc space-y-1 pl-5">{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
        </section>
      )}
    </>
  );
}

function Proposals({ detail }: { detail: CaseDetail }) {
  const current = detail.current;
  const proposals = detail.proposals.flatMap((proposal, index) =>
    current && proposal.source_revision === current.source_revision && proposal.evidence_revision === current.evidence_revision
      ? [{ id: proposal.id, label: `Proposal ${index + 1}` }]
      : []
  );
  return (
    <>
      <h2 className={heading}>AI proposals</h2>
      {!detail.proposals.length && <p>No evidence-bound proposals yet.</p>}
      {detail.proposals.map(({ id, source_revision, evidence_revision, envelope }, index) => {
        const { proposal, citations } = envelope;
        const result = proposal.result;
        const current = detail.current?.source_revision === source_revision && detail.current.evidence_revision === evidence_revision;
        const mapping = result.kind === "mapped" ? result.classification : null;
        const area = mapping && CAREER_AREAS.find(item => item.id === mapping.areaId);
        const subcategory = area && mapping && area.subcategories.find(item => item.id === mapping.subcategoryId);
        return (
          <article key={id} className="mt-4 rounded-xl border border-acd-border p-4">
            <h3 className="font-semibold">Proposal {index + 1} · {current ? "Current evidence" : "Earlier evidence"}</h3>
            <p className="mt-2 capitalize">{label(proposal.scopeRecommendation)}</p>
            <p>{proposal.scopeReason}</p>
            <p className="mt-2">{result.kind === "unresolved" ? `Unresolved · ${result.reason}` : [area?.label, subcategory?.label, mapping?.jobFunction].filter(Boolean).join(" / ")}</p>
            {Object.entries(citations).map(([group, quotes]) => quotes.length > 0 && (
              <div key={group} className="mt-3">
                <h4 className="text-sm font-semibold capitalize">{group} citations</h4>
                {quotes.map(({ ref, quote }, index) => (
                  <blockquote key={`${ref}:${index}`} className="mt-1 border-l-2 border-acd-border-green pl-3 text-sm">
                    <p>{quote}</p><cite className="text-acd-muted">{ref}</cite>
                  </blockquote>
                ))}
              </div>
            ))}
          </article>
        );
      })}
      {current && proposals.length > 0 && (
        <ReviewForm
          key={`${current.id}:${current.record_revision}:${current.set_revision}:${current.decision_id ?? ""}`}
          revision={{
            caseId: current.id,
            sourceRevision: current.source_revision,
            evidenceRevision: current.evidence_revision,
            recordRevision: current.record_revision,
            proposalSetRevision: current.set_revision,
            previousDecisionId: current.decision_id,
          }}
          proposals={proposals}
          legalRequired={current.legal_required}
          conflicting={current.conflicting}
        />
      )}
      <h2 className={`${heading} mt-6`}>Decision history</h2>
      {!detail.decisions.length && <p>No recorded decisions.</p>}
      {detail.decisions.map(({ id, actor_id, recorded_at, request }) => (
        <article key={id} className="mt-3 border-t border-acd-border pt-3">
          <h3 className="font-semibold capitalize">{label(request.action)} · {label(request.eligibility)}</h3>
          <p>{request.reason}</p>
          <p className="text-sm text-acd-muted">{actor_id} · <time dateTime={recorded_at}>{recorded_at}</time></p>
        </article>
      ))}
    </>
  );
}

async function loadWorkspace(after: string, caseId: string) {
  try {
    const read = await localEditorial();
    if (!read) return null;
    const [queue, detail] = await Promise.all([
      read<{ items: QueueItem[]; nextAfter: string | null }>(`queue?limit=30${after ? `&after=${encodeURIComponent(after)}` : ""}`),
      caseId ? read<{ item: CaseDetail }>(`cases/${encodeURIComponent(caseId)}`) : null,
    ]);
    if (!queue) throw new Error("Queue not available");
    return { queue, detail: detail?.item };
  } catch {
    return { error: true } as const;
  }
}

export default async function EditorialPage({ searchParams }: { searchParams: Promise<{ after?: string; case?: string }> }) {
  const params = await searchParams;
  const after = typeof params.after === "string" ? params.after : "";
  const caseId = typeof params.case === "string" ? params.case : "";
  const workspace = await loadWorkspace(after, caseId);
  if (!workspace) notFound();

  return (
    <div className="mx-auto max-w-[1216px] px-4 py-8 sm:px-8">
      <header className="mb-6">
        <p className="text-sm font-semibold text-acd-green">Local editorial review</p>
        <h1 className="font-serif text-[34px] font-medium md:text-[44px]">Editorial workspace</h1>
      </header>
      {"error" in workspace ? <p role="alert">The local editorial service is unavailable. Check the disposable session and retry.</p> : (
        <div className="grid items-start gap-4 lg:grid-cols-[290px_minmax(0,1fr)]">
          <nav aria-label="Editorial queue" className={panel}>
            <h2 className={heading}>Queue</h2>
            {!workspace.queue.items.length && <p>No cases on this page.</p>}
            <ul className="mt-3 space-y-2">
              {workspace.queue.items.map(item => (
                <li key={item.id}>
                  <Link
                    href={{ pathname: "/editorial/", query: { ...(after && { after }), case: item.id } }}
                    aria-current={item.id === caseId ? "page" : undefined}
                    className={`block rounded-lg border p-3 ${item.id === caseId ? "border-acd-border-green bg-acd-green-pale" : "border-acd-border hover:border-acd-control"}`}
                  >
                    <span className="block font-semibold">{item.title}</span>
                    <span className="block text-sm text-acd-muted">{item.company}</span>
                    <span className="block text-sm capitalize text-acd-green">{label(item.review_status)} · {item.proposal_count} {item.proposal_count === 1 ? "proposal" : "proposals"}</span>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap gap-4 text-sm font-semibold text-acd-green">
              {after && <Link href="/editorial/" className="underline">First page</Link>}
              {workspace.queue.nextAfter && <Link href={{ pathname: "/editorial/", query: { after: workspace.queue.nextAfter } }} className="underline">Next page</Link>}
            </div>
          </nav>
          {workspace.detail ? (
            <div className="grid gap-4 xl:grid-cols-2">
              <section className={panel}><Evidence detail={workspace.detail} /></section>
              <section className={panel}><Proposals detail={workspace.detail} /></section>
            </div>
          ) : (
            <p className={panel}>{caseId ? "This case is unavailable." : "Select a case to inspect its evidence and proposals."}</p>
          )}
        </div>
      )}
    </div>
  );
}
