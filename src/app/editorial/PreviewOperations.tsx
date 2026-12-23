import Link from "next/link";
import { previewReviewerRequest } from "@/lib/preview-candidate-session";

type Operations = {
  run: { day: string; state: string; source_checks: { sourceId: string; outcome: string; observations: number; issues: string[];
    research?: { employersCompleted: number; employersExpected: number; researchLeads: number;
      officialAdditions: number; leadsAwaitingOfficialMatch: number } }[] } | null;
  routing: Record<string, number>;
  cases: { id: string; title: string; company: string; outcome: string; reason: string; inference: string;
    readiness: string; published_slug?: string | null; morning_check: string | null; internal_queue: string | null }[];
  employerIntake: { awaitingSource: number; linked: number };
};

export async function loadPreviewOperations() {
  return previewReviewerRequest("GET", async (subject, pool) => {
    const { rows: [row] } = await pool.query<{ dashboard: Operations | null }>(
      "SELECT acd.preview_editorial_operations($1) AS dashboard", [subject],
    );
    return row?.dashboard ?? null;
  }, true).catch(() => ({ state: "unavailable" } as const));
}

const status = (value: string) => value.replaceAll("-", " ");

export default function PreviewOperations({ data }: { data: Operations }) {
  const research = data.run?.source_checks.find(check => check.research)?.research;
  return <section className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-8">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="mb-2 text-sm font-semibold text-acd-green">Protected shadow operations</p>
        <h1 className="font-serif text-4xl">Editorial workspace</h1>
      </div>
      <Link className="font-semibold text-acd-green underline" href="/research-preview/">Research drafts</Link>
      <Link className="font-semibold text-acd-green underline" href="/editorial/employer-enquiries/">Employer enquiries</Link>
    </header>
    <div className="rounded-xl border border-acd-border bg-white p-5 text-sm">
      <h2 className="font-semibold">Employer vacancies</h2>
      <p className="mt-2">{data.employerIntake.awaitingSource} awaiting an independent source · {data.employerIntake.linked} linked to a discovery</p>
    </div>
    {data.run ? <>
      <div className="rounded-xl border border-acd-border bg-white p-5">
        <h2 className="font-serif text-xl">Run {data.run.day}</h2>
        <p className="mt-2 text-sm capitalize">{data.run.state} · {data.routing.accepted ?? 0} included · {data.routing.excluded ?? 0} excluded · {data.routing.review ?? 0} in review · {data.routing.blocked ?? 0} held</p>
        {research && <p className="mt-2 text-sm">
          Research covered {research.employersCompleted}/{research.employersExpected} employers · {research.researchLeads} leads · {research.officialAdditions} official additions · {research.leadsAwaitingOfficialMatch} awaiting an official match
        </p>}
        <ul className="mt-3 space-y-2 text-sm">
          {data.run.source_checks.map(check => <li key={check.sourceId}>
            <strong>{check.sourceId}</strong> · {status(check.outcome)} · {check.observations} observations
            {check.issues.map((issue, i) => <p key={i} className="mt-1 text-acd-muted">{issue}</p>)}
          </li>)}
        </ul>
      </div>
      <div className="overflow-x-auto rounded-xl border border-acd-border bg-white">
        <table className="w-full text-left text-sm">
          <caption className="px-4 py-3 text-left font-semibold">Latest discoveries and editorial gates</caption>
          <thead className="bg-acd-green-pale"><tr>
            {['Vacancy', 'Decision', 'Internal queue', 'Verification and approval'].map(column => <th key={column} scope="col" className="px-4 py-2">{column}</th>)}
          </tr></thead>
          <tbody>{data.cases.map(item => <tr key={item.id} className="border-t border-acd-border align-top">
            <th scope="row" className="px-4 py-3 font-semibold">{item.title}<span className="block font-normal text-acd-muted">{item.company}</span></th>
            <td className="px-4 py-3 capitalize">{status(item.outcome)}<span className="block text-acd-muted">{status(item.reason)}</span></td>
            <td className="px-4 py-3 capitalize">{item.internal_queue ? status(item.internal_queue) : '—'}</td>
            <td className="px-4 py-3 capitalize">{status(item.readiness)}<span className="block text-acd-muted">
              {item.morning_check ? 'Morning check · ' + status(item.morning_check) : 'Awaiting morning check'}
              {' · Inference ' + status(item.inference)}
            </span>
            {item.published_slug && <Link className="mt-1 block normal-case text-acd-green underline"
              href={`/jobs/${encodeURIComponent(item.published_slug)}/`}>View published vacancy</Link>}
            </td>
          </tr>)}</tbody>
        </table>
      </div>
    </> : <p className="text-sm text-acd-muted">No hosted shadow runs have been recorded.</p>}
  </section>;
}
