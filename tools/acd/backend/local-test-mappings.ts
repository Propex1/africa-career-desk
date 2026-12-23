import assert from "node:assert/strict";
import type { Pool } from "pg";
import { ACD_V2_CONTRACT_VERSION, ACD_V2_TAXONOMY_VERSION } from "../../../src/contracts/acd-v2.ts";
import type { CareerSelection } from "../../../src/data/career-taxonomy.ts";
import type { JobFunction } from "../../../src/data/job-functions.ts";
import { visibleOnBoard } from "../../../src/lib/job-freshness.ts";
import type { CareerClassification } from "../../../src/lib/career-classification.ts";
import { editorialIntake, editorialWorkflow, type EditorialEnvelope, type EditorialReviewCommand } from "./editorial.ts";
import { classificationInput, classificationRevision, jsonHash } from "./revisions.ts";
import type { SourceSnapshot } from "./snapshot.ts";

const coordinatorReview = "https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7439925526";
const catalogueCommit = "0dd5d4ee32b293b3c793bff2ee7e367b1609f640";

type AcceptedMapping = {
  id: string;
  inputHash: string;
  applyUrl: string;
  checkedOn: string;
  deadline: string;
  duty: string;
  selection: CareerSelection;
  jobFunction: JobFunction;
};

const accepted: readonly AcceptedMapping[] = [
  {
    id: "DRAFT-a25a78f008e3", inputHash: "1ae8c9e41ca1576bb34b28c5ecb830ae217721adc467e5a19a55a6fd2c23077a",
    applyUrl: "https://careers.idc.co.za/details.html?jobId=17325&jobTitle=Senior+Dealmaker+Level+1",
    checkedOn: "2026-12-05", deadline: "2026-12-17",
    duty: "Evaluate financing applications and assess their financial, technical and commercial merits.",
    selection: { areaId: "development-finance", subcategoryId: "investment-lending" }, jobFunction: "Financing & Origination",
  },
  {
    id: "DRAFT-388a5ebf4a03", inputHash: "ff2cacea7c992456a557257f0282a24a1c5c8a5a50a76efa51aa4c3267af6d45",
    applyUrl: "https://absa.wd3.myworkdayjobs.com/en-US/ABSAcareersite/job/Sandton/Junior-Markets-Finance-Structurer_R-15993266",
    checkedOn: "2026-12-05", deadline: "2026-12-09",
    duty: "Build cash-flow, pricing and scenario models for secured lending, structured credit and equity-linked financing.",
    selection: { areaId: "global-markets-structuring", subcategoryId: "structuring-financial-engineering" }, jobFunction: "Structuring & Financial Engineering",
  },
  {
    id: "DRAFT-7bc2d331a7a1", inputHash: "6bb4c6ef15b3804ed28fd6c1eb6fd95ac1851fba8cb0bc979df0f5cb9cdfd5cd",
    applyUrl: "https://dbsa.erecruit.co/candidateapp/Jobs/View/DBS261130-2",
    checkedOn: "2026-12-05", deadline: "2026-12-17",
    duty: "Develop and execute mobilisation strategies for donor, third-party and blended-finance funds.",
    selection: { areaId: "development-finance", subcategoryId: "advisory-capital-mobilisation" }, jobFunction: "Financing & Origination",
  },
  {
    id: "DRAFT-1f23b6602a85", inputHash: "8579b78ded225cde298ec5390290f3a22816f4dddfb656e93b15bfd1588e0665",
    applyUrl: "https://absa.wd3.myworkdayjobs.com/en-US/ABSAcareersite/job/Absa-Headquarters-KE/Credit-Origination-Manager--Business-Banking_R-15993217",
    checkedOn: "2026-12-05", deadline: "2026-12-10",
    duty: "Structure facilities, repayment profiles, covenants and security packages within the bank’s risk appetite.",
    selection: { areaId: "banking-structured-finance", subcategoryId: "corporate-banking" }, jobFunction: "Financing & Origination",
  },
  {
    id: "DRAFT-953b6b6bcdc9", inputHash: "b4892fcb4bf2f59ea3f83689f03c9ecc7e49379120223f3ddf06951b1379a623",
    applyUrl: "https://worldbankgroup.csod.com/ux/ats/careersite/1/home/requisition/39695?c=worldbankgroup",
    checkedOn: "2026-12-05", deadline: "2026-12-17",
    duty: "Support E&S specialists in appraising risks and impacts associated with proposed IFC investments.",
    selection: { areaId: "development-finance", subcategoryId: "investment-lending" }, jobFunction: "Impact & ESG",
  },
  {
    id: "DRAFT-accdaf7abd80", inputHash: "a4a464e555f067bf2ca9c5f081b678a5f4935bf302b54997bd6168ce35b02e22",
    applyUrl: "https://oldmutual.wd3.myworkdayjobs.com/en-US/Old_Mutual_Careers/job/Cape-Town/Associate--Capital-Raising-and-Investor-Relations--Strategic-Initiatives-_JR-85776",
    checkedOn: "2026-12-03", deadline: "2026-12-10",
    duty: "Support fundraising through pitch materials, due-diligence questionnaires, requests for proposals, data-room management and investor queries.",
    selection: { areaId: "private-markets", subcategoryId: "infrastructure-real-assets" }, jobFunction: "Fundraising & Investor Relations",
  },
];

