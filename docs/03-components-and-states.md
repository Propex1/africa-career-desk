# Components, states and implementation requirements

Values come from `prototype/styles/acd-prototype.css` and `design-system/design-system-tokens.json`. Build them with the repository's Tailwind tokens and components; class names below are the prototype's and only help you find the rules in the stylesheet.

Breakpoints (from the design system): 640px (`sm`), 700px (board mobile), 768px (`md`), 1024px (`lg`), 1100px (board tablet; header switches to the hamburger menu below it). Containers 1180px, board 1216px, prose 780px, apply panel 330px. Touch targets at least 44px; form controls 48px high where space allows.

---

## 1. Foundations

| Element | States and rules |
|---|---|
| Focus | Every interactive element: 2px solid green outline, 2px offset. Never remove without a visible replacement. |
| Motion | 150ms colour and border transitions. Entrance motion 300–800ms ease-out. Everything that moves stops under `prefers-reduced-motion: reduce`, and nothing depends on motion to be understood. |
| Validation | Amber (`#806000` on `#fff8e1`, border `#f5e08a`) with an alert icon and text; never colour alone. Field gets `aria-invalid="true"` and `aria-describedby` to its message. |
| Icons | `design-system/icons/` (36 SVGs, 24×24, 1.7px stroke, `currentColor`). Decorative icons get `aria-hidden="true"`. |

## 2. Controls

| Component | Variants | States |
|---|---|---|
| Button (`.btn`) | Primary (green, white text), Outline (white, control border, navy text), Quiet (text only), Link button (green text + arrow), small (`.btn-sm`), large (`.btn-lg`) | default, hover (primary darkens to `#123f20`; outline border to `#8eaf98`), focus, disabled (primary at reduced opacity, no hover), busy ("Sending…", disabled) |
| Text input, select, textarea | Standard; search field with leading icon | default (control border `#879399`), hover, focus (green border + soft green halo), invalid (amber), disabled, read-only display (pale green box, e.g. email in My Profile) |
| Password field | With Show/Hide toggle button | hidden, shown; toggle has an accessible label |
| Selection tile (`.tile`) | With title and one-line hint; "All" tile | unselected (grey ring), hover (border `#8eaf98`), selected (green border, `#f4f7f4` fill, round green tick), focus (outline on the tile via the hidden native checkbox) |
| Pill (`.popt`) | Experience levels | unselected, hover, selected (green, round tick), focus |
| Option card (`.rcard`) | Email alert frequency, with icon tile | unselected, hover, selected (as tile), focus |
| Checkbox row (`.fopt`) | Countries, regions, role types | unchecked, checked, partial (region with some countries: dash), focus, hover |
| Switch (`.switch`) | Newsletter | off ("Not subscribed"), on ("Subscribed"), focus |
| Chip / tag (`.chip`) | Removable selection tag; static tags on cards | default, hover on remove button, focus |

All selection controls keep a real, visually hidden native input (`.sr`) so keyboard and screen readers work. Groups use `fieldset`/`legend` or `role="group"` with a label.

## 3. Composite components

