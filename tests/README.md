# Navigation and responsive regression checks

## Automated storage tests

Run `npm test`. These tests use an isolated in-memory Supabase stub; they do not contact an account.

Covered: concurrent planner initialization, warm revisits, retry after a failed read, stale responses after logout, local deletion preservation, legacy migration precedence, and account-safe debounced writes.

## Safe browser preview

Run `npm run dev:demo`, then open `http://127.0.0.1:4173`.

This separate Vite configuration replaces the Supabase client with in-memory sample data. It binds to localhost only. Production `npm run build` does not use this configuration or fixture. AI requests are not part of this test flow; do not enter real information.

To test slow loading, open `/DayTracker?delay=5000`. Each fixture request takes five seconds. While the planner says it is syncing, tap Money, then Today. Both should select immediately without waiting for the planner. Return to Plan after initialization: migration must not run again.

Check at 393 × 852 (iPhone 16-sized viewport), 320 × 740, 768 × 900, and 1440 × 900:

- Mobile primary tabs remain visible and tappable while pages load.
- More opens without a full-screen tap blocker; Escape closes it and restores focus.
- The planner opens at the top; Now scrolls only when explicitly selected.
- Financials remembers the selected section when returning from another page.
- Arrow keys/Home/End work in financial section tabs.
- An invalid or negative expense amount cannot be submitted. Add and edit update totals.
- Descriptions/due dates remain readable, and row actions do not require hover.
- At 320px the currency and month controls wrap instead of clipping.
- On a 393 × 500 viewport, the task dialog scrolls within the screen.
- No production records, credentials, or AI requests are required for these checks.

Browser viewport checks do not replace testing on physical iOS Safari, especially its virtual keyboard and safe-area behavior.
