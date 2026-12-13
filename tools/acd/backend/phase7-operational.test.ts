import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runDailyShadow, type SourceCheck } from "./daily-shadow.ts";
import { monitoringResult } from "../monitoring-result.ts";
import * as registry from "../registry.ts";
import { migrate } from "./database.ts";
import { ingestCollectedVacancy } from "./discovery-handoff.ts";
import { postgresEmployerIntake } from "./employer-enquiries.ts";
import { linkEmployerVacancy } from "./employer-editorial.ts";
import { localPool } from "./local.ts";
import { restrictedLogin } from "./test-db.ts";

test("employer vacancy access and retention stay separate from official discovery and publication", async t => {
  const storage = localPool();
  let guestLogin: Awaited<ReturnType<typeof restrictedLogin>> | undefined;
  t.after(async () => {
    try { await guestLogin?.close(); } finally { await storage.end(); }
  });
  await migrate(storage);
  const { rows: [intakeState] } = await storage.query(`SELECT
    to_regprocedure('acd.submit_employer_enquiry(uuid,text,text,text,text,text,text)') IS NOT NULL AS structured`);
  if (!intakeState.structured) await storage.query(await readFile(new URL("./local-employer-intake.sql", import.meta.url), "utf8"));
  const guest = guestLogin = await restrictedLogin(storage, "acd_employer_intake");

  const source = registry.sources.find(item => item.id === "crossboundary-jazzhr")!;
  const key = randomUUID();
  const jobUrl = "https://crossboundary.applytojob.com/apply/rehearsal-" + key;
  const contactEmail = "employer-rehearsal@example.invalid";
  const original = (await storage.query("SELECT * FROM acd.active_snapshot")).rows;
  const { receipt } = await postgresEmployerIntake(guest.pool, { localStructured: true }).submit(randomUUID(), {
    intent: "vacancy", organisation: "Rehearsal company", contactEmail, vacancyLink: jobUrl,
  });
  assert.equal((await storage.query("SELECT 1 FROM acd.employer_editorial_intake WHERE receipt=$1", [receipt])).rowCount, 1);
  const { receipt: promotion } = await postgresEmployerIntake(guest.pool, { localStructured: true }).submit(randomUUID(), {
    intent: "promotion", organisation: "Rehearsal company", contactName: "Reviewer fixture", contactEmail,
    vacancyLink: jobUrl, message: "Commercial enquiry fixture",
  });
  assert.equal((await storage.query("SELECT 1 FROM acd.employer_editorial_intake WHERE receipt=$1", [promotion])).rowCount, 0);
  const observe = (sourceKey: string, sourceUrl: string) => ingestCollectedVacancy(storage, {
    vacancy: { sourceId: source.id, employerId: source.employerId, sourceKey, title: "Rehearsal analyst",
      sourceUrl, discoveredAt: new Date().toISOString(), sourceType: "Official ATS", evidence: "Retained official duty" },
    captureKey: "official-detail", previousRevisionId: null, investmentLegalReview: false,
    evidence: { summary: "", aboutRole: "", responsibilities: ["Retained official duty"], requirements: [] },
  }, registry);
  const mismatched = await observe(key + "-other", jobUrl + "-other");
  await assert.rejects(linkEmployerVacancy(storage, receipt, mismatched.caseId), /matching official posting/);
  const recorded = await observe(key, jobUrl);
  const links = await Promise.all([linkEmployerVacancy(storage, receipt, recorded.caseId), linkEmployerVacancy(storage, receipt, recorded.caseId)]);
  assert.deepEqual(links.map(link => link.disposition).sort(), ["already-linked", "linked"]);
  assert.ok(links.every(link => link.revisionId === recorded.revisionId));
  await assert.rejects(guest.pool.query("SELECT * FROM acd.employer_editorial_links"), { code: "42501" });
  const { rows: [linked] } = await storage.query(`SELECT r.payload FROM acd.employer_editorial_links l
    JOIN acd.editorial_discovery_revisions r ON r.id=l.revision_id WHERE l.receipt=$1`, [receipt]);
  assert.ok(!JSON.stringify(linked.payload).includes(contactEmail));
  await storage.query("DELETE FROM acd.employer_enquiries WHERE id=$1", [receipt]);
  assert.equal((await storage.query("SELECT 1 FROM acd.employer_editorial_links WHERE receipt=$1", [receipt])).rowCount, 0);
  assert.equal((await storage.query("SELECT 1 FROM acd.editorial_discovery_revisions WHERE id=$1", [recorded.revisionId])).rowCount, 1);
  assert.deepEqual((await storage.query("SELECT * FROM acd.active_snapshot")).rows, original);
});

test("independent shadow observations link queued employer vacancies without an operator transfer", async t => {
  const storage = localPool();
  t.after(() => storage.end());
  await migrate(storage);
  const source = registry.sources.find(item => item.id === "crossboundary-jazzhr")!;
  const key = randomUUID();
  const url = "https://crossboundary.applytojob.com/apply/automatic-fixture-" + key;
  // Earlier backend fixtures use today and tomorrow. Yesterday's final minute is still within the freshness gate.
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Zurich", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const runDay = new Date(Date.parse(today + "T00:00:00Z") - 86_400_000).toISOString().slice(0, 10);
  const offset = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zurich", timeZoneName: "longOffset" })
    .formatToParts(new Date(runDay + "T12:00:00Z")).find(part => part.type === "timeZoneName")!.value.slice(3);
  const rehearsalDay = new Date(runDay + "T23:59:59" + offset);
  const capture = rehearsalDay.toISOString();
  const { rows: [enquiry] } = await storage.query<{ id: string }>(`INSERT INTO acd.employer_enquiries
    (request_key,intent,organisation,contact_email,message,vacancy_url) VALUES($1,'vacancy','Fixture','fixture@example.invalid','',$2) RETURNING id`,
  [randomUUID(), url]);
  const vacancy = { sourceId: source.id, employerId: source.employerId, sourceKey: key, requisitionId: key, title: "Rehearsal analyst",
    description: "Retained duty", sourceUrl: url, applyUrl: url, discoveredAt: capture, sourceType: "Official ATS", evidence: "Retained duty" };
  const result = monitoringResult("employer-auto-link", source, capture, { result: "successful", vacancies: [vacancy] });
  const check: SourceCheck = { sourceId: source.id, result, vacancies: [{ vacancy, previousRevisionId: null,
    captureKey: "official-detail", investmentLegalReview: false, evidence: { summary: "", aboutRole: "", responsibilities: ["Retained duty"], requirements: [] } }],
  sourceReviews: [{ sourceVacancyKey: key, contentHash: result.observations[0].contentHash, sourceUrl: url, checkedAt: capture,
    identity: "confirmed", availability: "active", verifiedApplyUrl: url }] };
  assert.equal(await runDailyShadow(storage, { day: runDay, checks: [check], registry, now: rehearsalDay }), "complete");
  assert.equal((await storage.query("SELECT 1 FROM acd.employer_editorial_links WHERE receipt=$1", [enquiry.id])).rowCount, 1);
  const { rows: [second] } = await storage.query<{ id: string }>(`INSERT INTO acd.employer_enquiries
    (request_key,intent,organisation,contact_email,message,vacancy_url) VALUES($1,'vacancy','Fixture','fixture@example.invalid','',$2) RETURNING id`,
  [randomUUID(), url]);
  assert.equal((await storage.query("SELECT 1 FROM acd.employer_editorial_links WHERE receipt=$1", [second.id])).rowCount, 1);
});
