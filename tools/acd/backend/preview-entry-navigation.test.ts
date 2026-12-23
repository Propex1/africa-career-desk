import assert from "node:assert/strict";
import { test } from "node:test";
import { isPreviewCandidateRequest } from "./preview-candidate-auth.ts";

const origin = "https://acd.example.vercel.app";
const allowed = { mode: "preview", origin, allowExternalEntryNavigation: true };
const normal = { mode: "preview", origin };
const external = { "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" };
const req = (method = "GET", headers: HeadersInit = external, url = origin) => new Request(url, { method, headers });
const cases: [string, Request, typeof normal & { allowExternalEntryNavigation?: boolean }, boolean][] = [
  ["external document entry", req(), allowed, true],
  ["same-site external document entry", req("GET", { ...external, "sec-fetch-site": "same-site" }), allowed, true],
  ["external GET API denied by default", req(), normal, false],
  ["external fetch even with opt-in denied", req("GET", { ...external, "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" }), allowed, false],
  ["external iframe denied", req("GET", { ...external, "sec-fetch-dest": "iframe" }), allowed, false],
  ["external mutation denied", req("POST", { ...external, origin }), allowed, false],
  ["foreign origin denied", req("GET", { ...external, origin: "https://other.example" }), allowed, false],
  ["wrong deployment origin denied", req("GET", external, "https://other.example.vercel.app"), allowed, false],
  ["production denied", req(), { ...allowed, mode: "production" }, false],
  ["same-origin post allowed", req("POST", { "sec-fetch-site": "same-origin", origin }), normal, true],
  ["post missing origin denied", req("POST", { "sec-fetch-site": "same-origin" }), normal, false],
  ["normal direct navigation allowed", req("GET", { "sec-fetch-site": "none" }), normal, true],
];
for (const [name, request, config, expected] of cases) {
  test(name, () => assert.equal(isPreviewCandidateRequest(request, config), expected));
}
