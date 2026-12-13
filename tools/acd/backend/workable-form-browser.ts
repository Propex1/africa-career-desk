import { createRequire } from "node:module";
import type { WorkableFormReader } from "./official-application.ts";

interface Locator {
  first(): Locator;
  filter(options: { has: Locator }): Locator;
  locator(selector: string): Locator;
  waitFor(options: { state: "visible" | "attached"; timeout: number }): Promise<void>;
}
interface BrowserPage {
  goto(url: string, options: { waitUntil: "domcontentloaded"; timeout: number }): Promise<{ ok(): boolean } | null>;
  url(): string;
  locator(selector: string): Locator;
  getByRole(role: "heading", options: { name: string; exact: boolean }): Locator;
}
interface Browser {
  newContext(options: { serviceWorkers: "block" }): Promise<{
    newPage(): Promise<BrowserPage>;
    route(pattern: string, handler: (route: {
      request(): { method(): string; url(): string; resourceType(): string; isNavigationRequest(): boolean };
      continue(): Promise<void>;
      abort(): Promise<void>;
    }) => Promise<void>): Promise<void>;
    close(): Promise<void>;
  }>;
  close(): Promise<void>;
}

const require = createRequire(import.meta.url);
const assetHosts = new Set(["d2y4rc9q318ytb.cloudfront.net", "dcvxs6ggqztsa.cloudfront.net", "workablehr.s3.amazonaws.com"]);
const assetTypes = new Set(["script", "stylesheet", "font", "image"]);

/** Optional reader for an existing Chromium installation and Playwright module. */
export async function openWorkableFormBrowser(executablePath: string) {
  const { chromium } = require(process.env.ACD_LOCAL_PLAYWRIGHT ?? "playwright") as {
    chromium: { launch(options: { executablePath: string; headless: boolean; timeout: number; env: NodeJS.ProcessEnv }): Promise<Browser> };
  };
  const env = { ...process.env };
  delete env.ACD_OPS_DIRECT_DATABASE_URL;
  const browser = await chromium.launch({ executablePath, headless: true, timeout: 10000, env });
  const read: WorkableFormReader = async (url, title) => {
    const expected = new URL(url);
    if (expected.origin !== "https://apply.workable.com" || expected.username || expected.password || expected.search || expected.hash
      || !/^\/[a-z0-9-]+\/j\/[\w-]+\/apply$/.test(expected.pathname)) return "identity-mismatch";
    const exact = (value: string) => value === url || value === url + "/";
    const context = await browser.newContext({ serviceWorkers: "block" });
    try {
      await context.route("**/*", async route => {
        const request = route.request();
        const target = new URL(request.url());
        const firstParty = target.protocol === "https:" && target.origin === expected.origin;
        const asset = target.protocol === "https:" && !target.port && assetHosts.has(target.hostname)
          && assetTypes.has(request.resourceType());
        if ((request.method() !== "GET" && request.method() !== "HEAD") || (!firstParty && !asset)
          || (request.isNavigationRequest() && !exact(target.href))) {
          await route.abort();
          return;
        }
        await route.continue();
      });
      const page = await context.newPage();
      const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 8000 });
      if (!response?.ok()) throw new Error("Workable application page was inaccessible");
      if (!exact(page.url())) return "identity-mismatch";
      try {
        await page.getByRole("heading", { name: title, exact: true }).first().waitFor({ state: "visible", timeout: 5000 });
      } catch {
        return "missing";
      }
      const form = page.locator("form").filter({ has: page.locator('input[type="email"]') })
        .filter({ has: page.locator('input[type="file"]') }).first();
      try {
        await form.locator('input[type="email"]').first().waitFor({ state: "visible", timeout: 5000 });
        await form.locator('input[type="file"]').first().waitFor({ state: "attached", timeout: 1000 });
      } catch {
        return "missing";
      }
      return exact(page.url()) ? "form" : "identity-mismatch";
    } finally {
      await context.close();
    }
  };
  return { read, close: () => browser.close() };
}
