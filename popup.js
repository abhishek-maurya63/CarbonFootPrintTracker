// Popup UI for Emissync. Method A counts only network responses with a known
// Content-Length; all CO2e values are estimates and therefore lower bounds.
const scenarioEl = document.getElementById("scenario");
const statsEl = document.getElementById("stats");
const attrEl = document.getElementById("attribution");
const detailsEl = document.getElementById("details");
let activeTabId = null;
let refreshTimer;

// Hostname helpers for first-/third-party attribution. rootDomain is a
// HEURISTIC (last 2 labels, 3 for co.uk-style suffixes), not a Public Suffix List lookup.
function hostOf(url) { try { return new URL(url).hostname; } catch { return "(unknown)"; } }
function rootDomain(host) {
  const p = host.split(".");
  if (p.length <= 2) return host;
  const cc = p[p.length - 1].length === 2 && ["co", "com", "org", "gov", "ac", "net"].includes(p[p.length - 2]);
  return p.slice(cc ? -3 : -2).join(".");
}

function summarise(data) {
  const reqs = Array.isArray(data?.requests) ? data.requests : [];
  const failed = reqs.filter(r => r.failed);
  const cached = reqs.filter(r => r.fromCache);
  const got304 = reqs.filter(r => r.is304 && !r.fromCache);
  const network = reqs.filter(r => !r.fromCache && !r.is304 && !r.failed);
  const sized = network.filter(r => Number.isFinite(r.contentLength) && r.contentLength >= 0);
  const bytes = sized.reduce((sum, r) => sum + r.contentLength, 0);
  const byType = {};
  for (const r of sized) byType[r.type || "other"] = (byType[r.type || "other"] || 0) + r.contentLength;
  // Attribution by domain (bytes with known size only). SWDM is linear in bytes,
  // so per-domain CO2e sums to the total.
  const pageRoot = rootDomain(hostOf(data?.url));
  const byDomain = {};
  let firstPartyBytes = 0, thirdPartyBytes = 0;
  for (const r of sized) {
    const h = hostOf(r.url);
    byDomain[h] = (byDomain[h] || 0) + r.contentLength;
    if (rootDomain(h) === pageRoot) firstPartyBytes += r.contentLength;
    else thirdPartyBytes += r.contentLength;
  }
  const coverage = network.length ? sized.length / network.length : 1;
  return { byDomain, firstPartyBytes, thirdPartyBytes, coverage, total: reqs.length, failed: failed.length, cached: cached.length, got304: got304.length,
    network: network.length, sized: sized.length, missing: network.length - sized.length, bytes, byType };
}

function fmtBytes(bytes) {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1e6) return `${(bytes / 1e3).toFixed(1)} kB`;
  return `${(bytes / 1e6).toFixed(2)} MB`;
}

function fmtG(grams) {
  if (grams === 0) return "0 g";
  if (grams < 1) return `${(grams * 1000).toFixed(1)} mg`;
  return `${grams.toFixed(2)} g`;
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

function truncateUrl(url, max) {
  try {
    const parsed = new URL(url);
    const short = parsed.hostname + parsed.pathname;
    return short.length > max ? short.slice(0, max) + "…" : short;
  } catch {
    const value = String(url ?? "");
    return value.length > max ? value.slice(0, max) + "…" : value;
  }
}

function statBox(label, value, sub, wide = false) {
  return `<div class="stat-box${wide ? " wide" : ""}">
    <div class="label">${label}</div><div class="value">${value}</div>
    ${sub ? `<div class="label">${sub}</div>` : ""}
  </div>`;
}

async function getTabInfo() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !Number.isInteger(tab.id)) return { tabId: null, data: null };
  const key = `tab_${tab.id}`;
  return { tabId: tab.id, data: (await chrome.storage.session.get(key))[key] ?? null };
}

function buildExport(data, cacheState) {
  const s = summarise(data);
  const estimates = {};
  for (const [key, scenario] of Object.entries(EmissyncCO2.SCENARIOS)) {
    estimates[key] = {
      label: scenario.label,
      gridIntensityOperational: scenario.gridIntensity ?? "model default",
      ...EmissyncCO2.estimate(s.bytes, key),
    };
  }
  return {
    exportVersion: 2,
    url: data.url,
    timestamp: data.startedAt,
    method: "A",
    requestCount: s.total,
    bytesTransferred: s.bytes,
    requestsWithUnknownSize: s.missing,
    cacheState,
    lowerBound: true,
    model: EmissyncCO2.MODEL_INFO,
    estimates,
    attribution: {
      byType: s.byType, byDomain: s.byDomain,
      firstPartyBytes: s.firstPartyBytes, thirdPartyBytes: s.thirdPartyBytes,
      sizeCoverage: s.coverage,
    },
    perRequest: (data.requests || []).map(r => ({
      url: r.url, type: r.type, method: r.method ?? null, status: r.status ?? null,
      fromCache: !!r.fromCache, is304: !!r.is304, bytes: r.contentLength ?? null,
      encoding: r.encoding ?? null, initiator: r.initiator ?? null,
      failed: !!r.failed, error: r.error ?? null, t: r.t ?? null,
    })),
  };
}

