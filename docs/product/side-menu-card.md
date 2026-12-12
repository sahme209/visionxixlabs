# Side menu card — one offer at the moment of need (December 8, 2026)

One calm card under the side menu (☰) in the cockpit (`CockpitShell` drawer) and the desktop app (`Sidebar` drawer). Inspired by Vercel's sidebar card, held to V19's purchase rules: work first, price in the customer's unit, the free way beside the paid one, nothing bought from the card itself.

## Which card

Pure kernel `lib/billing/sideOffer.ts` (`sideOffers(facts)`), most urgent first; the UI shows only the first one not dismissed (`firstSideOffer`):

1. `credit_runway:<YYYY-MM>` — AI credit runs out this month at this month's pace (or is used up). Button "Add $X of credit for $Y" (the pack `suggestCreditPack` picks) → Usage & billing → Add credit. Free way: own AI key.
2. `server_gap:<apps>` — hosted apps with no server (`serverGap`). "Let V19 run one, from $29 for 30 days" → Hosting. Free way: own server.
3. `tests_waiting:<repos>` (December 9) — V19 Runner tests with nowhere to run: a test job queued 10+ minutes or dropped for no runner in the last 7 days, while no active server has test jobs on. With a server already: "Turn on test jobs" → Runners, free, no price. With none: "Let V19 run a server, from $29 for 30 days" → Hosting when V19-run servers are on sale, own server free beside it; otherwise "Add a server", free. When V19's own test machines are on offer and there is no server: "Run them on V19's machines, 0.6¢ a minute" → Runners, own server free beside it; when they are switched on: "See the waiting runs" (each priced before it starts). Owners and admins only.
4. `archive_gap:<cutoff>` — audit history about to pass retention with no copy outside V19 (`archiveGap`). Sealed archive button → Audit & security retention. Free way: stream to own bucket.
5. `new_feature:live_truth` — Live truth not set up while Watch services exist, badge "New" until 2027-02-01. Free, read-only.

Paid cards (1–4) only for owners and admins, and only when the service can actually be bought (checkout open, managed servers live). Every fact read (`lib/billing/sideOfferRead.ts`) is best-effort: an unreadable fact means no card, never a guess.

## Dismissal

✕ stores the card id in localStorage `v19.sideOffer.dismissed` (newest 50). Ids carry their facts, so a dismissed card comes back only when the facts change (a new month, other apps). After a dismissal no other card shows until the menu is opened again. Cards reload at most every 5 minutes, only while the menu is open.

## Files

- Kernel: `lib/billing/sideOffer.ts`, import-free shared types/helpers `lib/billing/sideOfferCard.ts`, hook `lib/billing/useSideOffer.ts`.
- Reads: `lib/billing/sideOfferRead.ts`; routes `GET /api/control/side-offer` (`{ok, offers}`) and `GET /api/desktop/side-offer` (`{ok, data:{offers}}`, desktop session).
- UI: `components/billing/SideOfferCard.tsx` + `sideOffer.css` (neutral, no amber), `components/cockpit/CockpitSideOffer.tsx`, `DesktopSideOffer` in `desktop/src/components/Sidebar.tsx`.
- Tests: `lib/billing/__tests__/sideOffer.test.ts`, `sideOfferTests.test.ts`, `app/api/control/side-offer/__tests__/route.test.ts`.
- Docs `/docs/usage-billing#side-menu-card`, demo step `1h` in the pricing scenario.

Adding a card: add its facts and a builder in `sideOffer.ts`, place it in the order by urgency, give it an id that changes when its facts change, and keep the free way beside any paid action.
