import { integrationReviewEnabled } from "@/lib/integration-review";
import type { Metadata } from "next";
import "./fonts.css";
import "./globals.css";
import "./mobile-density.css";
import "./jobs-preview.css";
import PublicChrome from "./account/onboarding/PublicChrome";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import DemoBanner from "@/components/DemoBanner";
import NewsletterPromptProvider from "@/components/NewsletterPromptProvider";
import { NewsletterRehearsalProvider } from "@/components/NewsletterRehearsal";
import { ReleaseFeatures } from "@/components/ReleaseFeatures";
import { candidateInterfaceEnabled, localCandidateInterfaceEnabled } from "@/lib/candidate-session";
import { previewRuntimeConfig } from "@/lib/preview-candidate-session";
import { NEWSLETTER_AUTO_PROMPT_ENABLED, NEWSLETTER_ENABLED } from "@/lib/features";
import { ACD_SITE_URL } from "@/lib/seo";
import { isOwnerReviewDeployment } from "../../tools/acd/backend/preview-postgres-config";

export const metadata: Metadata = {
  metadataBase: new URL(ACD_SITE_URL),
  title: "Africa Career Desk",
  description:
    "Curated Africa-focused jobs, internships and programmes in finance, investment, infrastructure, climate, strategy and venture capital.",
  openGraph: {
    siteName: "Africa Career Desk",
    type: "website",
    title: "Africa Career Desk | Curated Africa-Focused Career Opportunities",
    description:
      "Curated Africa-focused jobs, internships and programmes in finance, investment, infrastructure, climate, strategy and venture capital.",
  },
  twitter: {
    card: "summary",
    title: "Africa Career Desk | Curated Africa-Focused Career Opportunities",
    description:
      "Curated Africa-focused jobs, internships and programmes in finance, investment, infrastructure, climate, strategy and venture capital.",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const ownerReview = isOwnerReviewDeployment(process.env);
  const catalogueOnly = process.env.NEXT_PUBLIC_ACD_CATALOGUE_ONLY === "1";
  const liveNewsletter = !catalogueOnly && !integrationReviewEnabled(process.env) && NEWSLETTER_ENABLED && !ownerReview && !localCandidateInterfaceEnabled();
  const preview = previewRuntimeConfig();
  const ownerEmailPreview = Boolean(preview?.ownerMail || preview?.multiMail);
  const simulatedNewsletter = ownerReview && ownerEmailPreview;
  const newsletter = liveNewsletter || simulatedNewsletter;
  const features = { candidate: candidateInterfaceEnabled(), newsletter };
  return (
    <html lang="en">
      <head>
        <link rel="preload" href="/fonts/acd/4b9bb515ce6d026f-s.p.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/acd/5611c55482296524-s.p.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/acd/26d4368bf94c0ec4-s.p.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      </head>
      <body className="min-h-screen flex flex-col">
        {catalogueOnly ? (
          <div className="bg-[#143b3a] px-4 py-2 text-center text-[13px] text-white">
            <span className="font-semibold">ACD2 preview</span>
            <span className="mx-2">·</span>Read-only catalogue
            <a className="ml-4 inline-block underline underline-offset-2" href="/research-preview/">Review research drafts</a>
            <a className="ml-4 inline-block underline underline-offset-2" target="_blank" rel="noopener noreferrer"
              href="https://africa-career-desk-git-acd2-owner-review-propex.vercel.app/account/start/">
              Open separate profile preview ↗
            </a>
          </div>
        ) : <DemoBanner />}
        <ReleaseFeatures value={features}>
          <NewsletterRehearsalProvider enabled={features.candidate && !newsletter && !ownerEmailPreview}>
            <PublicChrome>
              <Header />
              {newsletter && <NewsletterPromptProvider simulated={simulatedNewsletter}
                automatic={simulatedNewsletter || NEWSLETTER_AUTO_PROMPT_ENABLED}
                accountsAvailable={features.candidate} />}
            </PublicChrome>
            <main className="flex-1">{children}</main>
            <PublicChrome><Footer newsletter={newsletter} ownerEmailPreview={ownerEmailPreview} /></PublicChrome>
          </NewsletterRehearsalProvider>
        </ReleaseFeatures>
      </body>
    </html>
  );
}
