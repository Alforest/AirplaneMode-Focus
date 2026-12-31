# Brain.fm review

Use Node 22 and a clean checkout without service credentials. Run `npm ci`, then
`npm run dev -- --port 5190 --strictPort`. Try JFK and choose Philadelphia.

In `src/lib/brainfm.ts`, set either `placements.homepage` or
`placements.boarding_pass` to false to remove just that placement.
Rebuild and publish via the Pages workflow. The only design is Minimal.

## PostHog

The existing analytics wrapper handles identity, SDK preferences and transport.
No key or a development build means no ingestion. Events include `placement`
(homepage or boarding_pass), `design` (minimal) and `signed_in`
(boolean). Use PostHog's default device type and viewport width properties
for device and size breakdowns. No route, seat or personal task is added.

Create a dashboard named Brain.fm referrals. Save these Trends insights to it.

1. Add total count of `brainfm_impression`, broken down by `placement`. Duplicate
   the insight for `brainfm_clicked`. Use a bar or number view for totals.
2. Count unique users of `brainfm_clicked` for the whole selected period.
   Duplicate with a placement breakdown. A person can appear in both groups.
3. Add series A for total clicks and B for total impressions. Use the formula
   `100 * A / B` with percentage units and break down by placement. Duplicate
   with Device type as the breakdown. Filter to one placement to compare
   devices within it. Leave zero-impression intervals undefined.
4. Save daily line charts of event counts and CTR. Duplicate with weekly
   intervals. Use the same date range and project time zone throughout.

An impression requires at least half the element in view for one continuous
second in a visible tab. Each mount counts once. A new ticket gets a fresh
measurement. A fast click can precede an impression, and repeated intentional
clicks count, so event CTR can exceed 100%. These are outbound interactions.
Only the affiliate program can verify conversions or revenue.

## Checks

Run `node_modules/.bin/tsx --test tests/brainfm.test.ts` and `npm run build`.
With Chrome installed and the dev server running, run
`npm install --prefix brainfm-review.local playwright`, then
`node tests/brainfm.browser.mjs`.
The browser test serves the build from disk for hydration and intercepts all
external requests including new tabs. Its guest completion uses the local
flight store. Review files are ignored by the existing *.local rule.

Run `node tests/brainfm.visibility.mjs` to simulate tab visibility and SDK
consent. This test overrides the SDK bot filter only inside its intercepted
browser module so Playwright can exercise both sides of the consent gate.
All external requests are blocked, with a dummy key and a reserved test host.
