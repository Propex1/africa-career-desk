# Verify official application links before editorial intake

The existing private monitor owns source collection and inventory coverage. Use a completed version 1 report from that monitor within 12 hours of collection. The read-only check leaves the report intact and prints aggregate outcomes for the bounded sample already used by shadow intake, up to three observations per registered source.

```sh
umask 077
gzip -dc "$PRIVATE_EXPORT/candidate-report.json.gz" > "$PRIVATE_EXPORT/candidate-report.json"
node --import tsx tools/acd/backend/hosted-shadow-cli.ts verify-monitor "$PRIVATE_EXPORT/candidate-report.json"
```

Set `ACD_VERIFY_CHROMIUM` to the path of an existing Chromium or Chrome installation for Workable verification. If Playwright is installed outside the checkout, set `ACD_LOCAL_PLAYWRIGHT` to its module path. The browser checks a publicly accessible application page in a fresh context. It does not enter data or submit a form. Run the command where the official ATS hosts are approved and reachable.

Acumen's Greenhouse verifier checks the exact registered requisition, canonical URL, title, location, full description and required public form fields. A missing observed Apply URL can be recovered from the verified posting. CrossBoundary and Open Capital's JazzHR pages use the exact retained posting, structured role facts and a candidate form whose action binds to the same requisition. Workable requires the exact tenant's current Markdown posting, its observed Apply link and the role-matched rendered form. A status 200 or a listing link alone does not qualify. Meridiam uses the exact Recruitee offer and its named public application form. Other sources remain held for a separate application check.

For a disposable database rehearsal, use the existing isolated local database setup, then run:

```sh
node --import tsx tools/acd/backend/hosted-shadow-cli.ts local-monitor "$PRIVATE_EXPORT/candidate-report.json" --verify-apply
```

The opt-in check attaches the existing `ShadowSourceReview` for a verified posting, bound to the original source ID, vacancy key, observed URL and source-text hash. An independently verified destination can fill a missing Apply field in the in-memory handoff. The original report remains the source of the observations. Unknown forms, inaccessible endpoints, changed postings and truncated descriptions receive no source review. Read-only preview verification is independent of the editorial reviewer account and does not use database credentials.

Existing classification, duplicate, availability, deadline, morning recheck and human publication gates still apply. The new verification adapters cover the initial handoff. The existing automated morning check remains scoped to Greenhouse. The verification commands can run independently of the protected workflow.

## Protected preview runner

The protected workflow uses the same application verifier and shadow ledger. The standard Linux runner collects a bounded six-employer sample, checks its preview-only Neon role, and writes the verified run through the shared backend. The credential environment is `acd-operations-preview`. Restrict it to `acd2/work-ops-hosted-cycle` and supply `ACD_OPS_DIRECT_DATABASE_URL` as an environment secret for the existing `acd_preview_shadow_login` role. The direct connection must use certificate verification and channel binding. Keep the role dormant until the credential is installed.

Once the protected environment is ready, a commit changing `.github/acd-hosted-cycle.request` can request `preflight` or `verified-cycle`. Use `preflight` to confirm the credential without collecting or writing records. Use `verified-cycle` on a new Zurich observation day. There is no schedule. Preserve the completed run when testing a later credential.

On 13 December 2026, the standard GitHub runner verified 15 exact applications across six official sources. The integration processed that sealed batch and committed it through the preview shadow worker role using the authenticated Neon connection. The hosted ledger has 15 review cases and 15 verified application receipts. The existing administrator dashboard shows the completed day and those cases. The environment settings API returned HTTP 403, so the permanent runner login was left dormant. [Fresh source verification](https://github.com/Propex1/africa-career-desk/actions/runs/49105180919)
