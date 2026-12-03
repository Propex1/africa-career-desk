# Design system: Africa Career Desk 2.0

| File | Contents |
|---|---|
| `design-system-tokens.json` | The full Africa Career Desk 2.0 design system as used by the prototype: colour, type, spacing, radius, shadow, size and breakpoint tokens with usage notes, plus the map from tokens and components to `acd-v2` source files (`meta.components`). Synced from `acd-v2@688e81e` on 29 Nov 2026. |
| `tokens.css` | The CSS custom properties the approved prototype actually uses, plus the few values added during design review (brand green gradient, onboarding background, shadows). Reference only. |
| `icons/` | The 36 interface icons used in the design, as standalone SVGs (24×24, 1.7px stroke, round caps and joins, `currentColor`). |
| `icons.html` | A contact sheet of the icons; open in a browser. |

Logos and illustrations are in `prototype/assets/`:

| File | Use |
|---|---|
| `logo-arch-light.svg` | Arch logo (Direction 01) on light backgrounds: navy wordmark, green arch. |
| `logo-arch-dark.svg` | Arch logo on dark backgrounds: off-white wordmark, light green arch (`#8dc29f`). |
| `africa-map-dots-navy.svg` | Dotted Africa map for light backgrounds (For Employers hero). viewBox `0 0 536 569`. |
| `africa-map-dots-light.svg` | Dotted Africa map for dark backgrounds (auth panel, employer "Why" band). |

The maps were generated from Natural Earth 50m data with an azimuthal equal-area projection by `tools/africa-map-generator.mjs`; city coordinates for the animated routes are in spec section 5.6.

## Typography

| Role | Family | Weights | Notes |
|---|---|---|---|
| Headings | Newsreader | 400, 500 (600 rarely) | Page titles 40–44px desktop, 30–34px mobile; letter-spacing −0.3 to −0.8px |
| Body and UI | IBM Plex Sans | 400, 500, 600 | 15px base, line-height 1.5; labels 14px/600; hints 13–13.5px |
| Board card titles | Georgia | as on the current site | Newsreader is an open option |

Both web fonts are under the SIL Open Font License; self-hosted copies with licences are in `prototype/fonts/`.

## Colour

See spec section 2 (`docs/01-design-spec.md`) for the full table and usage rules. In one line: off-white surfaces, navy text and headings, dark green only for primary actions, selections and accents, amber for validation.
