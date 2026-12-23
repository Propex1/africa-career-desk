import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  if (process.env.NEXT_PUBLIC_ACD_CATALOGUE_ONLY === "1") return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/newsletter", "/api/subscribe"] },
    sitemap: "https://www.africacareerdesk.com/sitemap.xml",
  };
}
