# Early relevance screening

`early-relevance/1.0.0` applies the ACD eligibility rulebook to affirmative evidence in an official vacancy capture. It screens out clear non-finance primary work or an explicitly non-African work remit. It can also continue a case to normal assessment. A continuation carries no positive eligibility or classification judgment. [Operational rulebook](operational-editorial-rulebook.md)

The screen requires source-bound duties and a repeated work product for technical operations, compliance, retail or branch service, people operations, administration, communications, internal audit and clear commercial sales. An explicit non-African team, fund or market assignment can support a geography exclusion. A foreign address supplies insufficient evidence. Credible finance work protects technical and regulated-sector roles from the primary-function screen. African exposure protects a case from the geography screen. A truncated or thin source, consequential legal work, source conflicts and prior editorial activity stay on the existing path.

## 14 December offline comparison

The protected preview export contained 222 original observations across 11 checked routes and 18 exact Apply receipts. The existing ledger contained 17 editorial reviews and 205 holds. A read-only diagnostic screened all 222 captured descriptions. I independently checked the source duties of every screen-out and all 17 queued reviews. The full retained source evidence and current revision checks remain prerequisites in the runtime path. [Sealed observation run](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7683408543)

| Comparison | Outcome |
| --- | --- |
| All raw observations | Eight scope screen-outs, all supported by source review. Four already had a technical hold. Zero false exclusions across the eight reviewed screen-outs. |
| Existing editorial review queue | Four supported screen-outs. The projected queue falls from 17 to 13, or **23.5% fewer cases**. Four additional clear scope exclusions continued, two clear in-scope cases continued, and five disputed or unresolved cases and two open applications remained on the existing path. |
| Frozen fresh evaluation selection | Two of four selected vacancies were clearly outside scope. Both screened out in the counterfactual. The original manifest and admissions remain unchanged. |
| 196 restricted historical decisions | All 128 approvals continued. One of 68 historical rejections screened out on commercial tender duties. The other 67 continued for assessment. Historical rejection alone does not establish a current eligibility rationale. |

The four avoided reviews comprised payment-platform security, HR control, Asia-Pacific advisory and a Honduras investment mandate. The captured duties of the continued cases show where recall takes priority. The rule retains ambiguous Africa reach, treasury and settlement overlap, and legal execution. It also retains a general consulting role with a historical approval that conflicted with an earlier narrow scope assessment.

The screen emits no inclusion decisions. The most relevant false-positive measure is the four clear out-of-scope cases it let through among the eight clear exclusion judgments within the 17-case editorial sample. The unreconciled 205-item technical queue supplies no population-wide false-positive estimate. Workload reduction is an offline case count. The rehearsal did not measure operator time, production throughput or independent future-cohort accuracy. No owner notes or holdout cases were accessed.

## Protected preview runner

The protected runner passes `--early-relevance` with `--verify-apply` for verified-cycle and combined-intake requests. A screened row holds its official capture and scope reason in the ledger. The editorial dashboard groups it within held items and labels it as screened before inference. A newer evidence or proposal revision returns the row to the editorial queue.

## Agent B handoff

1. In a new isolated shadow run use `runHostedShadow(storage, batch, now, { earlyRelevance: true })`, or use the `earlyRelevance` option on `runDailyShadow`. Leave it disabled when replaying an already sealed day. The run hash pins the screening version when enabled. Default runs retain their original input hash and routing.
2. Keep all official observations, coverage, receipts and raw descriptions in intake. The opt-in applies after ingestion, identity, lifecycle and exact source and Apply checks, before inference and ordinary editorial routing. It persists a revision-bound `policy_route` skip with `earlyRelevance` reason and excerpts, no proposal, and publication held. Existing proposals, decisions or legal and conflict flags take precedence. A screened row with a later revision or proposal-set change re-enters the daily review report.
3. Project `early-relevance:` reasons into the protected operations view for audit. Keep an exact current screened case outside the owner queue and the fresh inference selection. The latter already excludes blocked rows. Test that current evidence, legal and material source conflicts take precedence and that later revisions can return to review. Preserve the earlier sealed cohorts and their approval digests. Any later inference manifest needs separate owner authorization.
4. Use a disposable PostgreSQL run with the existing Phase 5 test and the screening unit cases. Verify that raw capture survives, screened rows never claim inference, relevant and legal cases continue, and rerunning the same day cannot switch the policy. For expansion, sample screened cases across employers and languages and compare independently adjudicated downstream pass-through cases. Keep the release boundary and trusted historical decisions separate from this routing recommendation.
