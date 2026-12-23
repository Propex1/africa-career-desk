import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  if (process.env.NEXT_PUBLIC_ACD_CATALOGUE_ONLY === "1" || (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_GIT_COMMIT_REF === "acd2/owner-review")) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/newsletter", "/api/subscribe"] },
    sitemap: "https://www.africacareerdesk.com/sitemap.xml",
  };
}
