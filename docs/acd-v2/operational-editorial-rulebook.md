# ACD operational editorial rulebook

**Policy version `acd-editorial-routing/1.0.0` · 30 November 2026**

Include verified vacancies when the actual duties show a credible, substantive specialist finance connection and an African location or mandate. Include junior analytical and execution support on the same basis as senior decision-making. A defensible eligibility decision can coexist with an unresolved mapping. Start in shadow mode, with the existing human publication gate. [Operational milestone](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7292686758) · [Owner clarification](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7292765619)

## Decide the vacancy in three parts

| Decision | Operational rule |
|---|---|
| **Eligibility** | Include when attributable duties establish relevant work and the source establishes Africa relevance. Distinguish direct financial responsibility, substantive analysis or execution support, and incidental exposure. Exclude on affirmative evidence of unrelated work or an exclusively non-African remit. If a material fact is missing or conflicts, return Needs Review. |
| **Classification** | Use the dominant evidenced work product and beneficiary to determine primary activity, then propose the registered area, subcategory and job function. If the child or function is unclear, leave it unresolved and retain only defensible hints. Use relevant tags where already supported. The approved registry version remains `2026-11-28`. |
| **Publication readiness** | Require a verified current vacancy, known identity, official vacancy source and exact verified application destination, current evidence, a supported mapping and resolution of material review flags. A readiness recommendation still requires the separate publication decision. Closed, expired and duplicate vacancies are skipped without converting those facts into eligibility negatives. |

Titles, employer reputation, job-board tags and desired skills can guide investigation. Look for duties that show the deliverable, its intended users and its role in a financial or investment decision. A graduate preparing deal models or credit analyses can qualify without signing the transaction. An overseas role can qualify through an explicit Africa mandate. A foreign address, missing geography, generic reference to emerging markets or inaccessible page cannot establish exclusion or closure. Preserve original French and Portuguese wording in evidence and send material translation uncertainty to review.

## Examples by career area

These examples illustrate the rule. The middle column describes evidence that supports the category when it is central to the vacancy. The last column shows evidence that is incidental or belongs to a different activity. Assess the whole vacancy before excluding it.

| Career area | Include when duties and applied skills show | Reject the inference when the evidence only shows |
|---|---|---|
| **Private Markets** | An associate builds valuation and downside models and supports investment committee papers for direct equity. An analyst stress-tests borrower covenants for private credit. An LP researches managers, performs fund due diligence and assesses commitments. | A portfolio company runs office operations or routine general ledger work. Fundraising language without evidence of manager selection does not establish Fund Investments & Secondaries. |
| **Development Finance** | A DFI analyst appraises project economics and development additionality for its loan book. An advisory associate structures blended capital and helps mobilise financing for projects. | Programme delivery, donor reporting and monitoring grant expenditure without a substantive investment, lending, or capital-mobilisation role. |
| **Investment Banking & Advisory** | An analyst values acquisition targets for clients, prepares deal materials and contributes to execution. A transaction adviser performs financial due diligence or restructuring analysis. A capital-markets team models and executes an issuance. | Sales pipeline support, client events, or post-close cutover and administrative tracking alone. Principal investing and in-house corporate M&A require their own activity mappings. |
| **Asset Management & Research** | A portfolio analyst designs allocations and assesses concentration, or a research analyst models listed-company earnings and writes investment recommendations. A wealth adviser constructs suitability-based portfolios and advises on investment allocation. | Generic market or marketing research, account opening, or retail product referrals. Formal investment committee participation alone does not tell whether the primary work is underwriting, investment research, or portfolio management. |
| **Global Markets & Structuring** | An institutional markets analyst prices FX or rates products, supports execution and measures trading exposures. A structurer designs derivative payoffs and hedge sensitivities. | Retail distribution, routine trade processing, or product promotion without institutional dealing, pricing, hedge design or structuring. |
| **Banking & Structured Finance** | Corporate credit analysis of borrower cash flow and covenants supports Corporate Banking. Non-recourse project cash-flow modelling and risk allocation support Project & Structured Finance. Syndication execution, trade structuring and liquidity gap/ALM analysis can also qualify. | Branch administration, sales targets, payment operations and generic customer service. A term sheet or bank employer by itself does not distinguish project finance from ordinary corporate lending. |
| **Corporate Finance & Strategy** | FP&A builds forecasts and scenario models used for resource allocation. Finance strategy evaluates returns on capital projects. Corporate M&A values and executes acquisitions on the company’s behalf. Listed-company IR analyses financial results and prepares market disclosures. | Management reporting limited to routine bookkeeping, operational project delivery, generic communications, or brand PR. Fund LP relations and company investor relations serve different stakeholders. |

