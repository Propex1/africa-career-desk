# Phase 3 proposal integration for Agent B

The provider wire format uses evidence IDs. The store continues to receive the existing `acd-v2/1` `ClassificationProposal` with opportunity ID, server-derived source revision, canonical evidence, scope recommendation, mapped or unresolved result, and trusted provenance. `ClassificationProposalStore.saveProposal(proposal, idempotencyKey)` remains the persistence boundary. This branch exercises it through a mock and makes no changes to shared types, SQL or routes. [Current contract](../../src/contracts/acd-v2.ts) · [Agent B authenticated workflow and intake](https://github.com/Propex1/africa-career-desk/pull/21)

## Revision and evidence handling

- Obtain the authenticated snapshot through Agent B’s `editorialIntake(pool).input(caseId)`. Use the returned `sourceRevision` and `evidenceRevision` for that workflow. Preserve the exact screened view, its digest, ordered duties and original-language bytes for offline replay. The evaluation-only runner derives its own revisions.
- Resolve evidence IDs against that exact view. The adapter validates subject and revisions, rejects unknown or duplicate IDs, and reconstructs the original field and contiguous excerpt for each selected ID. The editor should see the cited excerpt in context and decide whether it supports the claim.
- Submit through `editorialIntake(pool).submit(envelope, key)` with the existing `{proposal, evidenceRevision, citations, investmentLegalReview}` private envelope. The grouped citations use the packet’s field references and the resolved exact quotes. Additional model wire data and validator metadata can use an editor-only audit record keyed to proposal ID after access and retention are agreed. Keep it out of the shared DTO and public API.
- Build persisted evidence and producer identity from the server snapshot and authenticated proposer binding. Use the bound actor for both `producer.actorId` and mapped `proposedBy`. The pilot uses screened evaluation inputs and a fixed offline actor. Do not submit its DTO directly to the live store. Before saving, read the current backend source revision again and return a conflict for stale results. Approving a mapping, deciding eligibility, and verifying publication readiness each require their own editorial decision.

## Avoid repeated inference

Use `phase3InferenceKey` only with the frozen server snapshot and approved model parameters. It binds the request bytes, opportunity, source and evidence revisions, prompt and validator, taxonomy, model configuration, and trusted legal flag. Pure lifecycle changes that preserve the classification snapshot should reuse the same key.

The authenticated workflow should scope access to the authorized case and producer, then look up an existing result and claim the key atomically **before** calling the provider. Concurrent callers should join the active claim or reuse the existing result. A replay must reuse the recorded payload and actor/timestamp, because a store idempotency key alone cannot prevent duplicate upstream calls and conflicting payloads may fail. Keep a durable outcome for ambiguous transport failures and use the approved recovery path before attempting a second paid request. Reopening an editorial decision does not require new inference unless the evidence or reviewed attempt identity changed.

## Mock integration checks

Use a versioned fixture to test evidence resolution and stale revisions, authenticated actor binding, simultaneous duplicate claims, changed duties, trusted legal review, and rejection without a public update. The Phase 3 adapter tests mock provider responses and proposal persistence. Agent B still needs to exercise authentication, transactional replay, and editor-only visibility through the authenticated service and backend. Any shared contract or schema extension should be reviewed in GitHub before implementation.
