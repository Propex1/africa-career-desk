# Africa Career Desk 2.0: Design handoff

This branch (`design-handoff`) holds the **final approved design** of Africa Career Desk 2.0 for implementation. It contains design material only: no application code, and it is not meant to be merged into `main` or `acd-v2`. Coordination happens in Issue #25.

| | |
|---|---|
| Design version | `acd2-design-2026-12-03` (design tool version `1796257495-62f7`; details in `HANDOFF-MANIFEST.json`) |
| Based on | `acd-v2` at `688e81e`, the Africa Career Desk 2.0 design system (Direction 01, Arch logo), africacareerdesk.com |
| Approved by | Product owner, through the design reviews of 30 November to 3 December 2026 |
| Implementation | Agent C (frontend) on `acd-v2`, coordinated in Issue #25 |
| Status | Design final for this phase. Open product decisions are listed in `docs/05-limitations-and-open-decisions.md`. |

## Start here

1. **Read** `docs/01-design-spec.md`. It is the single source of truth: tokens, every page with its exact copy, behaviour, reference data and the decision log.
2. **Click through** the interactive prototype:
   ```bash
   cd prototype
   python3 -m http.server 8000
   # open http://localhost:8000/?start=guest
   ```
   Other starting points: `?start=candidate`, `myjobs`, `new-candidate`, `incomplete`, `employers`, `editorial`. The yellow bar at the top switches views and simulates board states; it is review tooling, not product. Narrow the browser window (or use device mode) to see the mobile layouts.
3. **Look up** any screen in `docs/04-layout-index.md` (48 desktop and 39 mobile screenshots).
4. **Build** following `docs/03-components-and-states.md` (component states and implementation requirements) and `docs/02-navigation-and-journeys.md` (routes, navigation and journeys).

## Structure

```
README.md                       This file
HANDOFF-MANIFEST.json           Design version, file hashes, source references
docs/
  01-design-spec.md             Complete design specification (start here)
  02-navigation-and-journeys.md Site map, routes, header rules, journeys A–M
  03-components-and-states.md   Components, states, accessibility and implementation requirements
  04-layout-index.md            Index of every desktop and mobile screenshot
  05-limitations-and-open-decisions.md
  archive/                      Earlier handoff notes (superseded where they differ)
layouts/
  desktop/  mobile/             Screenshots of every screen and key state
prototype/
  index.html                    Standalone interactive prototype (generated)
  source/                       Design source files (Main.dc.html holds all markup, copy and logic)
  styles/acd-prototype.css      Exact values: colours, sizes, spacing, animation
  assets/                       Logos (light/dark) and dotted Africa maps
  fonts/                        IBM Plex Sans and Newsreader (SIL OFL), self-hosted
  runtime/                      Small helper that runs the source outside the design tool
design-system/
  design-system-tokens.json     Full design system tokens with usage notes and component map
  tokens.css                    The tokens the approved design uses, as CSS variables
  icons/  icons.html            36 interface icons (SVG) and a contact sheet
tools/
  build-prototype.mjs           Rebuilds prototype/index.html from prototype/source/Main.dc.html
  capture-layouts.py            Regenerates the screenshots (Python Playwright)
  africa-map-generator.mjs      Generates the dotted Africa maps
vercel.json                     Turns off deployments for this branch
```

## Rules for this branch

- Design material only. Do not merge it into `main` or `acd-v2`, and do not copy the prototype's code into production: rebuild with the repository's own components and Tailwind tokens.
- This branch must not deploy. `vercel.json` disables deployments for it, and it contains no workflows.
- Everything in the prototype is simulated and fictional (people, employers, jobs, `.example` links). Nothing is sent or stored.
- To change the design, change it in the design tool first, then update `prototype/source/`, rebuild with `node tools/build-prototype.mjs prototype/source/Main.dc.html prototype`, recapture the layouts, and bump the version in this README and the manifest.

## Licences

- Arch logo and Africa Career Desk brand: © Africa Career Desk. Not for reuse outside ACD.
- IBM Plex Sans and Newsreader: SIL Open Font License 1.1 (`prototype/fonts/`).
- morphdom: MIT (`prototype/runtime/morphdom-LICENSE.txt`).
- Map shapes derived from Natural Earth (public domain).
