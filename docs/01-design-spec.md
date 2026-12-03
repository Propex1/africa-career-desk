# Africa Career Desk 2.0: Design specification

Design version: see `HANDOFF-MANIFEST.json` at the root of this branch (3 December 2026).
Source: the interactive ACD 2.0 prototype, built from the "ACD 2.0 Master Product Design Brief", the Africa Career Desk 2.0 design system (Direction 01, Arch logo), the live site africacareerdesk.com and the repository `Propex1/africa-career-desk`, branch `acd-v2` at `688e81e`.

This document is the single source of truth for the design. Where it differs from the original Master Brief, this document wins, because it records decisions the product owner made after reviewing the prototype (see section 12). Section numbers here are referenced from the other documents in `docs/`.

---

## 0. Instructions for whoever implements this (Agent C, or an AI assistant)

You are helping the product owner build ACD 2.0 in the existing codebase (`Propex1/africa-career-desk`, branch `acd-v2`).

1. Build with the repository's existing stack, Tailwind tokens and components. Do not copy the prototype's HTML or CSS into production. They are a visual and behavioural reference only.
2. Reuse existing components (Header, Footer, JobsBoard, CompactJobCard, CareerAreaFilter, JobDetailHeader, ApplyPanel, ProgrammeCard and so on) and extend them. Create new components only where section 11 lists them.
3. Keep existing live URLs and redirects. Proposed routes in this document are suggestions.
4. British English everywhere. No salaries, no "N/A", no public pricing for employers.
5. Everything in the prototype was simulated. Authentication, emails, alert delivery, employer submissions and the editorial backend need real implementations and owner decisions (section 13).
6. Work page by page. For each page: confirm the existing component, list changes, implement, then check the states listed (empty, loading, error, validation, mobile).
7. When something here is ambiguous, ask the product owner instead of inventing.

### Where to find things

The root `README.md` explains the branch layout. In short: run the interactive prototype from `prototype/`, look up exact copy and behaviour in `prototype/source/Main.dc.html`, exact values in `prototype/styles/acd-prototype.css`, screenshots of every screen in `layouts/`, tokens and icons in `design-system/`, and journeys, component states and implementation requirements in `docs/02` to `docs/05`.

---

## 1. Design principles

- **Clean, calm, premium, understated.** Generous whitespace, few colours, no decoration that doesn't carry meaning.
- **Navy for text and headings, dark green for action and selection.** Dark green is reserved for primary buttons, selected options, active states and small accents. Backgrounds stay off-white or very pale green.
- **Simple over clever.** Remove a feature rather than add explanation. Short copy, one idea per sentence.
- **Honest about what ACD does.** ACD curates and links to official application pages. It does not receive, submit or track applications, and says so where it matters.
- **Private by default.** Candidate profile data is never shown to employers.
- **Accessible.** Real form controls, visible labels, 2px green focus rings, 44px touch targets, WCAG AA contrast, `prefers-reduced-motion` respected.

---

## 2. Design tokens

### Colour

| Token | Hex | Use |
|---|---|---|
| surface | `#fbfbf8` | Page background (off-white) |
| white | `#ffffff` | Cards, panels, inputs |
| navy | `#142b3f` | Headings, primary text, brand |
| body | `#46555e` | Body text |
| muted | `#5a6b73` | Secondary text, hints |
| green | `#16522a` | Primary buttons, selected states, links, accents |
| green-dark | `#123f20` | Primary hover |
| tag-green-text | `#2c5340` | Tag text |
| tag-green-bg | `#eaf1ec` | Tags, count badges, chips |
| green-tint | `#dceadc` | Avatar background, focus halos |
| green-pale | `#f4f7f4` | Selected tile background, subtle panels, onboarding background top |
| tag-muted-bg | `#f4f4ee` | Neutral tags |
| border | `#ecece4` | Card and divider borders |
| control | `#879399` | Input and checkbox borders |
| border-green | `#d7e2da` | Borders of green-tinted elements |
| border-hover | `#8eaf98` | Hover border on selectable tiles |
| caution | `#806000` on `#fff8e1`, border `#f5e08a` | Validation and warnings (the system has no red; amber + icon + text) |
| arch green on dark | `#8dc29f` | Accent on dark green panels only |

