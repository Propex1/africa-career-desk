# Offline recall guard for monitor exclusions

The proposed guard adds **two previously unreviewed evidence checks** in a replay of 197 retained monitor rows. It also reproduced the two already documented recall concerns, which stay on their existing reviews. The guard flags a case for evidence review and returns exact duty text. Eligibility, mapping, source verification and publication remain separate. [Coordinator assignment](https://github.com/Propex1/africa-career-desk/issues/25#issuecomment-7333339325) · [Existing evidence review](operational-editorial-private-new-follow-up-2026-12-02.md#recall-investigation)

## Replay and workload

The read-only report at private state `8362100be272108503dc02a829fde7dfe9b129ff` matched its manifest SHA-256 `1460bcd018d731325344385a097cab28c1090d6529921382e96aaa5f6dd17509`. D's exporter at `e459914694276381af2d71526bb20c464d8152c6` recovered 197 source observations across nine retrieved feeds, with one failed source and 22 skipped routes. The 197 carried 146 `POSSIBLY RELEVANT`, 21 `HIGH RELEVANCE` and 30 `OUT OF SCOPE` flags. Seven of the 30 have recommendations in the two earlier retained-review sets linked below. [Replay implementation](https://github.com/Propex1/africa-career-desk/blob/e459914694276381af2d71526bb20c464d8152c6/tools/acd/discovery-replay.ts) · [Coverage inventory](https://github.com/Propex1/africa-career-desk/pull/22#issuecomment-7330344643)

| Guard outcome | All 30 exclusions | 23 outside the earlier review sets |
| --- | ---: | ---: |
| Positive duty evidence for review | 4 | 2 |
| Africa evidence unconfirmed by the replay's location input | 15 | 13 |
| Explicit responsibilities section unavailable to the guard | 10 | 7 |
| Readable responsibilities with no qualifying signal | 1 | 1 |

The incremental workload in this capture is **2 of 197 observed rows (1.0%)**, or **2 of 23 previously unreviewed exclusions (8.7%)**. That estimates two operator evidence checks on this batch. The two documented controls add zero repeat reviews. Handling time and an owner error rate remain unmeasured. A missing heading or unconfirmed geography leaves the existing evidence acquisition path open. The guard's limited source layouts and English duty patterns restrict coverage. [Prior review set](operational-editorial-monitor-sample-2026-12-02.md) · [Remaining cohort review](operational-editorial-private-new-follow-up-2026-12-02.md)

## New evidence checks

Both rows came from `standard-bank-smartrecruiters` at `2026-12-01T23:49:13.473Z`, 2 December in Zurich. The hashes join the retained title, location and description with two newlines. The evidence supports checking the full remit and identity. Obtain exact duty, hiring-entity and Apply verification before binding a current editorial judgment or selecting cases for blind owner feedback.

| Requisition | Exact retained duty excerpts | Capture SHA-256 |
| --- | --- | --- |
| `744000163224049` · Private Banking Relationship Manager, Hermanus | “Conduct in-depth financial analyses, create personalised banking strategies” and “providing tailored financial solutions”. [Official posting](https://jobs.smartrecruiters.com/StandardBankGroup/744000163224049-private-banking-relationship-manager) | `67b42491b5af544f20f4081abe07dd5dd7487c3f6fdbfd533f76a16dc84cbf3a` |
| `744000164242239` · Relationship Banker Private Banking, Cape Town | “recommend suitable banking, lending, wealth and digital solutions” and “Support quality credit applications, annual credit reviews”. [Official posting](https://jobs.smartrecruiters.com/StandardBankGroup/744000164242239-relationship-banker-private-banking) | `4492790a9f1577106a881032382170f57b9f3b1ae7fd14ebf1c734df82f20368` |

The positive comparison cases were the already reviewed `4F8E4C90B0` PAPSS liquidity analyst and `744000164535506` private banker. The guarded task has no automatic eligibility output. For Cape Town, check the observed overlap in wording and occupation with the earlier private banker through exact requisition and hiring identity. Preserve their separate keys pending evidence. The retained Prestige Banker control `744000163638819` surfaced as a readable section without a guard signal. Its credit-violation reporting and general customer servicing leave specialist analysis unestablished. Synthetic controls also cover pure sales, geography and qualifications-only evidence. [Offline controls](../../tools/acd/editorial-reference/monitor-recall.test.mjs)

## Reproduce and use the result

Use D's read-only report replay at the pinned commit above. Match each exported vacancy's `sourceKey` to the report's `candidate.job.id`, preserving `sourceId` and `discoveredAt`. Feed the original label and `relevance.evidence` rule IDs, the retained description and the evidence finding from `africaRelevance` into [the offline guard](../../tools/acd/editorial-reference/monitor-recall.ts). This replay passed only `vacancy.location` to the existing geography check. It used no employer or title to infer Africa remit. Compare flagged requisitions against the two prior review sets above to count incremental work. Keep the raw report and exact extracted sections on the permitted private route.

The guard requires one of the observed support/retail exclusion rules and an explicit responsibilities section. It looks for a concrete liquidity or funding analysis duty, or both financial analysis or credit review and a tailored advisory duty. Requirements and titles cannot trigger it. Evidence acquisition stays separate from owner exceptions. Apply, Investment Legal and publication checks remain in the normal protected workflow. The guard is proposed for offline analysis and has no production integration. [Editorial rulebook](operational-editorial-rulebook.md#shadow-routing)
