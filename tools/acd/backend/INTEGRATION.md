# Phase 4 integration handoff

Phase 4 extends draft [PR #21](https://github.com/Propex1/africa-career-desk/pull/21). Neither the public publisher nor the shared `acd-v2/1` contract changes. Run migrations and integration tests on disposable PostgreSQL 17 using the [local runbook](README.md). Scheduling and publication are out of this workflow.

## Agent A producer

`agentAAdapter` accepts Agent A's [PR #23](https://github.com/Propex1/africa-career-desk/pull/23) exports `makePhase3Body`, `phase3InferenceKey` and `decodePhase3Proposal`. Call `classifyEditorialCase(pool, caseId, adapter, respond)` from a trusted server with a bound producer connection. The `respond` callback belongs to the caller. This branch supplies mocked responses only and has no provider transport or token handling.

The service builds the request from the current authenticated packet, resolves evidence via the reviewed decoder and uses the exact packet's evidence and bound actor for persistence. The database skips unavailable or expired vacancies, non-Job records and cases without retained duties. It claims the inference key before the callback. Concurrent duplicates get `in-progress` and completed decisions return `reused` with the same proposal ID. Lifecycle-only changes reuse a matching key; changed duties require a new claim. Stale evidence at completion rejects the result transactionally. A failed or ambiguous callback puts the key on hold; an interrupted worker can leave it in progress. Inspect these as operator incidents. Resubmitting the key never starts a second callback. A future live retry or recovery policy for held attempts requires review.

The standalone suite uses a pinned, compatible fixture. Set `ACD_REQUIRE_AGENT_A_INTEGRATION=1` in a combined checkout to require the actual PR #23 decoder. A producer cannot read editorial decisions through the inference interface.

## Agent C private HTTP interface

`npm run acd:backend:web` listens on `127.0.0.1:4317` by default. Supply an operator-only mode 0600 JSON file via `ACD_EDITORIAL_IDENTITIES_FILE`. Each array entry has `tokenHash` and `databaseUrl`. Generate one 32-byte random base64url token per isolated editor. Store its SHA-256 hex digest in the file and map it to that editor's restricted local PostgreSQL login. Use the [Phase 3 role and binding procedure](EDITORIAL.md#authentication). Login passwords and opaque tokens stay on the trusted server. The command rejects unbound or privileged database connections at startup.

The frontend's private server authenticates the editor and authorizes the workspace before sending the correct bearer credential. Do not forward browser-supplied identity, origin, cookies, or authorization headers as proof of the editor. The backend ignores browser identity selectors, rejects requests carrying a browser Origin header, binds the filter and decision calls to the configured PostgreSQL login, and sends private no-store responses. No public site routes are added. Production sign-in and actor mapping need owner approval and a reviewed TLS deployment boundary.

| Request | Response |
|---|---|
| `GET /v1/identity` | Bound `actorId` for the current authenticated connection |
| `GET /v1/queue?after=<id>&limit=30` | `items` and `nextAfter` |
| `GET /v1/cases/<encoded-id>` | `item` with current evidence, proposal citations, eligibility, full decision history and readiness |
| `POST /v1/cases/<encoded-id>/reviews` | `decisionId` and `disposition`. Send JSON and an `Idempotency-Key` header |

Use the types in [editorial.ts](editorial.ts) and the [HTTP fixtures](fixtures/editorial-http-v1.json). Build the review command from the fetched case and proposal revisions, include the reason and explicit legal acknowledgement when prompted, and refresh the case after HTTP 409 with `refresh-case`. A conflicting replay returns 409 `idempotency-conflict`. Authentication failure is 401, an unauthorized login is 403, malformed or invalid review input is 400, and an exact review retry returns 200 with the existing decision. Only new decisions return 201. Review responses never authorize publication.

## Agent D discovery

`npm run acd:backend:editorial -- ingest FILE` accepts a `CollectionHandoff` from [discovery-handoff.ts](discovery-handoff.ts) as the local operator. It uses the existing `CollectedVacancy` plus normalized, retained evidence, capture key and expected predecessor. It resolves the existing repository registry and retains the canonical employer ID, configured source URL, original vacancy and application URLs, requisition, original posting/deadline text and raw collected evidence. Capture retries return the same revision. Reject mismatched registered source/employer pairs and stale predecessors. Cross-source matches still need explicit identity review.

Use `editorial source-failure FILE` with a registered `sourceId`, collector failure `outcome` and `note` to report an inaccessible source without a vacancy or availability change. This command emits a structured result for the calling operator log. It does not start a collector or update the catalogue.

## Integration order and limitations

Keep the readiness gate and scoped roles from `acd-v2`. Review this backend PR, then review the employer registry #22 and Agent A's #23 stack in dependency order. Only wire the actual producer and frontend to the private API after the contracts and protected web identity bridge are approved. The verification checkout can combine the branches without pushing the result. The model pilot dependencies remain separate draft changes. There is no automatic merge, paid inference, recurring schedule, or publication.

The 29 November local SQLite inspection found no vacancy, decision or expiry rows to recover. Historical recovery needs the original populated backup. The public TypeScript publisher remains authoritative.
