---
name: Speed-Breaker
description: "Afiche chicha: the working day printed in fluorescent ink at poster scale, on ink black."
colors:
  ground: "#0b0b0f"
  rail: "#000000"
  raised: "#15151b"
  well: "#24242c"
  hover-wash: "#1c1c24"
  paper: "#f4f1ea"
  paper-2: "#d8d4cc"
  paper-3: "#b9b5ae"
  paper-4: "#8e8a84"
  rule: "#2a2a33"
  rule-soft: "#1e1e25"
  field: "#6e6a73"
  ink-amarillo: "#ffe600"
  ink-fucsia: "#ff2e93"
  ink-verde: "#00e676"
  ink-naranja: "#ff7a00"
  ink-cian: "#00c2ff"
typography:
  display:
    fontFamily: "Anton, Archivo Variable, ui-sans-serif, sans-serif"
    fontSize: "200px"
    fontWeight: 400
    lineHeight: 0.8
    letterSpacing: "0.005em"
    fontFeature: "\"tnum\""
  headline:
    fontFamily: "Anton, Archivo Variable, ui-sans-serif, sans-serif"
    fontSize: "132px"
    fontWeight: 400
    lineHeight: 0.9
    letterSpacing: "-0.01em"
  title:
    fontFamily: "Anton, Archivo Variable, ui-sans-serif, sans-serif"
    fontSize: "30px"
    fontWeight: 400
    lineHeight: 1
    letterSpacing: "0.005em"
  clock:
    fontFamily: "Anton, Archivo Variable, ui-sans-serif, sans-serif"
    fontSize: "28px"
    fontWeight: 400
    lineHeight: 0.86
    letterSpacing: "0.02em"
    fontFeature: "\"tnum\""
  body:
    fontFamily: "Archivo Variable, Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.45
  body-long:
    fontFamily: "Archivo Variable, Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.7
  label:
    fontFamily: "Archivo Variable, Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0.12em"
  button:
    fontFamily: "Archivo Variable, Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "0.08em"
  tag:
    fontFamily: "Archivo Variable, Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 800
    lineHeight: 1.25
rounded:
  none: "0px"
  sm: "2px"
spacing:
  hairline: "2px"
  xs: "4px"
  sm: "8px"
  md: "12px"
  gutter-mobile: "16px"
  panel: "18px"
  stack: "22px"
  gutter: "28px"
