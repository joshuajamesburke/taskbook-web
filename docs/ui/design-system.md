# Design system

**Files:** `styles/tokens.css` (tokens), `styles/app.css` (components), `src/ui/motion.js` (springs),
`logo/`, `fonts/`

The look follows the v4 design handoff: warm "paper" in light mode, warm "night paper" in dark, and **lime as the
one signature**. An earlier version was rejected as "vibecoded" (generic, gradient-heavy, sparkle-adorned). This
system exists to hold the line against drifting back to that.

## Principles

1. **Paper, not glass.** Surfaces are flat, warm off-whites (or warm charcoals at night). Depth comes from 1 px
   hairlines, not shadows. Only things that float get a shadow: menus, dialogs, the dragged task.
2. **One signature colour, used sparingly.** Lime is a fill and appears in very few places. Everything else is
   ink on paper.
3. **Calm motion.** Things glide on real springs and never bounce, except something dropped, which may overshoot
   slightly.
4. **No decoration.** No gradients, glows, glassmorphism, emoji, sparkles or coloured left-border cards.

## Colour

Tokens live in `tokens.css` as `--tb-*`. A **bridge block** maps them onto the semantic names the components use
(`--ink-1`, `--line`, `--surface`, `--accent`…). Retune there, never in component rules, and **never hard-code a
colour.**

### Surfaces and text

| Token | Light | Dark | Used for |
|---|---|---|---|
| `--tb-bg` → `--canvas` | `#F4F3EF` | `#191816` | The page ground, sidebar included |
| `--tb-surface` → `--surface` | `#FFFFFF` | `#211F1C` | Cards, details panel, dialogs |
| `--tb-panel` → `--assist-bg` | `#EBEAE3` | `#1E1C19` | The Assist panel |
| `--tb-nav-selected` → `--select` | `#E3E2DA` | `#2A2723` | The selected sidebar row and selected task |
| `--tb-text` → `--ink-1` | `#17171B` | `#ECE7DD` | Titles and primary text |
| `--tb-text-body` → `--ink-2` | `#3A3A40` | `#CFC9BD` | Body text |
| `--tb-text-muted` → `--ink-3` | `#64646C` | `#A29C90` | Metadata |
| `--tb-text-faint` → `--ink-4` | `#6B6B73` | `#8A8478` | Hints, placeholders |
| `--tb-line` → `--line` | `#E3E2DC` | `#2F2C27` | Hairlines |
| `--tb-border` → `--line-strong` | `#D6D5CC` | `#3A3630` | Field borders |

Night paper is warm charcoal, **never blue-black**.

### Accent: lime is a fill only

| Token | Light | Dark | Rule |
|---|---|---|---|
| `--tb-accent` → `--accent-fill` | `#CDEB5A` | `#CDEB5A` | **Fill only**: the logo, Send, the AI badge, a highlighted phrase, Add task (light mode) |
| `--tb-accent-text` → `--accent` | `#3F5A0A` (dark olive) | `#CFDF8C` (soft lime) | Accent as text, icon or border |
| `--tb-accent-tint` | olive at 10% | lime at 12% | Selection, a chosen option |

- **Never lime text on a light background.** It fails contrast.
- In dark mode lime is reserved for AI moments: Add task goes off-white, and counts go neutral.

### Meaning colours

| Colour | Meaning | Nothing else |
|---|---|---|
| `--tb-red` | Overdue, destructive, priority 1 | |
| `--tb-amber` | Deadlines, priority 2 | |
| `--tb-blue` | Priority 3 | |
| `--tb-green` | Due today, done | |

**Priority tints the checkbox border and nothing else.**

### Due dates by nearness

A due date is coloured by how near it is, following Todoist's scheme, which the user asked for. `dateTone()` in
`util.js` decides, the element carries `data-tone`, and the colours are `--date-*`:

| Tone | When | Colour |
|---|---|---|
| `overdue` | before today | red |
| `today` | today | green |
| `tomorrow` | tomorrow | orange |
| `week` | the rest of the coming week (exactly the days `fmtDate` names by weekday) | purple |
| none | further out, or the task is finished | no colour |