async function render() {
  const { tabId, data } = await getTabInfo();
  activeTabId = tabId;
  if (!data || !data.url) {
    statsEl.innerHTML = "";
    attrEl.innerHTML = "";
    detailsEl.innerHTML = '<div class="empty-state">No data yet.<br>Navigate to a page with the extension active.</div>';
    return;
  }

  const s = summarise(data);
  const estimate = EmissyncCO2.estimate(s.bytes, scenarioEl.value);
  statsEl.innerHTML =
    statBox("Requests", s.total, `${s.network} net · ${s.cached} cache · ${s.failed} fail`) +
    statBox("Transferred (lower bound)", fmtBytes(s.bytes), `${s.missing} unknown size`) +
    statBox("Estimated CO2e", fmtG(estimate.total), `operational ${fmtG(estimate.operational)} · embodied ${fmtG(estimate.embodied)}`, true) +
    statBox("Page", "", escapeHTML(truncateUrl(data.url, 60)), true);

  const pct = value => estimate.total > 0 ? `${((value / estimate.total) * 100).toFixed(0)}%` : "–";
  attrEl.innerHTML = `<table class="seg">
    <tr><th>Segment</th><th>CO2e</th><th>Share</th></tr>
    <tr><td>Data centre</td><td>${fmtG(estimate.dataCenter)}</td><td>${pct(estimate.dataCenter)}</td></tr>
    <tr><td>Network</td><td>${fmtG(estimate.network)}</td><td>${pct(estimate.network)}</td></tr>
    <tr><td>Device</td><td>${fmtG(estimate.device)}</td><td>${pct(estimate.device)}</td></tr>
  </table><div class="note">Estimate (SWDM v${EmissyncCO2.MODEL_INFO.version} via CO2.js), not a measurement.
    Based only on bytes with a Content-Length, so it is a lower bound (${s.missing} response${s.missing === 1 ? "" : "s"} of unknown size counted as 0).</div>`;

  const topDomains = Object.entries(s.byDomain).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const thirdPct = s.bytes > 0 ? ((s.thirdPartyBytes / s.bytes) * 100).toFixed(0) : "0";
  attrEl.innerHTML += `<table class="seg">
    <tr><th>Top domains</th><th>Bytes</th><th>CO2e</th></tr>
    ${topDomains.map(([h, b]) => `<tr><td>${escapeHTML(h)}</td><td>${fmtBytes(b)}</td><td>${fmtG(EmissyncCO2.estimate(b, scenarioEl.value).total)}</td></tr>`).join("") || '<tr><td colspan="3">(no sized requests)</td></tr>'}
  </table><div class="note">Third-party share of known bytes: ${thirdPct}% (heuristic domain match).
    Coverage: ${(s.coverage * 100).toFixed(0)}% of network requests have a known size.</div>`;

  const typeLines = Object.entries(s.byType).sort((a, b) => b[1] - a[1])
    .map(([type, bytes]) => `  ${type.padEnd(14)} ${fmtBytes(bytes).padStart(10)}`).join("\n");
  detailsEl.textContent = `Started: ${new Date(data.startedAt).toLocaleTimeString()}\n` +
    `Total requests:      ${s.total}\n  From cache:        ${s.cached}\n  304 Not Modified:  ${s.got304}\n` +
    `  Failed:            ${s.failed}\n  Over network:      ${s.network}\n    size known:      ${s.sized}\n` +
    `    size MISSING:    ${s.missing}\nBytes transferred:   ${fmtBytes(s.bytes)}\n\nBy resource type:\n${typeLines || "  (none)"}`;
}

async function initialize() {
  for (const [key, scenario] of Object.entries(EmissyncCO2.SCENARIOS)) scenarioEl.add(new Option(scenario.label, key));
  const { scenario } = await chrome.storage.local.get("scenario");
  if (scenario && EmissyncCO2.SCENARIOS[scenario]) scenarioEl.value = scenario;
  await render();
}

scenarioEl.onchange = () => {
  chrome.storage.local.set({ scenario: scenarioEl.value });
  render();
};
document.getElementById("refresh").onclick = render;
document.getElementById("export").onclick = async () => {
  const { data } = await getTabInfo();
  if (!data) return;
  const exportObj = buildExport(data, document.getElementById("cacheState").value);
  let host = "page";
  try { host = new URL(data.url).hostname.replace(/\./g, "_"); } catch {}
  const ts = new Date(data.startedAt).toISOString().slice(0, 19).replace(/[:T]/g, "-");
  const blob = new Blob([JSON.stringify(exportObj, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `carbon_${host}_${ts}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
};
document.getElementById("clear").onclick = async () => {
  const { tabId } = await getTabInfo();
  if (tabId !== null) await chrome.runtime.sendMessage({ action: "clearTab", tabId });
  render();
};
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "session" || activeTabId === null || !changes[`tab_${activeTabId}`]) return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(render, 250);
});

initialize();