components:
  button-primary:
    backgroundColor: "{colors.ink-amarillo}"
    textColor: "{colors.ground}"
    typography: "{typography.button}"
    rounded: "{rounded.sm}"
    padding: "8px 16px"
    height: "36px"
  button-primary-hover:
    backgroundColor: "{colors.paper}"
  button-destructive:
    backgroundColor: "{colors.ink-fucsia}"
    textColor: "{colors.ground}"
    typography: "{typography.button}"
    rounded: "{rounded.sm}"
    padding: "8px 16px"
    height: "36px"
  button-destructive-hover:
    backgroundColor: "{colors.paper}"
  button-outline:
    backgroundColor: "transparent"
    textColor: "{colors.paper}"
    typography: "{typography.button}"
    rounded: "{rounded.sm}"
    padding: "8px 16px"
    height: "36px"
  button-outline-hover:
    backgroundColor: "{colors.hover-wash}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.paper-2}"
    typography: "{typography.button}"
    rounded: "{rounded.sm}"
    height: "36px"
  button-ghost-hover:
    backgroundColor: "{colors.hover-wash}"
    textColor: "{colors.paper}"
  button-ink:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.ink-amarillo}"
    typography: "{typography.button}"
    rounded: "{rounded.sm}"
    padding: "0 12px"
    height: "32px"
  button-ink-hover:
    backgroundColor: "{colors.rail}"
    textColor: "{colors.paper}"
  input:
    backgroundColor: "transparent"
    textColor: "{colors.paper}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "4px 12px"
    height: "36px"
  nav-item:
    backgroundColor: "transparent"
    textColor: "{colors.paper-3}"
    rounded: "{rounded.none}"
    padding: "9px 12px"
  nav-item-active:
    backgroundColor: "{colors.ink-amarillo}"
    textColor: "{colors.ground}"
  tab:
    backgroundColor: "transparent"
    textColor: "{colors.paper-3}"
    rounded: "{rounded.none}"
    padding: "0 12px"
    height: "40px"
  tab-active:
    backgroundColor: "{colors.ink-amarillo}"
    textColor: "{colors.ground}"
  project-tag:
    backgroundColor: "{colors.ink-fucsia}"
    textColor: "{colors.ground}"
    typography: "{typography.tag}"
    rounded: "{rounded.none}"
    padding: "2px 7px"
  project-swatch:
    backgroundColor: "{colors.ink-fucsia}"
    rounded: "{rounded.none}"
    size: "14px"
  state-mark:
    rounded: "{rounded.none}"
    size: "14px"
  panel:
    backgroundColor: "{colors.ground}"
    rounded: "{rounded.none}"
    padding: "{spacing.panel}"
  dialog:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.paper}"
    rounded: "{rounded.sm}"
    padding: "24px"
  popover:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.paper}"
    rounded: "{rounded.sm}"
    padding: "16px"
  sheet:
    backgroundColor: "{colors.rail}"
    textColor: "{colors.paper}"
    rounded: "{rounded.none}"
  tooltip:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ground}"
    rounded: "{rounded.sm}"
    padding: "6px 12px"
  timer-strip:
    textColor: "{colors.ground}"
    rounded: "{rounded.none}"
    padding: "8px 10px 8px 16px"
    height: "48px"
  top-bar:
    backgroundColor: "{colors.ground}"
    height: "64px"
  app-rail:
    backgroundColor: "{colors.rail}"
    width: "232px"
    padding: "20px 16px"
---

# Design System: Speed-Breaker

## Overview

**Creative North Star: "The Afiche Chicha Day"**

