import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import Image from "next/image";
import StartSession from "./StartSession";

export const metadata: Metadata = { title: "Candidate test session", robots: { index: false, follow: false } };

export default async function StartPage({ searchParams }: { searchParams: Promise<{ mode?: string }> }) {
  if (process.env.NODE_ENV !== "development" || !process.env.ACD_LOCAL_RELEASE_SESSION_FILE) notFound();
  const signup = (await searchParams).mode === "signup";
  return <section className="mx-auto grid max-w-[1180px] gap-6 px-4 py-10 sm:px-8 md:grid-cols-2">
    <div className="mx-auto flex w-full max-w-[400px] flex-col justify-center">
      <h1 className="font-serif text-[34px] font-medium md:text-[44px]">{signup ? "Create your account" : "Welcome back"}</h1>
      <p className="mt-2 text-acd-muted">{signup ? "Free. You can still browse and apply without one." : "Log in to see the jobs picked for you."}</p>
      <p className="mt-5 rounded-xl bg-acd-green-pale p-3 text-sm">Local rehearsal. Continue with the test identity assigned to this browser.</p>
      <StartSession />
      <Link href="/" className="mt-3 inline-flex min-h-11 items-center font-semibold text-acd-green underline">Browse jobs</Link>
    </div>
    <aside className="relative isolate hidden overflow-hidden rounded-[18px] bg-linear-to-br from-acd-green-mid via-acd-green to-acd-green-dark px-10 py-16 text-white md:block">
      <Image src="/brand/africa-map-dots-light.svg" alt="" width={536} height={569}
        className="pointer-events-none absolute inset-0 -z-10 m-auto w-[85%] opacity-20" />
      <h2 className="font-serif text-4xl">{signup ? "Your next finance role in Africa starts here." : "Pick up where you left off."}</h2>
      <p className="mt-3">Your matches, saved roles and job preferences, all in one place.</p>
    </aside>
  </section>;
}
