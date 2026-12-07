# Design tokens for the desktop app and cockpit

Owner request, 5 December 2026: study what makes Grok, Claude, Cursor, Linear, Vercel and Raycast
look premium, and apply the principles to V19 without copying their branding. The study and the
measurements are in the project doc "V19 design principles: what premium apps do, measured".
The short finding: they use very few values and use them everywhere.

## The values

| Token | Values | Where |
|---|---|---|
| Spacing | 4, 8, 12, 16, 24, 32, 48 px | 6 px only inside a control. Page gutter 32, card padding 16, row padding 12. |
| Text size | 12 (meta), 13 (body, controls), 15 (section title), 18 (desktop page title), 24 (cockpit page title) | 11 px only for uppercase eyebrows, keyboard hints and count badges. Nothing smaller. One hero figure per page may be 48 px (the balance on Usage & billing, `.ub-figure`); meter values use 24. |
| Weight | 400 body, 500 labels and buttons, 600 titles | |
| Corner radius | 6 px controls and chips, 12 px cards, menus and windows, full for pills and avatars | 4 px and below only for tiny marks (bars, keyboard hints). |
| Control height | 32 default, 28 compact (`.btn-sm`), 40 hero | |
| Motion | .12s hover and press, .18s menus and panels, .24s windows and layout | Easing `cubic-bezier(.2, 0, 0, 1)`. Entrance animations may run longer. |
| Outline | One border per region | A bordered group inside a bordered card is a quiet fill, not a second outline. |
| Primary action | One white button per view, placed last in the header | Utilities (Refresh, Export, links to another page) use the quiet button `btn-secondary btn-quiet`; everything else is secondary. Destructive is red text. |
| Warnings | Ink text with a small amber dot | Never amber text or a tinted banner. |

## Where they live

- Desktop: `desktop/src/styles/craft.css` (`--craft-*`, and the Tailwind radius variables
  `--radius-sm` to `--radius-3xl` mapped to 6 and 12 px).
- Guard: `lib/cockpit/__tests__/designTokens.test.ts` fails when desktop or cockpit code adds a text size
  under 12 px, a radius other than 6 or 12 px, or a transition time other than .12s, .18s or .24s.
- The Agent tab files are owned by the agent thread and are outside the guard until they adopt the tokens.
- Cockpit: `components/cockpit/cockpit.css` sets the same radius variables on `.cockpit-shell`; the guard covers `components/cockpit`, `components/auth` and `app/control` too.
- Loading: one pattern. A `<p role="status">` sentence with class `craft-loading` (desktop) or `cockpit-loading` (cockpit); CSS draws three soft bars under it. No bare "Loading…" lines.
- Empty: a short "No … yet" sentence uses `craft-empty-line` (desktop) or `cockpit-empty-line` (cockpit): 13px quiet ink with a small hollow mark. Big page-level empty states keep `craft-state` / `cockpit-empty`.
- Cockpit: `cockpit-btn cockpit-btn-quiet` for Refresh/Reload utilities. A page with several cards that each download a file keeps one white button; the rest are outlined.
- Spacing guard rail: layout gaps and paddings use 4/8/12/16/24/32 (no `-5`, `-7`, `-10`, `-3.5` steps); 2px and 6px steps stay only inside chips and controls. Light theme: every page uses `--craft-canvas`; never fall back to a dark literal for text colour.

## Page-sized empty states

When a whole page or panel has nothing to show, the empty state is one line figure, one title, one sentence and at most one action (`.cockpit-empty` with `<EmptyFigure kind>` from `components/cockpit/EmptyFigure.tsx`). Figures come from Hairline (`@lucasmarkes/hairline`, MIT) and each kind has one meaning: `repositories`, `runs`, `connection`. Lists inside a page keep the one-line pattern (`cockpit-empty-line`), never a figure.

The desktop app follows the same rule with `<CraftEmpty figure title action>` (`desktop/src/components/CraftEmpty.tsx`, `.craft-empty` in craft.css). Its figures are inline line drawings (`repositories`, `tickets`, `changes`), so the app bundle gains no dependency. When a page has no rows at all, hide its empty table header; the action inside the empty state is a secondary button when the page header already has the primary.

## Long cockpit pages

A cockpit page that would scroll past two screens is split with `SectionTabs` (`keepMounted`, so links to a heading and form results open the right tab). A tab that holds something waiting shows a count. Summary cards that sit above the tabs are links to the list behind the number (`a.cockpit-card.cockpit-card-link`), and a status word in a list carries a `cockpit-state-dot` (green fine, amber look, red act, grey neutral). Applied to Services, Insights and Changes.

## Hover tips

One tooltip for the cockpit and the desktop app: `lib/ui/hoverTips.ts`, styled by `.v19-tip` in `cockpit.css` and `craft.css` (dark in both themes, 12px, at most 320px wide, above the target unless there is no room). It is started once per app (`CockpitShell`, desktop `main.tsx`) and needs nothing at the call site:

- anything with a `title` gets the styled tip instead of the browser's own;
- `data-tip="…"` adds a tip to a decorative mark (a dot, pip or bar) without changing what assistive technology reads;
- a drawing with `role="img"` and an `aria-label`, and a button that is only an icon, say their label;
- text cut off with an ellipsis shows the full text;
- `data-no-tip` on a container turns tips off inside it.

The tip shows after 350 ms on hover and at once on keyboard focus, stays while the pointer rests on it, and leaves on Escape, click, scroll or blur. Write a tip as one short sentence that says what the mark means or what a click does; never put the only copy of something a person needs in a tip.