The working day printed as an Andean chicha poster: screen-printed fluorescent ink at poster scale on ink black. What the freelancer is doing right now (the running timer, today's hours, the active project) is printed in ink at the size of a street poster; everything else waits, legible and quiet, in bone paper on black. The system is maximalist where it counts and disciplined everywhere else: one poster voice (Anton, uppercase), one interface voice (Archivo), five inks with assigned jobs, one-pixel rules, square corners, no blur.

Density is operational, not decorative. The app is a daily tool, so tables, forms, menus and dialogs are standard shadcn/ui controls recolored to the world; the world supplies the type, the palette, the poster-scale figures and one signature interaction (the timer "prints" its strip). Every project wears one fixed ink in every view, so a project reads as a character: fucsia, cian, verde, naranja or amarillo, nothing in between.

Confirmed rejections from the direction contract: the grey card dashboard with a single blue accent (Notion/Linear), and its opposite, cream paper with a serif.

**Key Characteristics:**
- Ink black ground (`ground`, rail in pure `rail` black) with bone-paper text in four grades.
- Five fluorescent inks, each with a job; a project's ink is fixed for life.
- Anton in uppercase at poster scale for headlines, figures, the clock and the brand; Archivo for all interface text.
- Hard-cut split-fountain ink bands only on the brand, headline figures and the timer.
- Flat: 1 px rules, no diffuse shadows, corners of 0 or 2 px.
- Motion is a horizontal ink sweep with an exponential ease-out; nothing bounces.
- State is a mark in a fixed cell, never color alone.

## Colors

A night-press palette: near-black surfaces in four steps, warm bone paper for text, and five fluorescent inks that only ever appear flat or in hard-cut bands.

### Primary
- **Press Yellow** (`ink-amarillo`): "you are here" and "do this". The primary button, the active rail item and active tab (as solid blocks with `ground` text), the focus ring, text selection, the caret, the running time in task tables, the outline of the idle "Iniciar temporizador" button, the "Detener" label on the timer. It is also the last band of the timer strip and one of the five project inks.

### Secondary
- **Chicha Fuchsia** (`ink-fucsia`): the alarm ink. Destructive buttons and errors (`destructive`), expenses and negative amounts, the 2 px strike through a reversed transaction or cancelled item, the diagonal bar of the struck state mark, the once-a-minute pulse that passes over the clock, the first band of the timer strip and of the brand. Also a project ink.

### Tertiary
- **Signal Green** (`ink-verde`): done and positive. The filled "done" mark, a switch's on state, income figures, the workspace role label. Also a project ink and the second figure band.
- **Kiln Orange** (`ink-naranja`): the middle band of the timer strip and the brand, the last band of headline figures (and the ink under their descenders), over-capacity text. Also a project ink.
- **Cold Cyan** (`ink-cian`): the first band of headline figures; otherwise a project ink only.

### Neutral
- **Ink Black** (`ground`): the page, cards, panels, the top bar, the mobile timer dock, and the text color on every ink (5.67:1 on fucsia, the lowest pairing).
- **Rail Black** (`rail`): the 232 px navigation rail, the mobile rail sheet, side sheets, the auth poster panel, the hover of the ink button.
- **Raised Black** (`raised`): dialogs, popovers, menus, selects and the command palette.
- **Well Black** (`well`): empty tracks and holes: capacity-bar slots, empty week columns, secondary buttons, skeleton loading bands.
- **Hover Wash** (`hover-wash`): the hover fill of outline and ghost buttons and the highlighted row of menus and the command list.
- **Bone Paper** (`paper`): primary text, headlines, the hover fill of solid buttons, the tooltip fill, the focus ring on yellow blocks. 17.4:1 on `ground`.
- **Paper 2** (`paper-2`): secondary text: ghost buttons, project names in lists, long-form secondary copy (13.3:1).
- **Paper 3** (`paper-3`): muted text: inactive nav and tabs, captions, account name (9.6:1).
- **Paper 4** (`paper-4`): faintest text: label-caps, time-zone lines, italic placeholders, reversed amounts under their strike, the "no project" fill in charts (5.7:1, still AA for body text).
- **Rule** (`rule`): every 1 px division: rail edge, top-bar base, table header rule, panel outline, tab-row base, rail footer.
- **Soft Rule** (`rule-soft`): row separators inside tables and lists.
- **Field** (`field`): control borders (inputs, selects, outline buttons, switch track, the ⌘K search box, dialog outline) and the scrollbar thumb. 3.7:1, which meets WCAG 1.4.11 for UI boundaries.

### Named Rules
**The Five Inks Rule.** Every chromatic value on screen is one of the five inks, used flat. No tints, no alpha washes of an ink, no sixth hue. A project's ink is the ink nearest its stored `color`, or `INKS[fnv1a(id) % 5]` in the fixed order fucsia, cian, verde, naranja, amarillo; it is the same on every screen and every session. Time with no project is `paper-4`, which is not an ink.

**The Ink-on-Black Rule.** An ink is either text on `ground` or a solid block carrying `ground` text. Nothing else sits on an ink: no paper text, no ink on ink.

**The Yellow Means Here Rule.** A solid yellow block is the user's current place or primary action (active nav item, active tab, primary button). Never use it as decoration or for a passive highlight.

**The Meaning Has a Shape Rule.** Verde and fucsia double as project inks, so their semantic uses always carry a shape too: done is a filled mark in the status cell, reversed is a 2 px fucsia strike through `paper-4` text, an expense sits under a "Gastos" term or a sign. Never signal state by ink alone.

## Typography

**Display Font:** Anton (fallback Archivo Variable, ui-sans-serif), single weight 400, Latin and Latin Extended subsets.
**Body Font:** Archivo Variable (fallback Archivo, ui-sans-serif, system-ui), variable weight; the italic axis is loaded only for placeholders.

**Character:** A condensed poster grotesque shouted in capitals against a sturdy, slightly wide workhorse grotesque. Anton prints; Archivo explains.

### Hierarchy
- **Display** (Anton 400, 120 px base / 160 px at 640 px / 200 px at 1280 px, line-height 0.8, uppercase, tabular): headline figures, the day's hours on Hoy above all, printed with figure bands. Secondary figures step down: 80–120 px on Tiempo and account balances, 56–80 px on Proyectos, 28–40 px for cash-flow figures (flat ink: verde income, fucsia expenses). The onboarding figure uses 96 px; the 404 numerals 140–220 px.
- **Headline** (Anton 400, `min(72px, 16.5vw)` base / 104 px at 640 px / 132 px at 1280 px, line-height 0.9, letter-spacing −0.01em, uppercase, 0.12em top padding): one section title per screen (Proyectos, Tiempo, Páginas, Finanzas, Ajustes…). HOY uses the same scale at 76 px base with line-height 0.82 because it is a fixed word with no accent and no wrap.
- **Title** (Anton 400, 30 px, line-height 1, uppercase; 40 px for larger panels): panel titles such as LA SEMANA or "<Proyecto> rinde". When the title is user text that may wrap, line-height 1.12 and two-line clamp.
- **Clock** (Anton 400, 28 px in the strip / 24 px docked on mobile / 22 px idle placeholder, letter-spacing 0.02em, tabular): the running timer only.
- **Brand** (Anton 400, 34 px in the rail, 56 / 96 / 136 px on the auth poster, line-height 0.9, brand bands): "SPEED / BREAKER" on two lines.
- **Body** (Archivo 400, 14 px, line-height 1.45; 600 for emphasis): all interface text. Lists and secondary rows step to 13 px.
- **Body Long** (Archivo 400, 17 px, line-height 1.7): page-editor blocks; descriptions and search snippets use 15 px at 1.6. Measure stays at about 60ch.
- **Label** (Archivo 600, 11 px, letter-spacing 0.12em, uppercase, `paper-4`): table headers, small section labels in the rail, metric terms (`dt`) above figures, captions under bars.
- **Button** (Archivo 800, 12 px, letter-spacing 0.08em, uppercase): every button except the link variant.
- **Tag** (Archivo 800, 11 px): project tags on their ink.

### Named Rules
**The Poster Voice Rule.** Anton is only uppercase and only for what is printed at poster scale: section headlines, panel titles, figures, the clock and the brand. Never for sentences, form labels, buttons or table text.

**The Banded Figure Rule.** Hard-cut ink bands on type are reserved for the brand (fucsia / naranja / amarillo in thirds), headline figures (cian / verde / amarillo / naranja in quarters, with naranja continuing under descenders) and the timer strip. Every other ink on type is flat.

**The Accent Clearance Rule.** Anton raises Spanish capital accents (Á, É, Í) almost a full line. Every display headline gets 0.12em of top padding; a headline that can wrap keeps line-height at 0.9 or more; user-authored display text (page and project names) uses 1.08–1.12.

**The Tabular Rule.** Every table, figure, clock and count uses tabular numerals so columns and running times do not jitter.

## Layout

The shell is a two-column grid at 1024 px and up: a sticky, full-height 232 px black rail on the left (brand, workspace switcher with role, the six sections Hoy / Proyectos / Tiempo / Páginas / Finanzas / Ajustes, active projects with their ink, account footer) and the work column. The work column opens with a sticky 64 px top bar: the ⌘K search field on the left (up to 460 px wide, 40 px tall) and the timer strip on the right (up to `min(560px, 52vw)`), the app's primary action on every screen.

Content pads 16 px on phones and 28 px from 640 px. Hoy splits at 1280 px into a 1.25fr / 1fr grid with a 28 px gap: headline, capacity bar and today's task table on the left; the week chart and the project yield panel stacked 22 px apart on the right. Panels pad 18 px. Rail internals stack at 22 px. Rows in task tables are 11 px top and bottom with 6 px cell gutters; the capacity bar is 18 px tall with 2 px gaps between hour slots.

Below 1024 px the rail becomes a 280 px left sheet opened from a menu button in the top bar. Below 640 px the timer strip leaves the top bar and docks as a fixed full-width 48 px bar at the bottom of the viewport (the main column reserves 64 px for it), so the primary action stays under the thumb. Tab rows that overflow scroll horizontally inside themselves with a 32 px fade to `ground` at the right edge. Headlines scale with the viewport (`min(72px, 16.5vw)`) so the longest section names never overflow 390 px.

Auth screens split 1.1fr / 0.9fr at 1024 px: a black poster panel with the banded brand and three ink-swatched promises on the left, the form (max 420 px) on the right; on phones the poster sits above the form. Dialogs cap at 32rem, side sheets at 28rem (520 px for a transaction), prose at 60ch and the page editor at about 44–46rem.

Breakpoints are Tailwind's: 640, 768, 1024 and 1280 px.

## Elevation & Depth

Flat. There are no ambient or diffuse shadows anywhere. Depth is a step in surface darkness and a 1 px rule: `rail` (deepest) for navigation and sheets, `ground` for the page, `raised` for floating layers (dialog, popover, menu, select, command palette) outlined in `rule` or `field`, `well` for holes and empty tracks. Modal layers sit over a 75% black scrim. The one box-shadow in the system is functional: a 2 px inset of `ground` inside the paper focus outline on yellow blocks.

### Shadow Vocabulary
- **Focus on yellow** (`box-shadow: inset 0 0 0 2px var(--ground)` with `outline: 2px solid var(--paper); outline-offset: 2px`): keyboard focus on a primary button, the active nav item or the active tab, where the usual yellow ring would vanish.

### Named Rules
**The No-Blur Rule.** Nothing casts a soft shadow and nothing is blurred. A layer is separated by a darker or lighter surface and a 1 px rule, never by a glow.

**The One-Pixel Rule.** Every division is a single pixel: `rule` between regions, `rule-soft` between rows, `field` around controls. Weight comes from ink and type, never from heavier lines.

## Shapes

Square. Blocks, panels, nav items, tabs, project swatches, tags, state marks, capacity slots, chart bars and skeletons have 0 radius. Interactive controls (buttons, inputs, selects, switches, dialogs, popovers, menus, tooltips) take a 2 px corner, just enough to read as a pressed control rather than a printed block. The theme caps radii at 4 px and nothing in the build uses more than 2 px. There are no pills and no circles; the switch thumb is a 14 px square.

Gradients exist only as hard cuts: brand and figure bands are linear gradients with coincident stops, and loading bands are hard-edged stripes. Icons are Lucide line icons at 16 px (12 px in extra-small buttons), always `aria-hidden` beside a text label; the native date-picker glyph is replaced by a square-capped calendar mask in `paper-3` that turns yellow on hover.

## Components

### Buttons
Printed and blunt: uppercase Archivo extra-bold on solid ink, no gradients, no lift.
- **Shape:** slightly squared corners (2 px); heights 24 / 32 / 36 / 40 px (xs / sm / default / lg); square icon buttons at the same heights.
- **Primary:** `ink-amarillo` with `ground` text, 8 px × 16 px. Hover fills with `paper`.
- **Destructive:** `ink-fucsia` with `ground` text. Hover fills with `paper`.
- **Outline:** transparent with a 1 px `field` border and `paper` text; hover brightens the border to `paper` and fills with `hover-wash`. The idle timer button is an outline button 48 px tall with a yellow border, a yellow play glyph and a dimmed `00:00:00` in Anton.
- **Secondary:** `well` fill, `paper` text, hover `#30303a`.
- **Ghost:** `paper-2` text, hover `hover-wash` fill and `paper` text.
- **Ink:** `ground` fill with yellow text, used on top of an ink (the "Detener" button in the running strip); hover goes to `rail` with `paper` text.
- **Link:** sentence-case 14 px semibold yellow text, underline on hover.
- **Hover / Focus:** color changes over 150 ms. Focus is a 2 px yellow outline offset 2 px; on yellow fills, a paper outline with a `ground` inset. Disabled is 50% opacity.

### Chips (project tags)
- **Style:** the project's name in 11 px extra-bold `ground` text on a solid block of its ink, 2 px × 7 px padding, square, truncated. Used in task tables and lists.
- **Variants:** the 14 px **swatch** (rail, legends, palette, project pickers) and **ink text** (the name in its ink on black). All three go through `ProjectInk`, which guarantees the fixed ink.

### Cards / Containers
- **Corner Style:** square (0).
- **Background:** `ground`, the same as the page; the panel is drawn by a 1 px `rule` outline only.
- **Shadow Strategy:** none (see Elevation & Depth).
- **Internal Padding:** 18 px, with an Anton title at 30 px leading the panel.

### Inputs / Fields
- **Style:** transparent fill, 1 px `field` border, 2 px corner, 36 px tall, 12 px horizontal padding, 14 px text (16 px below 768 px, which stops iOS focus zoom). Placeholders are italic `paper-4` so an example never reads as a value. The caret is yellow.
- **Focus:** a 2 px yellow outline offset 2 px; the border does not change.
- **Error / Disabled:** `aria-invalid` turns the border fucsia and the field's message appears below; disabled is 50% opacity with a not-allowed cursor.
- **Switch:** a 36 × 20 px square track with a `field` border and a `paper-3` square thumb; on, the track fills verde and the thumb turns `ground` and slides 16 px.

### Navigation
- **Rail:** 14 px semibold items, 9 px × 12 px, `paper-3` at rest, hover `#121217` fill with `paper` text; the active section is a solid yellow block with `ground` text and `aria-current="page"`. The Proyectos item carries an 11 px tabular count. Below the sections, "Proyectos activos" (label style) lists projects as swatch + 13 px `paper-2` name. The footer is separated by a `rule` and holds the account name (two-line clamp) and a ghost icon button to sign out.
- **Tabs:** a row on a 1 px `rule` base; 40 px triggers in 14 px semibold `paper-3`, hover `paper`; the active tab is a solid yellow block like the rail. Overflowing rows scroll with the edge fade.
- **Mobile:** a 36 px ghost menu button in the top bar opens the same rail content as a 280 px left sheet on `rail` black, sliding horizontally.

### Timer Strip (signature)
The app's primary action, present in the top bar of every screen. Idle, it is the yellow-outlined "Iniciar temporizador" button that opens a project picker (swatch + name). Running, it is a 48 px strip of three solid ink blocks, fucsia 30%, naranja 32% and amarillo for the rest, with "Proyecto · tarea" in 14 px extra-bold `ground` text (a link to the project), the clock in Anton 28 px tabular, and the ink "Detener" button.

When a timer starts in the session, the strip **prints**: each band uncovers left to right with a `clip-path` sweep of 260 ms on the ink ease, staggered 80 ms, so the third band lands at about 420 ms. Each time the minute turns, a fucsia copy of the clock sweeps across it once (700 ms). With `prefers-reduced-motion` the strip appears without a sweep and the clock never pulses. A page load with a timer already running does not print.

### State Marks (signature)
State lives in a fixed 14 px cell at the start of a row, with a 2 px border: **pending** is hollow `paper`; **in progress** is a yellow border with its left half filled yellow; **done** is filled verde; **cancelled / struck** is a `paper-4` outline crossed by a 2 px fucsia diagonal. As a toggle, the mark sits in a 32 px hit cell over a visually hidden native checkbox; hover turns the border verde, keyboard focus draws the yellow outline around the cell. Reversed transactions and revoked keys use the text form: `paper-4` with a 2 px fucsia line-through and a screen-reader "(revertida)".

### Banded Figure (signature)
Headline numbers (today's hours on Hoy, the range's hours on Tiempo, the active-project count on Proyectos, an account balance, net worth) are Anton with `ink-bands`: four hard-cut horizontal bands, cian / verde / amarillo / naranja, clipped to the glyphs. The box extends 0.2em below the baseline (with a matching negative margin) so commas and descenders stay inked in naranja. A negative balance drops the bands and prints flat fucsia; an archived account prints flat `paper-4`.

### Capacity and Week Bars
The day's capacity is a row of 18 px `well` slots (one per hour, 2 px apart) filled left to right with the ink of the project that used each slice; a label-style caption below gives "X h Y min de N h de capacidad" with the overflow in naranja. The week chart stacks each day's project inks in a column, with empty days as a 6 px `well` stub and the capacity drawn as a dashed `field` line labeled in 11 px `paper-4`; a legend lists swatch, name and tabular total.

### Loading and Feedback
Loading never spins. Skeletons are `well` blocks crossed by a hard-edged lighter band (`#2e2e38`) that sweeps horizontally every 1.4 s linear; in-progress toasts show a 16 × 4 px bar with a yellow band sweeping every 1 s. Both stop under reduced motion. Tooltips are inverted: `paper` fill, `ground` 12 px text.

### Overlays
Dialogs and alert dialogs are `raised` with a `field` outline, 2 px corner and 24 px padding over the 75% black scrim; side sheets are `rail` black with a `rule` edge and slide in horizontally (200 ms in, 150 ms out). Popovers, menus and selects are `raised` with a `rule` outline. These shadcn overlays currently enter and leave with the library's short opacity fade, the only motion in the build that is not a horizontal sweep; do not extend it to new elements.

## Do's and Don'ts

### Do:
- **Do** route every project color through `inkFor` / `ProjectInk` so a project keeps one of the five inks (`#ff2e93`, `#00c2ff`, `#00e676`, `#ff7a00`, `#ffe600`) in every view.
- **Do** put `ground` (#0b0b0f) text on any ink block, and ink only as text on `ground` or as a solid block.
- **Do** set section headlines with the headline scale (132 / 104 / `min(72px, 16.5vw)`, line-height 0.9, 0.12em top padding) and keep one per screen.
- **Do** reserve banded ink for the brand, headline figures and the timer strip; use flat ink everywhere else.
- **Do** separate regions with 1 px rules (`rule`, `rule-soft`) and outline controls with `field`.
- **Do** keep corners at 0 for blocks and 2 px for controls.
- **Do** show state as a mark in a fixed cell, and reversals as `paper-4` text with a 2 px fucsia strike.
- **Do** move ink only horizontally, on `cubic-bezier(0.16, 1, 0.3, 1)`, and remove every sweep under `prefers-reduced-motion`.
- **Do** use the paper outline with a `ground` inset for keyboard focus on any yellow block.
- **Do** use tabular numerals for every table, figure and clock.

### Don't:
- **Don't** build the grey card dashboard with a single blue accent, or its opposite, cream paper with a serif.
- **Don't** add a sixth hue, tints or translucent washes of the inks.
- **Don't** set sentences, labels, buttons or table text in Anton, or Anton in lowercase.
- **Don't** put eyebrows or kickers above headlines; label-caps is for table headers, rail section labels and metric terms only.
- **Don't** cast diffuse shadows, blur backgrounds or glow anything.
- **Don't** use soft gradients; every gradient stop in this system is a hard cut.
- **Don't** use pills, circles or radii above 2 px.
- **Don't** animate with bounce, scale, zoom or vertical rise, and don't use spinners for loading.
- **Don't** signal done, expense or reversal by color alone; verde and fucsia are also project inks.
