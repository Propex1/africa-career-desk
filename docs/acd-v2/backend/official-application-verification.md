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

Existing classification, duplicate, availability, deadline, morning recheck and human publication gates still apply. The new verification adapters cover the initial handoff. The existing automated morning check remains scoped to Greenhouse. No workflow or schedule is required by this review branch.
