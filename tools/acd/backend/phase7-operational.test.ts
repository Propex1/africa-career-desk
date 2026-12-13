import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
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