| Component | Where | States and behaviour |
|---|---|---|
| Header | All pages | guest / signed in (For Employers hidden) / account menu open / mobile menu open; active item navy with 2px green underline; sticky with blurred translucent background |
| Saved shortcut | Header, signed in | count badge = Saved roles only; hidden badge at 0 |
| Account menu | Header | closed / open; closes on Escape, outside click or choice |
| Footer | All pages | newsletter field idle / invalid / "check your inbox" |
| Job card | Board, related roles | default, saved (filled bookmark), "Added today", closed role (in My Jobs only) |
| Apply panel | Job detail (330px column; stacks on mobile) | Source verified / Verification pending pill; open / closed role; saved / not saved |
| "Did you apply?" box | Job detail, signed in, after Apply | hidden / shown (Yes, I applied · Not yet) / replaced by "You marked this as applied on {date}" |
| Board views | Jobs board | All Jobs / For You; loading skeletons; load error with retry; no results with recovery actions (remove filters, clear search); no For You matches with link to preferences and All Jobs; setup-incomplete notice |
| Filter dropdowns | Board (desktop); full-screen sheet on mobile | closed / open / with selections (chips row below) |
| Career area filter | Board | parent includes children; deselecting a child narrows; Private Markets expanded by default |
| Toast | Global | message only / message + Undo; auto-dismiss; `role="status"` |
| Dialog / bottom sheet | Apply transition (prototype only), save prompt, finish setup, contact, delete account | open with focus on first field; Escape closes; focus returns to trigger |
| Contact modal | For Employers | empty (only "I'm interested in") / submit / promote / other / invalid / sending / failed (answers kept, "Try again") / success |
| Animated Africa map | For Employers hero | draw-in, comets and pulses running / reduced motion (static, routes drawn) |
| Career-area ticker | For Employers | scrolling; pauses on hover; static under reduced motion |
| Auth split layout | Sign up, Log in, Reset | form states: empty, invalid fields, form-level error (wrong credentials), sent (reset); green brand panel hidden on mobile |
| Stepper | Onboarding | done (green, tick) / current (white, green ring and halo) / upcoming (grey); labels only for the current step on mobile |
| Preference section card | Onboarding, My Profile | number badge (onboarding only) / count tag shown only once something is chosen / invalid (amber message) |
| Country multi-select | Onboarding, My Profile | closed empty / closed with tags (regions collapse to one tag) / open / filtered / no match ("No country matches …") / partial region; closes with Done, outside click or Escape |
| Role-type refinement | Below career tiles | collapsed rows "Area · all N role types" / expanded checkboxes / "x of N role types" |
| Profile tabs | My Profile | Personal information / Job preferences; arrow keys switch; badge with alert setting hidden on mobile |
| Sticky save bar | My Profile › Job preferences | clean (Save disabled) / unsaved changes (Discard + Save) / saved banner; shows live match count |
| My Jobs row | My Jobs | saved / applied (no delete) / archived (Restore, Remove) / closed role (no Apply) |
| Empty state | My Jobs tabs, board | title, one line, one action |

## 4. Implementation requirements

### Accessibility (WCAG 2.2 AA)
- Real HTML controls and landmarks (`header`, `nav`, `main`, `footer`); one `h1` per page; logical heading order.
- Visible labels on every field; hints and errors linked with `aria-describedby`.
- Colour contrast at AA for all text pairs (the token pairs are chosen for this; re-check any new combination).
- Keyboard: everything reachable and operable; visible focus; no traps except inside open dialogs; Escape closes menus, dropdowns and dialogs.
- Tabs use `tablist`/`tab`/`tabpanel` with arrow-key switching; the country dropdown uses a combobox pattern with `aria-expanded` and `aria-controls`.
- Live regions for toasts and live match counts (`aria-live="polite"`).
- Respect `prefers-reduced-motion`.
- Test with VoiceOver and NVDA, keyboard only, and at 200% zoom. The prototype was designed for this but not tested.

### Responsive
- Design at 1440 and 390; verify 320, 768, 1024 and 1280.
- No horizontal scrolling at any width (the account sidebar row on mobile is the one intentional horizontal scroller).
- Long titles wrap; truncation with an ellipsis is used only for one-line hints (career tile role types).

### Behaviour and data
- Apply links always go to the official employer page or documented recruitment source.
- "Applied" is set only by the candidate. No automatic tracking, no ATS integration claims.
- Preferences: OR within a dimension, AND across dimensions; "All" removes that constraint. Regions are a selection shortcut over countries.
- Alerts list only newly published matching roles, never repeat a role, and are never sent empty. Every alert has one-click unsubscribe.
- Newsletter and job alerts are separate subscriptions.
- Unsaved changes are never lost silently: warn before leaving My Profile with a dirty draft.

### Privacy and security
- Candidate profile data is private by default and never shown to employers.
- Never reveal whether an email has an account (reset password, sign-up conflicts handled carefully).
- Deleting an account removes saved jobs, preferences and profile; applications made on employer sites are unaffected (say so).
- No credentials, real personal data or production URLs in fixtures.

### Performance
- Self-host or preload the two web fonts; keep the map SVGs as static assets (they are ~75 KB each; consider a lighter sprite or canvas if the hero becomes heavy).
- Animations are CSS only (transform, opacity, stroke-dashoffset).

### Copy
- British English; sentence case for headings and buttons; no salaries, no "N/A", no public pricing.
- Words to avoid in the UI: "specialism" (use "role types"), "Proposal", "published" for employer submissions.
