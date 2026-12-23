import jobSlugRedirects from "./src/data/job-slug-redirects.json";
import type { NextConfig } from "next";
import { OPEN_APPLICATIONS_SECTION, OTHER_OPPORTUNITIES_PATH, PROGRAMMES_SECTION } from "./src/lib/provider-paths";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

import { hostedCatalogue } from "./src/lib/catalogue-deployment";

const catalogueOnly = hostedCatalogue(process.env);
const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_ACD_CATALOGUE_ONLY: catalogueOnly ? "1" : "0" },
  async headers() {
    return catalogueOnly || (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_GIT_COMMIT_REF === "acd2/owner-review") ? [{ source: "/:path*", headers: [
      { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
      { key: "Referrer-Policy", value: catalogueOnly ? "no-referrer" : "same-origin" },
    ] }] : [];
  },
  allowedDevOrigins: ["127.0.0.1"],
  trailingSlash: true,
  async redirects() {
    return [
      { source: "/programmes/", destination: `${OTHER_OPPORTUNITIES_PATH}#${PROGRAMMES_SECTION}`, permanent: true },
      { source: "/open-applications/", destination: `${OTHER_OPPORTUNITIES_PATH}#${OPEN_APPLICATIONS_SECTION}`, permanent: true },
      ...Object.entries(jobSlugRedirects).map(([from, to]) => ({
        source: `/jobs/${from}/`,
        destination: `/jobs/${to}/`,
        permanent: true,
      })),
    ];
  },
};

export default function config(phase: string): NextConfig {
  if (phase !== PHASE_DEVELOPMENT_SERVER || !process.env.ACD_LOCAL_RELEASE_CANDIDATE_PORT) return nextConfig;
  const candidate = Number(process.env.ACD_LOCAL_RELEASE_CANDIDATE_PORT);
  const editorial = Number(process.env.ACD_LOCAL_RELEASE_EDITORIAL_PORT);
  if (![candidate, editorial].every(port => Number.isInteger(port) && port > 1023 && port <= 65535)) {
    throw new Error("Local release requires both loopback service ports");
  }
  return { ...nextConfig, async rewrites() {
    return [
      { source: "/api/acd-local/editorial/:path*/", destination: `http://127.0.0.1:${editorial}/v1/:path*` },
      { source: "/api/acd-local/:path*/", destination: `http://127.0.0.1:${candidate}/v1/:path*` },
    ];
  } };
}