Large dark surfaces are rare and deliberate: the brand green gradient (`#18592e → #16522a → #0f3a1d`) for the sign-up/log-in side panel, and solid navy (`#142b3f`) only for the "Why Africa Career Desk" band on the employer page and for toasts. Candidate onboarding and account pages stay light.

### Typography

- **Headings:** Newsreader (serif), weight 500, tight letter-spacing (−0.3 to −0.8px). Page titles 40–44px desktop, 30–34px mobile. Section titles 24–28px.
- **Body and UI:** IBM Plex Sans, 15px base, line-height 1.5. Labels 14px/600. Hints 13–13.5px muted.
- **Job board card titles:** Georgia (current live site) until the owner decides between Georgia and Newsreader.
- Load both via Google Fonts (`Newsreader:opsz,wght@6..72,400;6..72,500` and `IBM Plex Sans:wght@400;500;600`).

### Shape, spacing, elevation

- Radii: 6 (small), 10 (buttons, inputs), 12–14 (tiles, cards), 18 (panels, section cards), pill (999px) for tags, chips and tabs' badges.
- Containers: 1180px content, 1216px board. Page side padding 32px desktop, 14–16px mobile.
- Header: sticky, 74px, translucent surface with blur, 1px bottom border.
- Cards: white, 1px `border`, very soft shadow `0 1px 2px rgba(20,43,63,.04), 0 12px 32px -26px rgba(20,43,63,.2)`.
- Buttons: min-height 44px, radius 10, 14px/600. Primary = green background, **white text**. Outline = white background, control border, navy text. Quiet = text only.
- Focus: 2px solid green outline, 2px offset, on every interactive element.
- Motion: 150ms colour/border transitions; content entrance 300–800ms ease-out; everything disabled under `prefers-reduced-motion`.

---

## 3. Global layout

### Header

- Left: Arch logo (links home).
- Centre/right navigation:
  - **Guests:** Jobs · Programmes · Open Applications · For Employers, then Log in (quiet) and Sign up (primary).
  - **Signed-in candidates:** Jobs · Programmes · Open Applications. **"For Employers" is hidden when signed in.** It stays in the footer.
- Signed-in actions: bookmark button with a green count badge (number of Saved roles only), then a round avatar with initials (green-tint background) that opens the account menu: My Jobs, My Profile, Account Settings, Log out.
- Active nav item: navy text with a 2px green underline.
- Mobile: hamburger opens a full-width menu with the same items and rules.

### Footer

Logo and one-line description; links Jobs, Programmes, Open Applications, For Employers, About, Privacy Policy, Terms; newsletter field ("The ACD newsletter. Selected jobs and career insights, weekly. No account needed." with email + Subscribe); trust line "Curated, not scraped. Each role links to its employer or documented recruitment source."; copyright; independence disclaimer.

### Shared components

- **Toast:** navy pill at bottom centre, white text, optional "Undo" action, auto-dismiss.
- **Dialog:** centred modal on desktop, bottom sheet on mobile; focus trapped; Escape closes; first field focused.
- **Validation:** inline under the field (amber text with icon) plus a summary at the top of the form ("Check the highlighted fields."). Entered values are always kept.

---

## 4. Jobs board, job detail, Programmes, Open Applications

These follow the existing site and the original handoff (`docs/archive/2026-11-30-first-prototype-handoff.txt`) and `docs/02-navigation-and-journeys.md`. Key points:

