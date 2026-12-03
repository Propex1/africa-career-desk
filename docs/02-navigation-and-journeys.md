# Navigation, interactions and user journeys

All journeys can be clicked through in the interactive prototype (`prototype/index.html`). The yellow prototype bar at the top switches between starting points ("View as") and simulates board states. It is review tooling, not product.

Start points (also available as `?start=` in the prototype URL):

| `?start=` | Who | Lands on |
|---|---|---|
| `guest` | Visitor, not signed in | Jobs board (All Jobs) |
| `candidate` | Amina, signed in, setup complete | Jobs board, For You view |
| `myjobs` | Amina | My Jobs |
| `new-candidate` | New visitor | Sign up |
| `incomplete` | Sam, signed in, preferences not set | Jobs board with "finish setup" prompts |
| `employers` | Employer | For Employers |
| `editorial` | ACD editor | Editorial workspace (private) |

---

## 1. Site map and routes

Routes are suggestions. Keep every existing live URL and redirect.

| Page | Access | Suggested route | Status |
|---|---|---|---|
| Jobs board (For You / All Jobs) | Everyone; For You when signed in | `/` | existing, extended |
| Job detail | Everyone | `/jobs/[slug]` | existing, extended |
| Programmes, programme detail | Everyone | `/programmes`, `/programmes/[slug]` | existing |
| Open Applications, detail | Everyone | `/open-applications`, `/open-applications/[slug]` | existing |
| For Employers | Everyone | `/for-employers` | new |
| About | Everyone | `/about` | existing, shortened |
| Privacy Policy, Terms | Everyone | `/privacy`, `/terms` | placeholders, text to be supplied |
| Sign up, Log in, Reset password | Guests | `/signup`, `/login`, `/login/reset` | new |
| Onboarding: Preferences (required) | New candidate | `/onboarding` | new |
| Onboarding: About you (optional) | New candidate | `/onboarding/profile` | new |
| My Jobs (Saved, Applied, Archived) | Candidate | `/account/jobs` | new |
| My Profile (tabs: Personal information, Job preferences) | Candidate | `/account/profile`, `/account/profile?tab=preferences` | new; replaces a separate Job Alerts page |
| Account Settings | Candidate | `/account/settings` | new |
| Alert email, Unsubscribe | Candidate | email; `/alerts/unsubscribe` | new |
| Editorial workspace | Authorised editors only | `/admin/editorial` | new, private |

Redirect any earlier `/account/alerts` link to `/account/profile?tab=preferences`.

## 2. Header and menus

| State | Main navigation | Right side |
|---|---|---|
| Guest | Jobs · Programmes · Open Applications · For Employers | Log in, Sign up |
| Signed in | Jobs · Programmes · Open Applications (For Employers hidden; it stays in the footer) | Saved shortcut (bookmark with count of Saved roles), avatar with initials |

- Account menu (avatar): My Jobs, My Profile, Account Settings, Log out. Closes on Escape, outside click or selection. (Production: add arrow-key movement between items, which the prototype doesn't implement.)
- Below 1100px: hamburger opens a full-width menu with the same items and rules, plus Log in / Sign up for guests or the account links for candidates.
- Account area: left sidebar (My Jobs, My Profile, Account Settings) on desktop; a horizontally scrollable row on mobile.

## 3. Global interaction rules

- **Back to results** on a job detail page restores the board's filters, sort, view and scroll position.
- **Bookmark** toggles Saved instantly with a toast and Undo. A guest who bookmarks sees a small dialog (log in or create account); after signing in, the job is saved and they return to where they were.
- **Apply** opens the official employer page in a new tab. ACD never claims to receive or track applications. When a signed-in candidate returns to that job page, a one-click "Did you apply for this role?" box appears (Yes, I applied / Not yet). See spec section 4.
- **Toasts** (navy, bottom centre) confirm every status change and offer Undo where reversible.
- **Dialogs** trap focus, close on Escape, return focus to the trigger, and become bottom sheets on mobile.
- **Forms** validate on submit, keep all entered values, show a summary at the top and an inline message per field. (Production: move focus to the summary on failed submit; the prototype doesn't.)
- **Unsaved changes** in My Profile › Job preferences show a sticky save bar with Discard and Save preferences. Switching tabs keeps the draft.
- **Reduced motion**: all animation (map routes, ticker, entrance motion) stops; content stays complete.

## 4. Journeys

Each journey lists its start point in the prototype and the steps to click.

**A. Guest finds and applies for a job** (`guest`)
Search or filter on the board › open a card › Apply on employer site › the transition note (prototype only) › Back to results restores filters and scroll.

**B. New candidate signs up** (`new-candidate`)
Sign up › Preferences (career areas, countries via the searchable dropdown with regions, experience, email alerts; all required) › About you (optional; Skip for now or Save and continue) › For You board.

**C. Guest saves a job** (`guest`)
Bookmark on a card › dialog: Create account or Log in › finish setup if new › back on the board with the job saved.

**D. Returning candidate** (`guest`, then Log in)
Log in as `amina.diallo@example.com` (any password of 8 or more characters works in the prototype; "Continue with Google" also signs in as Amina) › For You › switch to All Jobs › open or save a role.

**E. Tracking an application** (`candidate`)
Open a job › Apply › back on the job page answer "Yes, I applied" › My Jobs › Applied. Optional: Archive › Archived › Restore. Apply never marks a role as applied by itself.

**F. Editing preferences** (`candidate`)
Account menu › My Profile › Job preferences tab › change career areas, countries (e.g. tick "East Africa") or experience › sticky save bar shows the live match count › Save preferences › For You updates.

**G. Managing alerts** (`candidate`)
My Profile › Job preferences › Email alerts: Daily / Weekly / No email alerts › Save. The sample alert email's "Manage preferences" link and Account Settings links land on this tab. Unsubscribe keeps preferences and offers "Turn alerts back on".

**H. Personal information** (`candidate`)
My Profile › Personal information › edit name and optional work and education details › Save personal information. Never shown to employers.

**I. Newsletter** (`guest` or `candidate`)
Footer or board newsletter block › email › "check your inbox to confirm". No account is created. Signed-in candidates can switch it in Account Settings › Newsletter.

**J. Employer contact** (`employers`)
Get in touch, Submit a vacancy or Promote a vacancy › one modal with "I'm interested in" › fields change by choice › validation › confirmation (never "published").

**K. Unfinished setup** (`incomplete`)
Browse and apply freely; For You, saving, My Jobs and alerts ask the candidate to finish setup first.

**L. Editorial review** (`editorial`, desktop)
Queue groups › open a case › review evidence and AI proposal › readiness checklist › approve for publication (a separate, explicit action) › audit trail.

**M. Unhappy paths**
Over-narrow filters (recovery actions); prototype bar › Board state: Loading, Load error, No For You matches; invalid sign-up, log-in and contact forms; closed role in My Jobs; editorial edge cases (stale evidence, duplicate, failed source, thin evidence).

Screenshots of each step are listed in `docs/04-layout-index.md`.