/** Review the coordinator’s fixed batch on the selected disposable catalogue, then build a mapping-only snapshot. */
export async function reviewLocalTestMappings(source: SourceSnapshot, producer: Pool, reviewer: Pool) {
  assert.equal(source.sourceCommit, catalogueCommit, "Test mapping approvals are pinned to the reviewed catalogue");
  assert.equal(source.projectionDate, new Date().toISOString().slice(0, 10), "Use today's catalogue projection");
  const intake = editorialIntake(producer);
  const workflow = editorialWorkflow(reviewer);
  const baseline = new Map(source.records.map(job => [job.id, job]));
  const approvals = new Map<string, CareerClassification>();
  const held: string[] = [];
  for (const item of accepted) {
    const job = baseline.get(item.id);
    const deadline = job?.verifiedDeadline;
    const inputRevision = `classification-v1:${item.inputHash}`;
    // The retained official Apply attestations are independent of the outcome of any new network request.
    if (!job || !source.boards.Jobs.includes(item.id) || !visibleOnBoard(job, source.projectionDate)
      || job.lifecycleStatus !== "active" || job.publicationStatus !== "live"
      || job.careerClassification || classificationRevision(job) !== inputRevision
      || job.sourceType !== "Official ATS" || job.sourceUrl !== item.applyUrl || job.applyUrl !== item.applyUrl
      || job.deadlineDate !== item.deadline || deadline?.deadlineDate !== item.deadline || deadline.authority !== "official_ats"
      || deadline.sourceUrl !== item.applyUrl || deadline.verifiedAt !== item.checkedOn
      || item.checkedOn > source.projectionDate) {
      held.push(item.id);
      continue;
    }

    const packet = await intake.input(item.id);
    const input = classificationInput(job);
    assert.ok(packet && !packet.investmentLegalReview);
    assert.deepEqual(
      [packet.opportunityId, packet.sourceRevision, packet.title, packet.company, packet.sourceUrl, packet.evidence, packet.boardSection],
      [item.id, inputRevision, input.title, input.company, input.sourceUrl, input.evidence, "Jobs"],
    );
    const duty = Object.entries(packet.excerpts).find(([ref, text]) => ref.startsWith("duty:") && text === item.duty);
    assert.ok(duty, `Reviewed duty is missing for ${item.id}`);
    const timestamp = new Date().toISOString();
    const citation = { ref: duty[0], quote: duty[1] };
    const envelope: EditorialEnvelope = {
      evidenceRevision: packet.evidenceRevision, investmentLegalReview: false,
      citations: { eligibility: [citation], classification: [citation], geography: [], legal: [] },
      proposal: {
        contractVersion: ACD_V2_CONTRACT_VERSION, taxonomyVersion: ACD_V2_TAXONOMY_VERSION,
        opportunityId: item.id, sourceRevision: inputRevision, evidence: packet.evidence,
        scopeRecommendation: "in-scope", scopeReason: `Coordinator reviewed the exact vacancy for isolated testing. ${coordinatorReview}`,
        createdAt: timestamp, producer: { actorId: packet.producerActorId },
        result: { kind: "mapped", classification: {
          ...item.selection, jobFunction: item.jobFunction, status: "proposed", interestTags: [],
          rationale: `The coordinator accepted the mapping on the retained duty evidence at ${coordinatorReview}`,
          sourceUrl: item.applyUrl, proposedBy: packet.producerActorId, proposedAt: timestamp, method: "human",
        } },
      },
    };
    const { proposalId } = await intake.submit(envelope, `local-test-7439925526/proposal/${item.id}`);
    const before = await workflow.inspect(item.id);
    const current = before?.current;
    assert.ok(current?.kind === "catalogue" && !current.conflicting && !current.legal_required && !current.decision_id);
    assert.equal(jsonHash(current.payload), jsonHash(job));
    assert.equal(current.source_revision, inputRevision);
    assert.equal(current.evidence_revision, packet.evidenceRevision);
    assert.ok(before?.proposals.some(proposal => proposal.id === proposalId));
    const command: EditorialReviewCommand = {
      caseId: item.id, proposalId, sourceRevision: current.source_revision, evidenceRevision: current.evidence_revision,
      recordRevision: current.record_revision, proposalSetRevision: current.set_revision, previousDecisionId: null,
      action: "accept", eligibility: "in-scope", legalReviewAcknowledged: false, verifiedApplyUrl: item.applyUrl,
      reason: `Isolated-test mapping only. Official requisition and Apply URL retained from ${item.checkedOn}. ${coordinatorReview}`,
    };
    const decisionKey = `local-test-7439925526/decision/${item.id}`;
    const result = await workflow.review(command, decisionKey);
    const after = await workflow.inspect(item.id);
    const decision = after?.decisions.find(entry => entry.id === result.decisionId);
    assert.ok(decision?.result?.kind === "mapped" && after?.current?.decision_id === decision.id);
    assert.deepEqual(decision.request, command);
    assert.equal(after.current.publication_readiness, "requires-separate-publication-approval");
    approvals.set(item.id, {
      ...decision.result.classification, status: "approved", approvedAt: decision.recorded_at, approvedBy: decision.actor_id,
    });
  }
  const snapshot = { ...source, records: source.records.map(job => {
    const approval = approvals.get(job.id);
    return approval ? { ...job, careerClassification: approval } : job;
  }) };
  return { snapshot, mapped: [...approvals.keys()], held };
}