- Board: hero, search, filters (Region, Country, Career Area, Experience, Language, Date added), active chips, result count, sort (curated, most recent, deadline), compact cards, newsletter block after the 8th card.
- Signed-in candidates see two views on the board: **For You** (default, built from their preferences) and **All Jobs**.
- Bookmark on every card and on the detail page. Guests who bookmark are asked to log in or sign up, and the job is saved once they're in.
- Job detail keeps the 330px apply panel. Apply opens the official employer page in a new tab (the prototype shows a "Leaving Africa Career Desk" dialog only because it can't open real pages; production should be a normal link).

### "Did you apply?" prompt (new, keep it simple)

ACD cannot see applications made on employer sites, so it asks once, in one click.

- When a signed-in candidate has clicked Apply on a job and comes back to that job page, show a small box under the apply buttons:
  - Pale green background (`green-pale`), `border-green` border, radius 12, padding 14×16.
  - Question: **"Did you apply for this role?"** (14.5px/600 navy).
  - Buttons: **"Yes, I applied"** (primary, small) and **"Not yet"** (quiet, small).
- "Yes, I applied" moves the job to My Jobs › Applied (also if it wasn't saved before) and shows a toast "Marked as applied. Find it under Applied." with Undo.
- "Not yet" hides the box. It comes back only if the candidate clicks Apply again.
- Not shown to guests, on closed roles, or once the job is already marked applied.
- No pop-up, no email follow-up, no reminders.
- "Mark as applied" also stays available on Saved items in My Jobs.

---

## 5. For Employers page

Route: `/for-employers`. Standard header and footer. No pricing, no employer accounts, no payment, no internal annotations, no yellow badges.

### 5.1 Hero (two columns on desktop, stacked on mobile)

- Left:
  - H1: **"Reach Africa's finance talent."**
  - Lead: "Connect with a specialised community of finance, investment and banking professionals across Africa."
  - Button: **Get in touch** (primary, opens the contact modal).
- Right: animated Africa map (see 5.5) inside soft concentric rings, with two small floating labels: "Editorially reviewed roles" and "7 career areas · 23 role types".
- Below the hero: a slow horizontal ticker (marquee) of the seven career areas, separated by small dots. Pauses on hover; static under reduced motion.

### 5.2 What we offer

Section title "What we offer". Two equal cards side by side (stacked on mobile), white, subtle border, green icon tile top-left, generous padding.

**Job listings**
"List your finance and investment vacancies on Africa Career Desk for free, subject to editorial review."
Check list (green circular check icons):
- Free standard listing for relevant roles
- Reviewed by our editorial team and linked to your official application page
- Found by candidates searching by career area, country and experience
- Included in personalised job alerts for matching candidates

Link button: **Submit a vacancy** → opens the contact modal with "Submit a vacancy" preselected.

**Vacancy promotion**
"Give your vacancies greater visibility through prominent placement on our job board, promotion on LinkedIn and inclusion in our newsletter."
- Prominent placement on the ACD job board
- Promotion to our LinkedIn audience
- Featured in the ACD newsletter
- Planned with you personally by the ACD team

Link button: **Promote a vacancy** → opens the modal with "Promote a vacancy" preselected.

### 5.3 Why Africa Career Desk

A full-width band in brand navy (`#142b3f`) with a faint light dotted map on the right. Text is off-white; icons sit in round tiles with a light outline. Section title "Why Africa Career Desk". Three compact columns with small icons and thin vertical dividers (stacked on mobile):
- **Focused audience.** Professionals in finance, investment, banking and financial leadership.
- **Curated platform.** Relevant opportunities, editorially reviewed and linked to official application sources.
- **Africa-focused reach.** Coverage across African markets and international roles with an Africa mandate.

### 5.4 Final call to action

A centred card: **"Interested in working with us?"** / "Tell us about your hiring needs and we'll get back to you personally." / **Get in touch** (primary).

### 5.5 Contact modal (one modal for all buttons)

Title "Get in touch". Intro "Tell us how we can help. The ACD team reviews every message and replies personally."

Field 1, always first: **"I'm interested in"** (select): Select an option · Submit a vacancy · Promote a vacancy · Other recruitment enquiries. The remaining fields depend on the choice:

| Field | Submit a vacancy | Promote a vacancy | Other enquiries |
|---|---|---|---|
| Company name | required | required | required |
| Contact name | – | required | required |
| Work email | required | required | required |
| Official vacancy link ("The employer's careers page or official recruitment system.") | required, valid URL | optional, label "Vacancy link" | – |
| Additional information | optional | – | – |
| Message | – | required | required |

- Submit a vacancy shows a note under the select: "Relevant finance and investment vacancies are listed for free, subject to editorial review."
- Message placeholders: promote "For example: the role, markets and timing, and the visibility you'd like."; other "For example: the roles you're hiring for, markets and timing."
- Button: "Submit vacancy" or "Send message"; "Sending…" while busy; on failure an inline error "We couldn't send your message. Your answers are still here, so please try again." and the button reads "Try again".
- Success state replaces the form: Submit → "Thank you" / "We've received your vacancy submission and will review it. Relevant vacancies are added to the board after editorial review." Others → "Thank you for your enquiry" / "The ACD team will review your message and get in touch at {email}." Button "Back to For Employers".
- Never say a vacancy is "published" on submission.

### 5.6 Map animation (hero)

- Base: `africa-map-dots-navy.svg` (viewBox `0 0 536 569`).
- Overlay SVG with the same viewBox: city dots, gentle pulse rings and curved routes (quadratic Bézier) between cities that draw in on load (stroke-dashoffset), then small light "comets" travel along them on a loop with staggered delays.
- City coordinates in the viewBox: Casablanca 106.9,33.8 · Cairo 364.5,65.5 · Dakar 15.4,174.7 · Abidjan 107.9,252.4 · Accra 136.5,250.6 · Lagos 163.8,244.1 · Nairobi 417.8,304.1 · Kigali 367,309 · Johannesburg 345.3,493.5 · Cape Town 277.3,549.5. Labelled chips for the main hubs.
- Routes used: Casablanca–Lagos, Dakar–Abidjan, Lagos–Nairobi, Cairo–Nairobi, Nairobi–Johannesburg, Lagos–Johannesburg, Johannesburg–Cape Town, Accra–Kigali.
- All motion is CSS only and disabled under reduced motion (routes shown fully drawn, no comets). Exact values: `prototype/styles/acd-prototype.css`, sections "For Employers, revision 3/4".

---

## 6. Sign up, log in, reset password

Route suggestions: `/signup`, `/login`, `/login/reset`. Split screen on desktop (form left, brand panel right); form only on mobile.

**Left (form):** white, narrow column (~400px), centred.
- Sign up: heading **"Create your account"**, sub "Free. You can still browse and apply without one." Social buttons (Google, LinkedIn: pending the owner's auth decision), "or" divider, Full name, Email address, Password (show/hide), primary **Create account**, "Already have an account? Log in", consent line "By creating an account you agree to the Terms and Privacy Policy."
- Log in: **"Welcome back"** / "Log in to see the jobs picked for you." Email, Password, "Forgot password?", **Log in**, "New to Africa Career Desk? Create a free account".
- Reset: "Reset your password" / "We'll email you a link to set a new one." → "Check your inbox" / "If an account exists for {email}, we've sent a link to reset your password." (never reveal whether an account exists).
- If the person arrived by bookmarking a job: note "We'll save "{job title}" when your account is ready."

**Right (brand panel):** brand green gradient, rounded, faint light dotted map, generous spacing between elements.
- Sign up: title "Your next finance role in Africa starts here." / "Curated finance and investment opportunities across Africa, picked for your interests."
- Log in: "Pick up where you left off." / "Your matches, saved roles and job alerts, all in one place."
- Three check items: "A For You feed built from your preferences" · "Save roles and track your applications" · "Daily or weekly job alerts, or none".
- Bottom line of career areas in small light text.

---

## 7. Onboarding (after sign-up)

Background: calm light gradient from `green-pale` at the top to `surface`, full width under the header. No dark backgrounds, no dots, no decorative lines, no side panel. Single centred column, max-width 820px.

**Stepper** at the top: Account ✓ · Preferences · About you. Done steps: green filled circle with white check. Current: white circle, green border and number, soft green halo. Upcoming: grey outline. Connector lines grey, green after completed steps. On mobile only the current step's label shows.

### Step 2: Preferences (required)

- H1 "Tell us what you're looking for." Sub "Four quick choices shape your For You feed and job alerts. You can change them at any time."
- Four white section cards (radius 18). Each card header: small number badge (1–4, pale green rounded square, serif numeral), title, one-line hint, and on the right a green count tag ("3 selected", "All", "Weekly") that only appears once something is chosen.

1. **Career interests.** "Choose one or more areas." Tiles in a responsive grid: "All career areas" (Every finance and investment role on ACD) + the 7 areas, each with its role types as a hint ("Private Equity & Growth, Venture Capital and 3 more"). Selected tile: green border, `green-pale` fill, round green tick top-right. Unselected: grey ring. Native checkbox visually hidden but keyboard-accessible.
   Optional below: **"Narrow within your areas (optional)"**: for each chosen area a row "Private Markets · all 5 role types" that expands to role-type checkboxes ("3 of 5 role types" when narrowed).
2. **Preferred countries.** "Search, or choose All African markets." A searchable multi-select dropdown (section 9).
3. **Experience level.** "Every level you're open to." Pills: All levels, Analyst, Associate, Mid-level, Senior, Leadership. Selected pill: green with round tick.
4. **Email alerts.** "How often to hear about new matches. Emails are up to you." Three cards with icons: Daily (sun) "A digest on days when new matching roles are published." · Weekly (calendar) "One digest a week with new matching roles." · No email alerts (bell with slash) "See matches in For You only. Turn alerts on at any time." Footnote "Only new matches, never empty emails. Unsubscribe in one click."

Footer: Back (quiet) and **Continue** (primary). All four sections are required; on Continue with gaps, show the error summary and highlight the sections.

### Step 3: About you (optional)

- H1 "Tell us a little about yourself." Sub "Optional. Answer any, all or none, and edit it later in My Profile." A small white pill with a green shield: "Private by default. Never shown to employers."
- One white card with groups, each headed by a small icon tile and an uppercase label:
  - **Work:** Current employer (placeholder "Leave blank if studying or between roles"), Current position ("e.g. Investment Analyst").
  - **Education:** University or business school, Highest qualification (select), Field of study ("e.g. Economics"), Graduation year (select).
- Actions: **Skip for now** (quiet) and **Save and continue** (primary). Then the candidate lands on For You.

---

## 8. Candidate account

Layout: left sidebar (My Jobs, My Profile, Account Settings; active item pale green with green text and icon) and main content. On mobile the sidebar becomes a horizontal row.

### 8.1 My Jobs

- Title "My Jobs". Sub "Roles you've saved and applications you've marked yourself. ACD doesn't receive or track applications made on employer sites."
- Tabs with counts: **Saved · Applied · Archived**.
- Rows: initials logo tile, title (serif, green link), company · location, deadline, status note ("Saved 28 Nov", "Marked as applied by you on 24 Nov", "Archived"), actions on the right.
  - Saved: Apply, Mark as applied, Archive, Unsave.
  - Applied: Undo applied, Archive (applied items can't be deleted directly).
  - Archived: Restore (back to where it was), Remove.
- Every status change shows a toast with Undo. Closed roles stay with a "Closed" label and no Apply.
- Empty states per tab with a "Browse jobs" button.
- **Open decision:** the owner is weighing keeping Archived vs. a lighter version (show the Archived tab only once something is archived). Implement so that hiding the tab when empty is a one-line change.

### 8.2 My Profile (merged: replaces the separate "Job Alerts" page)

- Header: round avatar (64px, initials, green-tint), H1 "My Profile", email underneath in muted text.
- **Two real tabs** (underlined tab row; active tab green text with a 2.5px green underline; arrow keys switch tabs; ARIA `tablist`/`tab`/`tabpanel`):
  - **Personal information**
  - **Job preferences**, with a small green tag showing the alert setting ("Weekly alerts", "Daily alerts", "Alerts off", "Not set").
- Only the active tab's content and save button are shown. Unsaved changes in one tab are kept when switching.

**Personal information tab:** one white card.
- Basic details: Full name (required), Email address shown in a pale green read-only box with a "Change" link to Account Settings.
- Work and Education groups (same fields as onboarding step 3), each with a small grey "Optional" tag.
- Discreet note above the actions: lock icon + "Your professional details are private and never shown to employers." (13px muted).
- Actions row (top border): "Clear optional details" link on the left, **Save personal information** (primary) on the right. Toast "Personal information saved."

**Job preferences tab:**
- Alert status bar (pale green): current alert status and a "Preview a sample alert email" link.
- The same four sections as onboarding but **without number badges** and **more compact**: career tiles shorter (padding ~11px, role-type hint truncated to one line with an ellipsis), smaller gaps.
- Countries: the searchable multi-select with regions (section 9).
- Optional "Narrow within your areas" kept. No "Proposal" tags or dashed annotations.
- Sticky save bar at the bottom of the screen, only within this tab: live count "{n} live roles match these choices", "Unsaved changes" with Discard, and **Save preferences**.
- Links into this tab: "Manage job alerts" from anywhere, "Manage preferences" in alert emails, "Turn alerts back on" after unsubscribing. All open My Profile on the Job preferences tab. Suggested routes: `/account/profile` and `/account/profile?tab=preferences` (redirect the old `/account/alerts`).

### 8.3 Account Settings

Sections in white panels:
- **Sign-in:** Email address with "Change email"; Password with "Change password". (Depends on the auth provider decision.)
- **Newsletter:** one row "The ACD newsletter / A weekly editorial edition with selected jobs and career insights. Separate from your job alerts." with an on/off switch ("Subscribed" / "Not subscribed"). The former "Personalised job alerts" row was removed (managed in My Profile only).
- **Privacy:** "Your profile is private and never shown to employers." + link to the Privacy Policy.
- **Delete account:** explanation ("Permanently delete your account, saved jobs, preferences and profile. This can't be undone. Applications you've made on employer sites aren't affected.") and a careful confirmation dialog.
- **Log out.**

### 8.4 Alert email and unsubscribe

Sample digest email (only new matching roles, never empty), with "Manage preferences" (→ My Profile › Job preferences) and one-click unsubscribe. The unsubscribe page keeps preferences and For You, and offers "Turn alerts back on".

---

## 9. Country multi-select with regions

Used in onboarding step 2 and My Profile › Job preferences.

**Closed state:** an input-like field (min-height 50px, control border, radius 12) with a green search icon on the left, selected items as removable green tags inside the field, a text input ("Search countries, e.g. Kenya", or "Add another…" once something is selected) and a chevron toggle on the right.

**Open state:** clicking the field or typing opens a floating list below (white, radius 14, shadow, max-height ~280px, scrolls). The field gets a green border and halo. The list contains, in order:
1. All African markets ("No location restriction, including international roles with an Africa mandate")
2. International roles with an Africa mandate ("For example, Africa teams based in London, Paris or Washington")
3. Small uppercase heading **REGIONS**: North Africa, West Africa, Central Africa, East Africa, Southern Africa, each with a count hint ("14 countries", "3 of 14 countries", "All 14 countries")
4. Small uppercase heading **COUNTRIES**: all 54 countries A–Z

Each row has a custom checkbox (green when checked). A region where only some countries are selected shows a dash (indeterminate) instead of a tick.

Footer of the list (pale green): summary ("1 region and 2 markets selected") and a **Done** button. The list stays open while ticking several items; it closes with Done, a click outside, or Escape. Typing filters all rows (labels only); headings appear only above groups with results.

**Behaviour:**
- Ticking a region selects all its countries; unticking clears them. Individual countries can then be unticked.
- When every country of a region is selected, the tags in the field collapse into one region tag ("East Africa"); removing that tag clears the region.
- Matching stays country-based. Regions are a selection shortcut, not a separate location type.
- Disable browser autofill on the search input (use an unknown `autocomplete` token and `type="search"`; Chrome otherwise offers saved addresses).

**Regions (African Union, all 54 countries, each in exactly one region):**
- **North Africa (6):** Algeria, Egypt, Libya, Mauritania, Morocco, Tunisia
- **West Africa (15):** Benin, Burkina Faso, Cabo Verde, Côte d'Ivoire, The Gambia, Ghana, Guinea, Guinea-Bissau, Liberia, Mali, Niger, Nigeria, Senegal, Sierra Leone, Togo
- **Central Africa (9):** Burundi, Cameroon, Central African Republic, Chad, Congo, Democratic Republic of the Congo, Equatorial Guinea, Gabon, São Tomé and Príncipe
- **East Africa (14):** Comoros, Djibouti, Eritrea, Ethiopia, Kenya, Madagascar, Mauritius, Rwanda, Seychelles, Somalia, South Sudan, Sudan, Tanzania, Uganda
- **Southern Africa (10):** Angola, Botswana, Eswatini, Lesotho, Malawi, Mozambique, Namibia, South Africa, Zambia, Zimbabwe

Note: Burundi (and sometimes DR Congo) is often treated as East Africa in investment practice (EAC member). The AU grouping is the current decision; the owner may move it.

---

## 10. Reference data and rules

### Career areas and role types (7 areas, 23 role types)

The UI says **"role types"**, never "specialisms".

- **Private Markets:** Private Equity & Growth, Venture Capital, Private Credit, Infrastructure & Real Assets, Fund Investments & Secondaries
- **Development Finance:** Investment & Lending, Advisory & Capital Mobilisation
- **Investment Banking & Advisory:** M&A & Corporate Finance, Transaction & Restructuring Advisory, Capital Markets
- **Asset Management & Research:** Portfolio Management, Investment Research, Investment Advisory & Wealth Management
- **Global Markets & Structuring:** Institutional Sales & Trading, Structuring & Financial Engineering
- **Banking & Structured Finance:** Corporate Banking, Project & Structured Finance, Trade & Syndicated Finance, Treasury, Funding & ALM
- **Corporate Finance & Strategy:** Corporate M&A, Strategic Finance & Investments, FP&A & Finance Leadership, Corporate Investor Relations

### Experience levels
Analyst, Associate, Mid-level, Senior, Leadership (plus "All levels").

### Alert frequency
daily, weekly, off (labels and descriptions in section 7).

### Matching rules (assumptions to confirm)
- OR within a dimension, AND across dimensions. "All" removes that dimension's constraint.
- "All African markets" includes international roles with an Africa mandate; "International roles with an Africa mandate" is a separate option for people who pick specific countries.
- When levels are chosen, roles without a stated level are left out of For You, with a note linking to All Jobs.
- Unclassified roles appear in For You only with "All career areas".
- Live match count shown in the preferences save bar.

---

## 11. Components to build or extend

Existing (extend): Header (signed-in variant without For Employers), Footer, JobsBoard, CompactJobCard (+ bookmark), JobDetailHeader, ApplyPanel (+ "Did you apply?" prompt), ProgrammeCard, OpenAppCard, EmptyState, Button, Tag.

New:
- AccountMenu, SavedShortcut (bookmark + count badge), ViewTabs (For You / All Jobs)
- AuthSplitLayout (form + green brand panel), AuthForm variants
- Stepper, PreferenceSection (card with optional number badge and count tag), AreaTiles, RoleTypeRefine, CountryMultiSelect (with regions), LevelPills, FrequencyCards
- ProfileTabs, PersonalInfoForm, PreferencesForm with StickySaveBar
- MyJobsTabs and MyJobsRow, Toast with Undo, Dialog / BottomSheet
- EmployerHero with AnimatedAfricaMap, CareerAreaTicker, OfferCard with CheckList, WhyBand, ContactModal
- AppliedPrompt

---

## 12. Decisions made after the original brief (most recent last)

1. **For Employers redesigned** to the owner's reference: hero, two offer cards, "Why Africa Career Desk", final CTA, one contact modal with "I'm interested in". Employer Branding and Targeted Recruitment Campaigns removed. No pricing, accounts or payments.
2. Employer page made less flat: animated Africa map with city routes, career-area ticker, navy "Why" band with a dotted map. Check-mark benefit lists sit inside the two offer cards (not in the hero).
3. Green buttons always have white text.
4. **Sign-up and log-in simplified** into a split screen with less text, inspired by modern SaaS sign-up pages. The side panel uses brand green, not navy.
5. **Onboarding:** light, calm background (pale green to off-white). Dark green backgrounds, dot grids, curved lines and side panels were tried and rejected. Navy headings; dark green only for buttons, selections and accents.
6. Long privacy paragraph removed from My Profile; replaced by a discreet one-line note.
7. **Job Alerts merged into My Profile** as a "Job preferences" tab next to "Personal information". Real tabs, one save button per tab, no number badges, more compact tiles.
8. **Country list replaced by a searchable multi-select dropdown**, then **African regions added** (AU grouping) as selection shortcuts.
9. "Proposal" annotations removed from the product UI.
10. "Specialisms" renamed to **"role types"** everywhere.
11. Account Settings: "Email communication" reduced to **"Newsletter"** (job alerts live only in My Profile).
12. **"Did you apply?"**: a single, one-click inline question on the job page after Apply; no pop-ups or emails.
13. **"For Employers" hidden from the header when signed in** (still in the footer).

---

## 13. Open decisions for the product owner

- Sign-in method (email + password, Google, LinkedIn) and auth provider; alert email provider, timing and sender address.
- Board typeface: Georgia or Newsreader.
- My Jobs › Archived: keep as is, or show only when used.
- Region grouping edge cases (Burundi, DR Congo, Angola).
- Matching details for missing experience levels and international roles.
- Which promotional services launch for employers, and whether to show audience figures.
- Whether saves and alerts extend to Programmes and Open Applications.
- Privacy Policy and Terms text before accounts launch.
- A dedicated error colour, if amber isn't acceptable.
- Editorial workspace: queue groupings vs. backend states, publication policy (see `docs/archive/2026-11-30-first-prototype-handoff.txt` and the editorial section of `prototype/source/Main.dc.html`).

---

## 14. Do not

- Don't show the yellow "PROTOTYPE" bar, view switcher, board-state selector, "Proposal markers" or "Reset demo". They are review tooling, not product.
- Don't copy fictional jobs, employers, people or `.example` links into production.
- Don't use navy as a large background colour anywhere except the employer "Why" band (and toasts).
- Don't add public pricing, employer accounts or payment flows.
- Don't mark a job as applied automatically when someone clicks Apply.
- Don't show candidate profile data to employers, ever.
- Don't use the words "specialism" or "Proposal" in the UI.

---

## 15. Suggested first prompt for an AI assistant

> Read `README.md` on the `design-handoff` branch of `Propex1/africa-career-desk`, then `docs/01-design-spec.md` completely, and open `prototype/index.html` (or the screenshots in `layouts/`). Propose an implementation plan for the `acd-v2` branch page by page, starting with the shared pieces (tokens, header and footer variants, buttons, toast, dialog), then For Employers, then auth and onboarding, then My Profile and My Jobs. For each step list the files you will change and wait for the owner's go-ahead before writing code. Follow the existing components and Tailwind tokens; use the prototype only as a visual and behavioural reference.
