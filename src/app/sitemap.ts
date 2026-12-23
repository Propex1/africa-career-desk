import type { MetadataRoute } from "next";
import { jobsForDiscovery } from "@/lib/preview-job-visibility";
import { buildSitemap } from "@/lib/seo";
import { jobCategorySitemapEntries } from "@/lib/job-categories";
import { jobCountrySitemapEntries } from "@/lib/job-countries";

export default function sitemap(): MetadataRoute.Sitemap {
  return [...buildSitemap(jobsForDiscovery()), ...jobCategorySitemapEntries(), ...jobCountrySitemapEntries()];
}