**Owner-confirmed anchor.** Beltone’s IR Analyst supports Corporate Finance & Strategy / Corporate Investor Relations, with Corporate Investor Relations as the job function. Earnings analysis, investor presentations and listed-company disclosures establish the work. The other examples above are guidance, and historic pilot labels other than the identified control retain their provisional status. [Pilot adjudication packet](pilot-editorial-adjudication.md)

## Borderline cases and exceptions

- **Engineering and operations.** Project cash-flow analysis or substantive input into an underwriting decision can qualify. Engineering diligence, maintenance, procurement, cutover or dashboard reporting alone do not establish a finance role. When the source combines both, look for the financial deliverable and its users before deciding.
- **Commercial and investment support.** A clear structured-products analysis, investment appraisal or capital-allocation responsibility can qualify even alongside sales or delivery. Pipeline targets or incidental budget tracking do not establish substantive work. Preserve a doubtful subcategory separately from supported eligibility.
- **Cross-border risk and ESG.** Cash-flow stress tests, covenant monitoring, investment committee analysis and dedicated portfolio impact appraisal can qualify. Leave the child unresolved if the available duties span multiple credit activities. Keep general sustainability reporting and programme administration outside scope when the duties clearly establish that boundary.
- **Investment Legal.** Always send actual or possibly substantive investment legal work to a human. Drafting and negotiating investment, fund or financing documents can qualify for that review. Participating in due diligence, forwarding templates or coordinating counsel alone does not establish Investment Legal. Never override the authenticated legal flag.
- **Source and identity.** An unverified source, redirect to another vacancy, ambiguous duplicate, stale packet or conflict goes to review. A confirmed duplicate exits the new-vacancy queue. A verified closure or expiry affects lifecycle only. The existing Programmes and Open Applications workflows remain separate.

## Shadow routing

`recommendEditorialRoute` consumes the existing authenticated proposal envelope and current trusted source and identity findings. It checks source, evidence and record revisions, exact citations, the registered taxonomy and supported job function. The source verification must identify the employer or its official ATS, refer to the current record and be within the existing 24-hour window. An application destination must be verified for that requisition and match the current URL. A date or successful website response alone is insufficient.

- **Include** needs a current in-scope recommendation, supported duties, affirmative Africa evidence from the trusted source and an active vacancy with a verified Apply URL. A justified unresolved classification can still include for eligibility with publication held.
- **Exclude** needs a current outside-scope recommendation and an independently supported reason anchored to a duty or explicit exclusively non-African remit from the trusted source. An inferred exclusion, missing evidence or model confidence alone goes to review.
- **Review** routes unresolved material questions, conflicting evidence or proposals, invalid evidence and mandatory legal checks to the queue.
- **Skip** handles confirmed duplicates, verified unavailability and other board types. Keep these out of the eligibility error denominator.

Bind the exact routing output and its policy version to the case, proposal and evidence and record revisions in the existing shadow cycle record. Build the verification and independent findings from the protected backend and approved source checks. If a source adapter cannot substantiate a fact, leave it unknown. The routing module is read-only and has no scheduling, publishing, provider or state-changing entry point. [Routing implementation](../../tools/acd/editorial-reference/editorial-routing.ts)

The combined daily-ledger rehearsal passes per-observation source reviews with matching content hashes and exact Apply URLs. Agent B supplies current case and proposal revisions to the router and persists the resulting routing records. Both synthetic vacancies can be included for eligibility, while only the mapped proposal enters the morning batch for separate publication approval. Pass the daily report’s `policyRoutes` array to the feedback export’s `--routes` input. The exporter joins the original route by case, proposal, source, evidence and record revision. Use the persisted route instead of reconstructing it from the case’s latest state after a revision changes. [Daily ledger integration test](../../tools/acd/editorial-reference/editorial-feedback.integration.test.mjs)

## When to re-adjudicate

The hash identifies the captured text. Record whether a recheck covers the retained excerpts or all duties and context that support the editorial decision. A new observation can confirm that an excerpt is still present alongside a verified posting and same-requisition Apply path. Duties beyond that excerpt remain unknown. Preserve the existing classification and reasons as judgments on their original evidence. A route refresh for the same sealed record can only reuse a supported judgment for that evidence and that record. A provisional mapping stays provisional.

