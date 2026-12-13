import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { CAREER_AREAS } from "@/data/career-taxonomy";
import { isOwnerReviewDeployment } from "../../../tools/acd/backend/preview-postgres-config";
import ReviewForm from "./ReviewForm";
import PreviewOperations, { loadPreviewOperations } from "./PreviewOperations";
import { localEditorial, type CaseDetail, type QueueItem } from "./local-editorial";
import "./editorial.css";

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

function Evidence({ current }: { current: NonNullable<CaseDetail["current"]> }) {
  const { title, company, sourceUrl, evidence } = current.input;
  const href = sourceLink(sourceUrl);

  return (
    <>
      <div className="col-span-full">
        <p className="break-all font-mono text-xs text-acd-muted">{current.id}</p>
        <h2 className={`${heading} mt-2 break-words`}>{title}</h2>
        <p className="mt-1 font-semibold text-acd-green">{company}</p>
        <p className="mt-2 text-sm capitalize text-acd-muted">{label(current.review_status)}</p>
      </div>
      <div className="space-y-4">
        <section className={panel}>
          <h3 className="font-semibold">Source &amp; availability</h3>
          <dl className="mt-3 grid gap-3 text-sm">
            <div><dt className="font-semibold">Source record</dt><dd className="capitalize">{current.kind}</dd></div>
            <div><dt className="font-semibold">Source URL</dt>
              <dd className="break-all">{href ? <a className="text-acd-green underline" href={href} target="_blank" rel="noreferrer">{href}</a> : "Unavailable"}</dd>
            </div>
            <div><dt className="font-semibold">Source revision</dt><dd className="break-all font-mono text-xs">{current.source_revision}</dd></div>
            <div><dt className="font-semibold">Evidence revision</dt><dd className="break-all font-mono text-xs">{current.evidence_revision}</dd></div>
          </dl>
        </section>
        <section className={panel}>
          <h3 className="font-semibold">Source evidence</h3>
          {evidence.summary && <p className="mt-2 rounded-lg bg-acd-green-pale p-3">{evidence.summary}</p>}
          {evidence.aboutRole && <p className="mt-2">{evidence.aboutRole}</p>}
          {([["Responsibilities", evidence.responsibilities], ["Requirements", evidence.requirements]] as const).map(([name, items]) =>
            items.length > 0 && <section key={name} className="mt-4">
              <h4 className="font-semibold">{name}</h4>
              <ul className="mt-1 list-disc space-y-1 pl-5">{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
            </section>
          )}
        </section>
      </div>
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={heading}>Editorial proposals</h2>
        <span className="rounded-md bg-acd-green-pale px-2 py-1 text-xs font-semibold text-acd-green">Advisory only</span>
      </div>
      {!detail.proposals.length && <p>No evidence-bound proposals yet.</p>}
      {detail.proposals.map(({ id, source_revision, evidence_revision, envelope }, index) => {
        const { proposal, citations } = envelope;
        const result = proposal.result;
        const current = detail.current?.source_revision === source_revision && detail.current.evidence_revision === evidence_revision;
        const mapping = result.kind === "mapped" ? result.classification : null;
        const area = mapping && CAREER_AREAS.find(item => item.id === mapping.areaId);
        const subcategory = area && mapping && area.subcategories.find(item => item.id === mapping.subcategoryId);
        const proposalSource = proposal.producer.model === "offline-human-evidence-replay"
          ? "Offline evidence review" : proposal.producer.model ?? proposal.producer.actorId;
        return (
          <article key={id} className="mt-4 rounded-xl border border-acd-border p-4">
            <h3 className="font-semibold">Proposal {index + 1} · {current ? "Current evidence" : "Earlier evidence"}</h3>
            <p className="mt-1 text-sm text-acd-muted">Proposal source · {proposalSource}</p>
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
    </>
  );
}

function ReviewStatus({ detail }: { detail: CaseDetail }) {
  const { current, decisions } = detail;
  const decision = decisions.find(item => item.id === current?.decision_id);
  const currentProposals = detail.proposals.filter(item =>
    item.source_revision === current?.source_revision && item.evidence_revision === current?.evidence_revision);
  const checks = [
    ["Eligibility decision", decision ? label(decision.request.eligibility) : "Awaiting a recorded decision"],
    ["Classification decision", decision ? label(decision.request.action) : "Awaiting a recorded decision"],
    ["Evidence revision", currentProposals.length ? `${currentProposals.length} ${currentProposals.length === 1 ? "proposal" : "proposals"} on the current revision` : "No proposal on the current revision"],
    ...(current?.conflicting ? [["Conflicting proposals", "Review required"]] : []),
    ...(current?.legal_required ? [["Investment Legal", "Acknowledgement required on the review form"]] : []),
  ];
  return <aside aria-label="Editorial readiness and audit" className="space-y-4 xl:col-start-2 xl:row-start-2">
    <section className={panel}>
      <h3 className="font-semibold">Publication readiness</h3>
      <p className="mt-2 rounded-lg bg-acd-green-pale px-3 py-2 text-sm capitalize">{current ? label(current.publication_readiness) : "No current source record"}</p>
      <dl className="mt-3 divide-y divide-acd-border text-sm">
        {checks.map(([name, value]) => <div key={name} className="py-2">
          <dt className="font-semibold">{name}</dt><dd className="text-acd-muted">{value}</dd>
        </div>)}
      </dl>
    </section>
    <section className={panel}>
      <h3 className="font-semibold">Publication approval</h3>
      <p className="mt-2 text-sm">Publication approval is unavailable in this workspace. It requires a separate authorised action.</p>
    </section>
    <section className={panel}>
      <h3 className="font-semibold">Audit trail</h3>
      {!decisions.length && <p className="mt-2 text-sm">No recorded decisions.</p>}
      {detail.decisions.map(({ id, actor_id, recorded_at, request }) => (
        <article key={id} className="mt-3 border-t border-acd-border pt-3">
          <h4 className="font-semibold capitalize">{label(request.action)} · {label(request.eligibility)}</h4>
          <p className="break-words text-sm">{request.reason}</p>
          <p className="text-sm text-acd-muted">{actor_id} · <time dateTime={recorded_at}>{recorded_at}</time></p>
        </article>
      ))}
    </section>
  </aside>;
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

export default async function EditorialPage({ searchParams }: {
  searchParams: Promise<{ after?: string; case?: string; status?: string; q?: string }>;
}) {
  const params = await searchParams;
  const after = typeof params.after === "string" ? params.after : "";
  const caseId = typeof params.case === "string" ? params.case : "";
  const status = typeof params.status === "string" ? params.status : "";
  const query = typeof params.q === "string" ? params.q.trim().slice(0, 120) : "";
  const workspace = await loadWorkspace(after, caseId);
  if (!workspace) {
    if (!isOwnerReviewDeployment(process.env)) notFound();
    const operations = await loadPreviewOperations();
    if (operations.state === "forbidden") notFound();
    if (operations.state === "reviewer" && operations.data) return <PreviewOperations data={operations.data} />;
    return <section className="mx-auto max-w-3xl px-4 py-12 sm:px-8">
      <h1 className="font-serif text-4xl">Editorial workspace</h1>
      {operations.state === "guest" ? <>
        <p className="mt-3 text-acd-muted">Log in with your authorised Africa Career Desk account to open the workspace.</p>
        <Link href="/account/start/?next=editorial" className="mt-5 inline-flex min-h-11 items-center rounded-lg bg-acd-green px-4 font-semibold text-white">Log in</Link>
      </> : <p role="alert" className="mt-3 text-acd-muted">The editorial workspace is temporarily unavailable. Please try again.</p>}
    </section>;
  }

  function queueHref(cursor: string, filter: string, selected = "") {
    return { pathname: "/editorial/", query: {
      ...(cursor && { after: cursor }), ...(filter && { status: filter }),
      ...(query && { q: query }), ...(selected && { case: selected }),
    } };
  }

  const items = workspace.queue?.items ?? [];
  const needle = query.toLocaleLowerCase();
  const matches = items.filter(item => [item.title, item.company, item.id].some(value => value.toLocaleLowerCase().includes(needle)));
  const counts = new Map<string, number>();
  for (const item of matches) counts.set(item.review_status, (counts.get(item.review_status) ?? 0) + 1);
  const groups = [["", matches.length] as const, ...Array.from(counts).sort(([a], [b]) => a.localeCompare(b))];
  const visible = status ? matches.filter(item => item.review_status === status) : matches;

  return (
    <div className="editorial-workspace bg-acd-surface">
      <header className="bg-acd-navy text-white">
        <div className="mx-auto flex max-w-[1560px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
          <Image src="/brand/logo-arch-dark.svg" alt="Africa Career Desk" width={198} height={32} className="h-8 w-auto" />
          <h1 className="border-l border-white/35 pl-4 text-sm font-semibold">Editorial workspace</h1>
          <p className="text-xs text-white/85">Private · authorised editors only</p>
          <span className="rounded-md bg-acd-caution-bg px-2 py-1 text-xs font-semibold text-acd-caution sm:ml-auto">Local review</span>
        </div>
      </header>
      <p className="border-b border-acd-border bg-white px-4 py-2 text-sm text-acd-muted sm:px-6">
        A failed source check is never treated as a closure. Review decisions do not publish vacancies.
      </p>
      {"error" in workspace ? <p className="p-6" role="alert">The local editorial service is unavailable. Check the disposable session and retry.</p> : (
        <div className="mx-auto grid max-w-[1560px] items-start lg:grid-cols-[190px_300px_minmax(0,1fr)] xl:grid-cols-[228px_340px_minmax(0,1fr)]">
          <nav aria-label="Queue status filters" className="border-b border-acd-border bg-white p-4 lg:border-r lg:border-b-0">
            <h2 className="mb-2 text-xs font-semibold tracking-wide text-acd-muted uppercase">Queue</h2>
            <div className="flex flex-wrap gap-2 lg:grid">
              {groups.map(([key, count]) => <Link key={key} href={queueHref(after, key, caseId)}
                aria-current={status === key ? "true" : undefined}
                className={`flex min-h-11 items-center justify-between gap-3 rounded-lg px-3 text-sm capitalize ${status === key ? "bg-acd-green-pale font-semibold text-acd-green" : "hover:bg-acd-green-pale"}`}>
                {key ? label(key) : "All statuses"} <span className="text-xs text-acd-muted">{count}</span>
              </Link>)}
            </div>
          </nav>
          <nav aria-label="Editorial queue" className="min-w-0 border-b border-acd-border lg:border-r lg:border-b-0">
            <form method="get" action="/editorial/" className="border-b border-acd-border p-4">
              {after && <input type="hidden" name="after" value={after} />}
              {status && <input type="hidden" name="status" value={status} />}
              {caseId && <input type="hidden" name="case" value={caseId} />}
              <label htmlFor="editorial-search" className="text-sm font-semibold">Search cases on this page</label>
              <div className="mt-2 flex gap-2">
                <input id="editorial-search" type="search" name="q" defaultValue={query} maxLength={120}
                  className="min-h-11 min-w-0 flex-1 rounded-lg border border-acd-control bg-white px-2" />
                <button type="submit" className="min-h-11 rounded-lg bg-acd-green px-3 text-sm font-semibold text-white">Search</button>
              </div>
              <p className="mt-2 text-xs text-acd-muted">{visible.length} of {items.length} cases on this page</p>
            </form>
            {!visible.length && <p className="p-4 text-sm">No cases match this page’s filters.</p>}
            <ul>
              {visible.map(item => (
                <li key={item.id} className="border-b border-acd-border">
                  <Link href={queueHref(after, status, item.id)} aria-current={item.id === caseId ? "page" : undefined}
                    className={`block break-words px-4 py-3 ${item.id === caseId ? "bg-white ring-2 ring-inset ring-acd-green" : "hover:bg-acd-green-pale"}`}>
                    <span className="block font-semibold">{item.title}</span>
                    <span className="block break-all text-xs text-acd-muted">{item.id} · {item.company}</span>
                    <span className="mt-2 inline-flex rounded-md bg-acd-green-pale px-2 py-1 text-xs font-semibold text-acd-green capitalize">{label(item.review_status)}</span>
                    {item.legal_required && <span className="mt-2 ml-1 inline-flex rounded-md bg-acd-caution-bg px-2 py-1 text-xs text-acd-caution">Legal review</span>}
                  </Link>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-4 p-4 text-sm font-semibold text-acd-green">
              {after && <Link href={queueHref("", status)} className="underline">First page</Link>}
              {workspace.queue.nextAfter && <Link href={queueHref(workspace.queue.nextAfter, status)} className="underline">Next page</Link>}
            </div>
          </nav>
          <div className="min-w-0 p-4 sm:p-6">
            {workspace.detail ? (
              <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(215px,0.56fr)]">
                {workspace.detail.current ? <Evidence current={workspace.detail.current} />
                  : <p className={`${panel} col-span-full`}>This case has no current source record.</p>}
                <section className={panel}><Proposals detail={workspace.detail} /></section>
                <ReviewStatus detail={workspace.detail} />
              </div>
            ) : (
              <p className={panel}>{caseId ? "This case is unavailable." : "Select a case to inspect its evidence and proposals."}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
