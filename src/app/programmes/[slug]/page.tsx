import type { Metadata } from "next";
import { notFound } from "next/navigation";
import ProviderOpportunityDetail from "@/components/ProviderOpportunityDetail";
import { PROGRAMMES } from "@/data/opportunities";
import { canonicalPath } from "@/lib/seo";

type Props = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return PROGRAMMES.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const item = PROGRAMMES.find(opportunity => opportunity.slug === slug);
  if (!item) return {};
  return {
    title: `${item.title} | Africa Career Desk`,
    description: item.summary,
    alternates: { canonical: canonicalPath(`/programmes/${item.slug}/`) },
  };
}

export default async function Page({ params }: Props) {
  const { slug } = await params;
  const item = PROGRAMMES.find(opportunity => opportunity.slug === slug);
  if (!item) notFound();
  return <ProviderOpportunityDetail opportunity={item} />;
}
