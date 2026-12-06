# Open seal: V19's own controls as a ring that shows its gaps

Owner request, 5 December 2026: after the pipeline Flight path, show V19's other core ideas in a new
way instead of tables. This is the sixth: the Trust Center control board.

## What it shows

One stone per control in `lib/trust/controlLibrary.ts`, grouped by category, in the same order as
`/trust/controls.csv`.

| Part | Meaning |
|---|---|
| Filled stone | In place. The stone links to where a reviewer can check it (`evidence`) |
| Half stone | Partly in place |
| Empty dotted stone | Not there yet |
| Centre | "24 of 37 in place · 5 partly · 8 not yet", straight from `controlCounts` |
| List beside the ring | The gaps in our own words, not-yet first, each linking to its evidence |
| Note | "Our own assessment. Not audited by a third party." Always shown |

The ring only reads as closed when every control is in place. Nothing is rounded up, and no framework
badge or certification wording appears: the honesty rules at the top of the control library apply.

## Placement

The Trust page is the website's. This change ships the picture only (layout, drawing, stylesheet,
tests); the website thread places it on the control board. To mount it on a server page:

```tsx
import { createElement } from "react";
import "@/lib/trust/openSeal.css";
import { buildOpenSeal } from "@/lib/trust/openSeal";
import { renderOpenSeal, type OsH } from "@/lib/trust/openSealRender";

renderOpenSeal(createElement as unknown as OsH, buildOpenSeal(), { reviewed: "5 Dec 2026" });
```

A client wrapper can pass `selectedId` and `onSelect` to show one control's detail on hover or focus.
`buildOpenSeal({ size: 280 })` gives the compact ring for phones (no category names inside; the list
beside it still names every gap). Wrapping the picture in an element with `data-palette="neutral"`
turns the status colours to greys, and the three states still read by shape: filled, half with a solid
edge, empty dotted. The light theme follows `html[data-theme="light"]`; the website can override the `--os-*` variables
on `.os` to match its own surface.

## Code

- `lib/trust/openSeal.ts`, `lib/trust/openSealRender.ts`, `lib/trust/openSeal.css` (`.os-*`).
- Tests: `lib/trust/__tests__/openSeal.test.ts` (counts equal the control library's; order equals the CSV's).
