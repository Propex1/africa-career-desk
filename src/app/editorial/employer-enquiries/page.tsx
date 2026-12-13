import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { listPreviewEmployerEnquiries } from "@/lib/preview-employer-intake";

export const metadata: Metadata = {
  title: "Employer enquiries | Editorial workspace",
  robots: { index: false, follow: false },
  referrer: "same-origin",
};

const path = "/editorial/employer-enquiries/";
const pageSize = 50;
const dates = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Zurich" });
const tab = "rounded-lg px-4 py-2 font-semibold";
const button = "min-h-11 rounded-lg border border-acd-control px-3 font-semibold text-acd-green hover:bg-acd-green-pale";

export default async function EmployerEnquiriesPage({ searchParams }: {
  searchParams: Promise<{ status?: string; page?: string }>;
}) {
  const query = await searchParams;
  const reviewed = query.status === "reviewed";
  const requested = Number(query.page);
  const page = Number.isInteger(requested) && requested >= 1 && requested <= 100 ? requested : 1;
  const rows = await listPreviewEmployerEnquiries(reviewed, (page - 1) * pageSize);
  if (!rows) notFound();

  const link = (next: number) => path + "?" + new URLSearchParams({
    status: reviewed ? "reviewed" : "pending", page: String(next),
  });

  return <section className="mx-auto max-w-[1000px] space-y-5 px-4 py-8 sm:px-8 sm:py-12">
    <div>
      <p className="mb-2 text-sm font-semibold text-acd-green">Editorial workspace</p>
      <h1 className="font-serif text-4xl">Employer enquiries</h1>
      <p className="mt-3 max-w-[640px] text-acd-muted">Review vacancy submissions and promotion enquiries. Verify official vacancies through the editorial workflow before adding them to the job board.</p>
    </div>
    <nav aria-label="Enquiry status" className="flex gap-1 border-b border-acd-border pb-2">
      <Link className={`${tab} ${!reviewed ? "bg-acd-green-pale text-acd-green" : "text-acd-muted"}`} aria-current={!reviewed ? "page" : undefined} href={path}>Pending</Link>
      <Link className={`${tab} ${reviewed ? "bg-acd-green-pale text-acd-green" : "text-acd-muted"}`} aria-current={reviewed ? "page" : undefined} href={path + "?status=reviewed"}>Reviewed</Link>
    </nav>
    {!rows.length && <p className="rounded-2xl border border-acd-border bg-white p-5 text-acd-muted">
      {reviewed ? "No enquiries have been marked reviewed." : "There are no enquiries waiting for review."}
    </p>}
    {rows.slice(0, pageSize).map(row => <article key={row.receipt} className="space-y-4 rounded-[18px] border border-acd-border bg-white p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-acd-green">{row.intent === "vacancy" ? "Vacancy submission" : row.intent === "promotion" ? "Promotion enquiry" : "Recruitment enquiry"}</p>
          <h2 className="mt-1 break-words font-serif text-2xl">{row.organisation}</h2>
        </div>
        <time dateTime={row.received_at.toISOString()} className="text-sm text-acd-muted">{dates.format(row.received_at)}</time>
      </div>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="font-semibold">Contact name</dt><dd className="break-words">{row.contact_name ?? "Not provided"}</dd></div>
        <div><dt className="font-semibold">Work email</dt><dd className="break-all">{row.contact_email}</dd></div>
        {row.vacancy_url && <div className="sm:col-span-2"><dt className="font-semibold">Vacancy link</dt><dd className="break-all">{row.vacancy_url}</dd></div>}
        {row.message && <div className="sm:col-span-2">
          <dt className="font-semibold">{row.intent === "vacancy" ? "Additional information" : "Message"}</dt>
          <dd className="whitespace-pre-wrap break-words">{row.message}</dd>
        </div>}
        <div className="sm:col-span-2"><dt className="font-semibold">Reference</dt><dd className="break-all font-mono text-xs">{row.receipt}</dd></div>
      </dl>
      {row.mail.length > 0 && <details className="rounded-lg border border-acd-border p-3 text-sm">
        <summary className="cursor-pointer font-semibold">Submission emails</summary>
        {row.mail.map(mail => <section key={mail.kind} className="mt-3 space-y-1 border-t border-acd-border pt-3">
          <h3 className="font-semibold">{mail.kind === "notification" ? "ACD notification" : "Employer acknowledgement"} · {
            mail.provider_accepted_at ? "Accepted by Resend" : mail.delivery_failed_at ? "Delivery failed" : mail.delivery_requested_at ? "Queued"
              : mail.simulated_at ? "Simulated" : "Pending simulation"
          }</h3>
          <p className="break-all text-acd-muted">To <span className="font-medium text-acd-navy">{mail.recipient}</span></p>
          <p className="font-semibold">{mail.subject}</p>
          <p className="whitespace-pre-wrap break-words">{mail.body}</p>
          {mail.attempts && <ul className="space-y-1 text-xs text-acd-muted">
            {mail.attempts.map(attempt => <li key={attempt.attempt} className="break-all">
              Attempt {attempt.attempt} · {attempt.status}{attempt.provider_http_status ? ` · HTTP ${attempt.provider_http_status}` : ""}
              {attempt.provider_code ? ` · ${attempt.provider_code}` : ""}{attempt.provider_message_id ? ` · ${attempt.provider_message_id}` : ""}
            </li>)}
          </ul>}
        </section>)}
        {row.mail.some(mail => mail.delivery_requested_at
          ? !mail.provider_accepted_at && !mail.delivery_failed_at : !mail.simulated_at) && <form className="mt-3" method="post" action={path + "review/"}>
          <input type="hidden" name="receipt" value={row.receipt} />
          <input type="hidden" name="reviewed" value={reviewed ? "yes" : "no"} />
          <button className={button} type="submit" name="operation" value="retry">Retry pending emails</button>
        </form>}
      </details>}
      {row.closed_at ? <p className="text-sm text-acd-muted">Reviewed {dates.format(row.closed_at)}</p> : <form method="post" action={path + "review/"}>
        <input type="hidden" name="receipt" value={row.receipt} />
        <button type="submit" name="operation" value="close" className={button}>Mark reviewed</button>
      </form>}
    </article>)}
    {(page > 1 || rows.length > pageSize) && <nav className="flex gap-3" aria-label="Enquiry pages">
      {page > 1 && <Link className={tab} href={link(page - 1)}>Previous page</Link>}
      {rows.length > pageSize && page < 100 && <Link className={tab} href={link(page + 1)}>Next page</Link>}
    </nav>}
  </section>;
}
