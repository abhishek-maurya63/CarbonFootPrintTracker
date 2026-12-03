# Emissync

Emissync is a Chrome Manifest V3 research instrument. Its default Method A total sums known response `Content-Length` values recorded by `webRequest`; the CO2e result is an estimate and a lower bound.

## Build and load

1. Install dependencies with `npm install`.
2. Build the CO2.js browser bundle with `npm run build`.
3. In Chrome, open `chrome://extensions`, enable Developer mode, and choose **Load unpacked**. Select this repository folder.
4. After changing code, use **Reload** on the extension card, then reload the page being measured so its requests are observed from navigation start.
5. Open the extension popup. Check Requests, Transferred (lower bound), Estimated CO2e, and the segment table. Export JSON to inspect the recorded request list and model estimate.

Run `npm test` for the bundled model and popup wiring smoke tests. The test checks that `1e9` bytes under the default scenario estimates to `148.2` g and that the three segment values sum to the total.

## Known measurement limits

- Method A counts network responses with a valid `Content-Length`; responses with unknown size contribute zero bytes and are reported as unknown.
- Cached responses, 304 responses, and failed requests do not contribute to the transferred-byte total.
- Header/TLS overhead and requests without a non-negative tab ID are not represented in this tab's total.
- CO2e is an estimate from CO2.js SWDM v4, not a direct emissions measurement.
- In CO2.js 0.19.0, a selected grid intensity changes operational emissions; embodied emissions retain the model's default grid intensity.
