import type { Metadata } from "next";
import { notFound } from "next/navigation";
import ProviderOpportunityDetail from "@/components/ProviderOpportunityDetail";
import { OPEN_APPLICATIONS } from "@/data/opportunities";
import { canonicalPath } from "@/lib/seo";

type Props = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return OPEN_APPLICATIONS.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const item = OPEN_APPLICATIONS.find(opportunity => opportunity.slug === slug);
  if (!item) return {};
  return {
    title: `${item.company} | Open Applications | Africa Career Desk`,
    description: item.summary,
    alternates: { canonical: canonicalPath(`/open-applications/${item.slug}/`) },
  };
}

export default async function Page({ params }: Props) {
  const { slug } = await params;
  const item = OPEN_APPLICATIONS.find(opportunity => opportunity.slug === slug);
  if (!item) notFound();
  return <ProviderOpportunityDetail opportunity={item} />;
}