| What changed | Editorial handling |
| --- | --- |
| Same requisition and all decision-bearing evidence agrees | Reuse the existing eligibility and classification with their original provenance. Record the actual new verification times. A new review or inference claim is unnecessary. |
| Formatting or ordering changed | Confirm that responsibilities, scope and exact citations still support the same conclusion. If the capture changed the source or evidence revision, rebind the checked citations and recommendation to the new revision. Keep the original receipt. |
| Added duties leave the finance responsibility and Africa nexus intact but change or clarify the dominant deliverable, beneficiary or applied expertise | Keep eligibility when supported. Reassess the mapping on the new revision. Leave the classification unresolved until the area, subcategory and job function are supported. A developer's own financing, third-party lending and portfolio monitoring can all involve the same asset and require different classifications. |
| Finance work was removed, demoted to incidental support or contradicted. The employer, requisition, location/mandate or substantive legal work changed | Hold the earlier recommendation and capture the current source and duties. Reassess the affected decisions. Known contradictions take precedence over a surviving excerpt. An uncertain Africa mandate or uncertain specialist work goes to review. Substantive or plausibly substantive Investment Legal work requires human review. |
| Only Apply, deadline or availability changed, or a source is inaccessible | Hold or skip through the lifecycle and verification rules. Recheck the exact current record and Apply destination. A generic redirect, conflicting board result or missing evidence leaves availability unknown. The prior finance judgment remains attached to its evidence. |

For the next held case, retain enough official duty and remit text to decide the affected fields. Compare the latest listing and detail when they disagree. Use the existing evidence fields and the current ledger binding for case, source, evidence, record and proposal revisions. A confirmed substantive conflict requires current review even when a later limited recheck can find the surviving excerpt. Keep editorial feedback anchored to the exact reviewed revision. A recheck, adjudication by an agent or carried-forward label supplies no new owner decision. [Scatec findings and exact source bindings](operational-editorial-day-two.md#what-the-scatec-recheck-establishes) · [Owner spot check](operational-owner-sample-2026-12-01.md)

## Owner feedback and improvement

1. Use the authenticated review workflow to accept, reject, correct or request evidence. Record scope independently of the mapping and describe the source evidence behind the decision. The immutable review event already stores the bound actor, reason, revisions and original proposal ID.
2. In the isolated combined checkout, export selected cases under the configured owner’s bound editor login. Set `ACD_PHASE1_DATABASE_URL` to the disposable database and `ACD_EDITORIAL_OWNER_ACTOR_ID` to the trusted owner actor ID. An optional `--routes` private JSON array joins the exact recorded recommendation and policy version. Conflicting versions remain unattributed. Historical records retain their actual prompt/model provenance and an absent routing version stays unknown.

   ```sh
   node tools/acd/editorial-reference/export-editorial-feedback.mjs \
     --case '<case-id>' --output /private/path/owner-feedback.json
   ```

3. Review the original prediction, revision-bound evidence, decision and reason. Select current owner decisions explicitly for regression. Requests for evidence and superseded decisions remain audit history. An explicit Needs Review may be an abstention test. Rejecting a mapping alone leaves the classification expectation unset.

   ```sh
   node tools/acd/editorial-reference/export-editorial-feedback.mjs \
     --feedback /private/path/owner-feedback.json --decision '<decision-id>' \
     --output /private/path/editorial-regressions.json
   ```

4. Replay candidates against the exact preserved evidence. Compare eligibility and the area/child/function tuple separately, and keep private exports outside Git. For a recurring failure, review the related positives and negatives, add a sanitized fixture if approved, and propose a versioned prompt or policy change for review. Keep the blind 26-case packet and other independent samples out of the correction regression set. Owner corrections guide reviewed changes and do not train or automatically update the model. [Feedback implementation](../../tools/acd/editorial-reference/editorial-feedback.ts) · [Blind packet](phase4-owner-adjudication.md)

## Measure and expand

Sample actual proposed inclusions, exclusions and review cases across sources, languages and boundary types. Review each independently of the recommendation and record correction reasons and actual editor minutes where measured. Report recommendation coverage among applicable cases, false inclusions among independently resolved sampled includes, false exclusions among independently resolved sampled excludes, adjudicator uncertainty, queue size and recorded handling time. Report sample counts and unsupported source coverage. An empty review sample supplies no error rate. Model confidence supplies no ground truth.

Start with shadow routing and manual approvals. Compare sampled disagreements, recurring causes and workload before approving automation for any route. Start with clear, source-verified cases and retain sample audits of both automated directions. Fall back to human review when sources, policies or model behaviour change materially. The eventual 80–90% automated decision share is an aspiration. There is no launch minimum. The proposed evening review and next-morning publication in Europe/Zurich require separate authorization and preserve the existing publication gate until activation.
