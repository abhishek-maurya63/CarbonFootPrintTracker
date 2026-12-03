# Changes

- Fixed popup rendering so CO2e totals and the data centre/network/device segment table render from the selected grid scenario.
- Delayed the first render until the saved scenario is loaded; added a 250 ms refresh for the active tab's session record.
- Fixed empty-state cleanup, decimal byte formatting, invalid/missing byte handling, and escaping of the page URL shown in the popup.
- Kept JSON export fields and added model metadata, lower-bound flag, per-scenario estimates, and each request's timestamp.
- Added the esbuild command and a Node smoke test for the bundled CO2.js estimate and popup wiring.
