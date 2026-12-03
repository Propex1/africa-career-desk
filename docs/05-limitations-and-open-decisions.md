# Limitations and open decisions

## What this handoff is not

- **Not production code.** The prototype is a single component with in-memory state and a small helper runtime written for this handoff (`prototype/runtime/dc-lite.js`). Rebuild everything in the `acd-v2` codebase with its own components, routing and data layer.
- **Not connected to anything.** Accounts, sign-in, saved jobs, preferences, alerts, emails, newsletter sign-up, employer messages, AI proposals, source checks and publication approval are all simulated. Nothing is sent or stored; a reload resets the prototype.
- **Not real content.** Every job, employer, programme, person and email address is fictional. Links use `.example` hosts. Don't copy fixtures into production.
- **Not a compliance test.** Accessibility was designed in (real controls, labels, focus, contrast pairs, 44px targets, reduced motion) but has not been tested with screen readers, keyboard-only use across all flows, or across browsers.

## Known limitations of the prototype

| Area | Limitation |
|---|---|
| Apply | Shows a transition note instead of opening the employer page. Production uses a normal link in a new tab. |
| "Did you apply?" | In the prototype the box appears straight after the transition note. Production shows it when the candidate returns to the job page. |
| Keyboard | Account menu has no arrow-key movement; failed forms don't move focus to the error summary. Both are required in production. |
| Unsaved changes | No "leave page?" warning when navigating away from a dirty Job preferences draft. Required in production. |
| Legal pages | Privacy Policy and Terms are placeholders. |
| Editorial workspace | Desktop-first; queue groups are display groupings over mock records, not a backend state machine. Monitoring figures are mock values. |
| Sign-in options | Google and LinkedIn buttons are placeholders until the owner chooses the authentication method. |
| Browser support | Checked in current Chrome only. Verify Safari (macOS and iOS), Firefox and Edge during implementation. |
| Standalone prototype | Runs from a local web server. Opening `index.html` directly from disk works in most browsers; if a browser blocks it, use `python3 -m http.server` in `prototype/`. |
| Fonts | IBM Plex Sans and Newsreader are self-hosted (latin and latin-ext). Production should follow the repository's existing font loading. |

## Open decisions for the product owner

1. Authentication method and provider (email and password, Google, LinkedIn); alert email provider, timing and sender address.
2. Board card typeface: Georgia (current site) or Newsreader. The prototype bar has a toggle.
3. My Jobs › Archived: keep as is, or show the tab only once something has been archived.
4. Region grouping edge cases: Burundi and DR Congo (Central vs East Africa), Angola (Southern vs Central). Current choice follows the African Union.
5. Matching for roles without an experience level, and for international roles with an Africa mandate.
6. Final taxonomy. The prototype shows 23 role types and already includes Corporate Investor Relations (spec section 10). Issue #25 lists Corporate Investor Relations as a proposed 24th subcategory next to a frozen set of 23, so the prototype list must be reconciled with the frozen contract before implementation. The design does not depend on the exact count.
7. Which employer promotion services launch, and whether to show audience figures.
8. Whether saves and alerts extend to Programmes and Open Applications.
9. Privacy Policy and Terms text before accounts launch.
10. A dedicated error colour, if amber isn't acceptable.
11. Editorial: queue groupings against backend states, publication policy, identity bridge.

## Privacy of this branch

This branch lives in a public repository. It contains only design material: the prototype with fictional data, styles, open-licence fonts, the ACD logos and generated map graphics, screenshots of the prototype, and documentation. It contains no credentials, no personal data, no internal links to design tools, and no production configuration.