Rows, board cards, quick add, the details panel, Incoming and the date picker's icons all use it. **A new place
that shows a task's date should too.**

### Project and label colours

Fourteen named colours (`--c-tomato` … `--c-charcoal`), each with a dark-mode partner of the same hue. A colour is
stored by name, so a theme change recolours everything.

## Type

Fonts are **self-hosted** in `/fonts`: no third-party request, and they work offline.

| Family | Weights | Used for |
|---|---|---|
| Bricolage Grotesque (`--font-display`) | 800, 700 | Page titles, the wordmark |
| Schibsted Grotesk (`--font`) | 400, 500, 600 | Everything else in the UI |
| JetBrains Mono (`--mono`) | 400, 500 | `/commands`, keyboard hints, before → after labels on change cards |

Scale: 44 / 24 / 21 / 19 / 16 / **15 (body, 22 px line)** / 14 / 13 / 12. Page titles drop to 34 px below 900 px.

## Space, shape and size

| | Values |
|---|---|
| Spacing grid | 4 px: `--s-1` 4, `--s-2` 8, `--s-3` 12, `--s-4` 16, `--s-5` 24, `--s-6` 32, `--s-7` 48, `--s-8` 64 |
| Radii | `--r-sm` 6 px (checkbox, chips), `--r` 10 px (buttons, fields, cards), `--r-lg` 14 px (dialogs, panels) |
| Layout | top bar 56 px; sidebar 256 px (180–420, resizable); details panel 416 px; Assist panel 440 px; list column 600 px |
| Checkbox | 20 × 20 px, radius 6 px |
| Task row | 14 px vertical padding, 12 px gap between checkbox and body |

## Elevation

`--elev` is the one shadow: a 1 px contact shadow plus a soft 16/40 px ambient one. It is used only under menus,
dialogs, the mobile drawer, the details sheet on mobile, and a lifted task.

## Interaction states

- **Hover and focus are gentle colour shifts, never layout pops.** Hover is `--hover` (ink at 4.5%), press is
  `--press` (ink at 8%).
- Colour transitions take 160 ms on `cubic-bezier(.2,0,0,1)`.
- `:focus-visible` shows a 2 px `--accent` outline, offset 2 px. A mouse click shows no ring.
- On touch screens (`hover: none`) nothing may hide behind hover: a row's menu button stays visible and its
  grip is hidden.

## Motion

All motion is in `ui/motion.js`, with no library. Springs are converted into CSS `linear()` easings so CSS and
JavaScript move the same way.

| Spring | Damping | Response | Used for |
|---|---|---|---|
| `SPRING.ui` (`--spring`) | 1 (critical) | 0.38 s | Panels, menus, list reflow |
| `SPRING.quick` | 1 | 0.24 s | Items displaced by a drag |
| `SPRING.land` | 0.8 (slight overshoot) | 0.34 s | A dragged task settling into its slot |

- Panels and menus enter with `enter()` and leave with `leave()`. Exits are CSS transitions (`.entering` /
  `.leaving`), never keyframes, so reopening mid-exit reverses from wherever it is.
- `prefers-reduced-motion` cuts every animation and transition to 1 ms.

## The mark

The logo (`logo/`, `logoMark()` in `util.js`) is two ruled lines broken by a cut-out holding a check, drawn on a
24-unit grid. Below 24 px it switches to its own 16-unit small cut (the favicon). It uses two colours only: an ink
tile with lime bars on paper, reversed at night (`--tb-logo-tile`, `--tb-logo-ink`). The cut-out always takes the
tile colour. **Don't redraw, recolour, centre the cut-out or add effects.** `logo/app-icon.png` is full-bleed
because iOS applies its own corner mask and ignores SVG touch icons.

## Building components

- Style with classes in `styles/app.css`. Inline `style:` objects are only for data-driven values (chart
  heights, colour swatches, grid spans).
- Reuse the primitives in `ui/shell.js` (`modal`, `menu`, `toast`, `confirmDialog`, `promptDialog`, `segmented`,
  `ring`, `bar`, `emptyState`) and the pickers in `ui/pickers.js`, rather than building new ones.
