# ACD2 description review

[The ACD1 editorial standard](job-description-standard.md) applies to all job copy. This review is confined to ACD2’s test board. It cannot grant publication approval.

## Worklist

The one-time migration `tools/acd/backend/preview-description-review.sql` starts from the immutable preview batch 10. It excludes all 19 previously checked sources. The remaining 85 exact URLs represent 26 employers. Slots refer to original array positions, never to the order in the browser.

Read pending rows in short groups. Compare each draft with the full current employer or authorised ATS advert. Check requisition, employer, location, position, dates and onward route. Retain timestamp, URL, source findings and any redirects or access failures privately. Different vacancies with the same title need independent checks. A search result or HTTP success cannot confirm a job.

## Saving and resuming

Use `acd.preview_description_save(jsonb)` under the isolated preview migrator. Supply slot, original url, status and evidence with the exact source URL, timestamp and specific findings. For usable descriptions include summary, aboutRole, responsibilities, requirements, notes and optional experience. No other fields are imported from generated copy.

| State | Handling |
| --- | --- |
| pending | Read and compare the full advert. |
| verified | The full text supports the description and ACD1 targets. |
| limited | The full text supports a shorter description. Document the exact limitation in evidence.exception. |
| blocked | The source is incomplete or contradictory. Preserve existing copy, try another official route and leave unresolved evidence for review. |
| unavailable | A confirmed inactive application route disables Apply. Preserve the record and original URL. |

Call `SELECT acd.preview_description_checkpoint()` after each group and on resumption. The function serialises writes, appends an immutable preview version and records the batch ID in applied_in. Repeated calls with no unapplied edits do nothing. If another research process replaces the baseline, stop and reconcile the sources. Never change the protected version pointer by hand. The candidate view selects an explicit list of fields. The private evidence and audit history stay outside it.

Verify that the candidate view still has 104 draft records before expiry and duplicate filtering. Check rendered detail pages, application status and section text. Inspect source exceptions alongside the numerical checks. Keep live publication, alerts and matching separate.

## Workday rechecks

The three Workday records with complete 23 December captures can display dated source copy while a new check is blocked. This is restricted to those source identities and requires a capture digest. Preserve the original check date, show the pending status and retain the employer link. Retry each blocked record separately. An unchanged access error leaves its previous copy intact. Confirmed unavailability disables the link. A successful recheck creates another version and clears the pending label.
