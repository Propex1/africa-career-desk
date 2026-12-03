import type { Metadata } from "next";
import Image from "next/image";
import { CAREER_AREAS } from "@/data/career-taxonomy";
import EmployerContact from "./EmployerContact";

export const metadata: Metadata = {
  title: "For Employers | Africa Career Desk",
  description: "Connect with a specialised community of finance, investment and banking professionals across Africa.",
  alternates: { canonical: "/for-employers/" },
};

const roleTypeCount = CAREER_AREAS.reduce((count, area) => count + area.subcategories.length, 0);

export default function ForEmployersPage() {
  return (
    <EmployerContact localIntake={process.env.NODE_ENV === "development" && Boolean(process.env.ACD_LOCAL_RELEASE_CANDIDATE_PORT)}>
      <section className="mx-auto grid max-w-[1180px] items-center gap-8 px-4 py-12 sm:px-8 md:grid-cols-2 md:py-16">
        <div>
          <h1 className="font-serif text-[34px] leading-tight font-medium tracking-tight md:max-w-[480px] md:text-[64px]">Reach Africa&apos;s finance talent.</h1>
          <p className="mt-4 max-w-md text-lg text-acd-green-body">
            Connect with a specialised community of finance, investment and banking professionals across Africa.
          </p>
          <button type="button" data-enquiry="" className="employer-primary mt-6 min-w-[170px]">Get in touch</button>
        </div>
        <div className="relative mx-auto grid aspect-square w-full max-w-[520px] place-items-center rounded-full border border-dashed border-acd-border-green bg-radial from-acd-green-tint/50 to-transparent">
          <Image alt="" src="/brand/africa-map-dots-navy.svg" width={536} height={569} className="h-auto w-[90%]" />
          <p className="absolute right-0 top-[57%] rounded-full border border-acd-border bg-white px-3 py-2 text-xs font-semibold shadow-sm">
            {CAREER_AREAS.length} career areas · {roleTypeCount} role types
          </p>
          <p className="absolute bottom-[11%] left-0 rounded-full border border-acd-border bg-white px-3 py-2 text-xs font-semibold shadow-sm">
            Editorially reviewed roles
          </p>
        </div>
      </section>

      <ul aria-label="Career areas" className="flex flex-wrap justify-center gap-x-5 gap-y-2 border-y border-acd-border bg-white px-4 py-4 font-serif text-sm italic sm:text-base">
        {CAREER_AREAS.map((area) => <li key={area.id}>{area.label}</li>)}
      </ul>

      <section className="mx-auto max-w-[1180px] px-4 py-12 sm:px-8 md:py-18">
        <h2 className="mb-6 font-serif text-[32px] font-medium md:text-[40px]">What we offer</h2>
        <div className="grid gap-6 md:grid-cols-2">
          <article className="flex flex-col rounded-[18px] border border-acd-border bg-white p-6 md:min-h-[312px] md:p-8">
            <h3 className="font-serif text-[24px] font-medium">Job listings</h3>
            <p className="mt-2 text-acd-green-body">List your finance and investment vacancies on Africa Career Desk for free, subject to editorial review.</p>
            <ul className="mt-4 list-disc space-y-2 pl-5 text-acd-green-body marker:text-acd-green">
              <li>Free standard listing for relevant roles</li>
              <li>Reviewed by our editorial team and linked to your official application page</li>
              <li>Found by candidates searching by career area, country and experience</li>
            </ul>
            <button type="button" data-enquiry="vacancy" className="employer-link mt-auto self-start pt-4">Submit a vacancy</button>
          </article>
          <article className="flex flex-col rounded-[18px] border border-acd-border bg-white p-6 md:min-h-[312px] md:p-8">
            <h3 className="font-serif text-[24px] font-medium">Vacancy promotion</h3>
            <p className="mt-2 text-acd-green-body">Tell us about the extra visibility you&apos;re looking for and discuss options with the ACD team.</p>
            <button type="button" data-enquiry="promotion" className="employer-link mt-auto self-start pt-4">Promote a vacancy</button>
          </article>
        </div>
      </section>

      <section className="bg-acd-navy text-white">
        <div className="relative isolate mx-auto max-w-[1180px] overflow-hidden px-4 py-12 sm:px-8 md:py-20">
          <Image alt="" src="/brand/africa-map-dots-light.svg" width={536} height={569} className="pointer-events-none absolute -top-16 right-4 -z-10 w-56 opacity-20" />
          <h2 className="mb-6 font-serif text-[28px] font-medium">Why Africa Career Desk</h2>
          <dl className="grid gap-5 md:grid-cols-3">
            <div><dt className="font-semibold">Focused audience</dt><dd>Professionals in finance, investment, banking and financial leadership.</dd></div>
            <div><dt className="font-semibold">Curated platform</dt><dd>Relevant opportunities, editorially reviewed and linked to official application sources.</dd></div>
            <div><dt className="font-semibold">Africa-focused reach</dt><dd>Coverage across African markets and international roles with an Africa mandate.</dd></div>
          </dl>
        </div>
      </section>

      <section className="mx-auto my-10 max-w-[1180px] px-4 sm:px-8 md:my-16">
        <div className="grid items-center gap-5 rounded-[18px] border border-acd-border-green bg-acd-green-pale p-8 md:grid-cols-[1fr_auto] md:p-12">
          <div>
            <h2 className="font-serif text-[28px] font-medium md:text-[36px]">Interested in working with us?</h2>
            <p className="mt-2 text-acd-green-body">Tell us about your hiring needs.</p>
          </div>
          <button type="button" data-enquiry="" className="employer-primary min-w-[170px] justify-self-start">Get in touch</button>
        </div>
      </section>
    </EmployerContact>
  );
}
