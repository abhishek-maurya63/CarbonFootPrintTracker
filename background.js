// ── Promise queue: serialises all chrome.storage read-modify-write cycles
// so concurrent webRequest events don't overwrite each other's data.
let queue = Promise.resolve();

// ── Helper: find a response header by name (case-insensitive).
const getHeader = (headers = [], name) =>
  headers.find((h) => h.name.toLowerCase() === name)?.value ?? null;

// ── Parse Content-Length safely: null when missing or not a number.
function parseLength(headers) {
  const cl = getHeader(headers, "content-length");
  if (cl === null) return null;
  const n = parseInt(cl, 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

// ── Generic read-modify-write on one session-storage key (always queued).
function updateKey(key, init, fn) {
  queue = queue
    .then(async () => {
      const data = (await chrome.storage.session.get(key))[key] || init();
      fn(data);
      await chrome.storage.session.set({ [key]: data });
    })
    .catch(console.error);
}

// ── Per-tab record. `diag.started` counts every request START seen for the
// tab (any type, every redirect hop). Compared with the recorded rows it
// shows how many requests never reported completion (in flight / aborted).
function update(tabId, fn) {
  updateKey(
    `tab_${tabId}`,
    () => ({ url: null, startedAt: Date.now(), requests: [], diag: { started: 0 } }),
    (data) => {
      data.diag = data.diag || { started: 0 };
      fn(data);
    },
  );
}

// ── Requests with no tab (tabId < 0): service workers, prefetch, etc.
// They cannot be attributed to a tab, so they are logged separately with a
// timestamp and capped; the popup counts those after the tab's page start.
const NONTAB_KEY = "nontab";
const NONTAB_CAP = 500;
function noteNonTab(d) {
  updateKey(NONTAB_KEY, () => ({ items: [] }), (data) => {
    data.items.push({ t: Date.now(), type: d.type, url: d.url, initiator: d.initiator ?? null });
    if (data.items.length > NONTAB_CAP) data.items.splice(0, data.items.length - NONTAB_CAP);
  });
}

// ── Common row fields shared by every recorded event.
const baseRow = (d) => ({
  requestId: d.requestId,
  url: d.url,
  type: d.type,
  method: d.method,
  frameType: d.frameType ?? null, // outermost_frame | sub_frame | fenced_frame
  initiator: d.initiator ?? null,
  t: Date.now(),
});

// ── Every request START (all types, all redirect hops).
// A top-level navigation resets that tab's log.
chrome.webRequest.onBeforeRequest.addListener(
  (d) => {
    if (d.tabId < 0) { noteNonTab(d); return; }
    update(d.tabId, (data) => {
      if (d.type === "main_frame") {
        data.url = d.url;
        data.startedAt = Date.now();
        data.requests = [];
        data.diag = { started: 0 };
      }
      data.diag.started++;
    });
  },
  { urls: ["<all_urls>"] },
);

// ── Redirect hop: DevTools lists each hop as its own row. Recorded as
// category "redirect"; excluded from byte totals by the popup.
chrome.webRequest.onBeforeRedirect.addListener(
  (d) => {
    if (d.tabId < 0) return;
    update(d.tabId, (data) => {
      data.requests.push({
        ...baseRow(d),
        category: "redirect",
        redirect: true,
        redirectUrl: d.redirectUrl ?? null,
        status: d.statusCode,
        fromCache: false,
        is304: false,
        failed: false,
        contentLength: parseLength(d.responseHeaders),
      });
    });
  },
  { urls: ["<all_urls>"] },
  ["responseHeaders"],
);

// ── Request finished: record size + metadata + category.
// content-length is the on-the-wire body size when present; it is often
// absent (chunked transfer, HTTP/2, HTTP/3) and then counts as unknown.
chrome.webRequest.onCompleted.addListener(
  (d) => {
    if (d.tabId < 0) return;
    const is304 = d.statusCode === 304;
    update(d.tabId, (data) => {
      data.requests.push({
        ...baseRow(d),
        category: d.fromCache ? "cache" : is304 ? "not_modified" : "network",
        status: d.statusCode,
        fromCache: d.fromCache,
        is304,
        contentLength: parseLength(d.responseHeaders),
        encoding: getHeader(d.responseHeaders, "content-encoding"),
        failed: false,
      });
    });
  },
  { urls: ["<all_urls>"] },
  ["responseHeaders"],
);

// ── Request failed (blocked, DNS error, aborted): record the error.
chrome.webRequest.onErrorOccurred.addListener(
  (d) => {
    if (d.tabId < 0) return;
    update(d.tabId, (data) => {
      data.requests.push({
        ...baseRow(d),
        category: "failed",
        error: d.error,
        failed: true,
        fromCache: false,
        is304: false,
        contentLength: null,
      });
    });
  },
  { urls: ["<all_urls>"] },
);

// ── Messages from the popup (e.g. "clear this tab's data").
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === "clearTab" && typeof msg.tabId === "number") {
    // Same queue as all other writes, so a queued write cannot recreate
    // the record just after it is cleared.
    queue = queue
      .then(() => chrome.storage.session.remove(`tab_${msg.tabId}`))
      .then(() => sendResponse({ ok: true }))
      .catch(console.error);
    return true; // keep the channel open for the async response
  }
});

// ── Free storage when a tab closes
chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.session.remove(`tab_${tabId}`);
});