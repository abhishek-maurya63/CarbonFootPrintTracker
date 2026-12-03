// Fires fake webRequest events through background.js with a mocked chrome API
// and checks that every event type is recorded and categorised.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

function setup() {
  const store = {}, L = {};
  const ev = name => ({ addListener: (fn) => (L[name] = fn) });
  const chrome = {
    webRequest: { onBeforeRequest: ev("before"), onBeforeRedirect: ev("redirect"),
      onCompleted: ev("completed"), onErrorOccurred: ev("error") },
    runtime: { onMessage: ev("message") },
    tabs: { onRemoved: ev("removed") },
    storage: { session: {
      get: async k => ({ [k]: store[k] }),
      set: async o => Object.assign(store, JSON.parse(JSON.stringify(o))),
      remove: async k => { delete store[k]; },
    } },
  };
  const ctx = vm.createContext({ chrome, console, Date, Promise, JSON, Number, parseInt });
  vm.runInContext(readFileSync(new URL("../background.js", import.meta.url), "utf8"), ctx);
  const flush = () => new Promise(r => setTimeout(r, 30));
  return { store, L, flush };
}
const H = (cl) => cl == null ? [] : [{ name: "Content-Length", value: String(cl) }];

test("records, categorises and counts every event type", async () => {
  const { store, L, flush } = setup();
  const base = { tabId: 5, method: "GET", initiator: "https://a.com", frameType: "outermost_frame" };
  L.before({ ...base, requestId: "1", type: "main_frame", url: "https://a.com/" });
  L.before({ ...base, requestId: "2", type: "script", url: "https://a.com/x.js" });
  L.before({ ...base, requestId: "3", type: "image", url: "https://a.com/old" });
  L.before({ ...base, requestId: "4", type: "image", url: "https://a.com/c.png" });
  L.before({ ...base, requestId: "5", type: "xmlhttprequest", url: "https://a.com/never-finishes" });
  L.before({ tabId: -1, requestId: "9", type: "fetch", url: "https://sw.example/x", initiator: "https://a.com" });
  L.completed({ ...base, requestId: "1", type: "main_frame", url: "https://a.com/", statusCode: 200, fromCache: false, responseHeaders: H(1000) });
  L.completed({ ...base, requestId: "2", type: "script", url: "https://a.com/x.js", statusCode: 200, fromCache: false, responseHeaders: H(500) });
  L.redirect({ ...base, requestId: "3", type: "image", url: "https://a.com/old", statusCode: 301, redirectUrl: "https://a.com/new", responseHeaders: [] });
  L.error({ ...base, requestId: "4", type: "image", url: "https://a.com/c.png", error: "net::ERR_BLOCKED_BY_CLIENT" });
  L.completed({ ...base, requestId: "6", type: "image", url: "https://a.com/d.png", statusCode: 200, fromCache: true, responseHeaders: [] });
  L.completed({ ...base, requestId: "7", type: "image", url: "https://a.com/e.png", statusCode: 304, fromCache: false, responseHeaders: [] });
  L.completed({ ...base, requestId: "8", type: "font", url: "https://a.com/f.woff", statusCode: 200, fromCache: false, responseHeaders: H("abc") });
  await flush();

  const rec = store.tab_5;
  assert.equal(rec.diag.started, 5);          // every start counted
  assert.equal(rec.requests.length, 7);
  const cat = Object.fromEntries(Object.entries(rec.requests.reduce((a, r) => (a[r.category] = (a[r.category] || 0) + 1, a), {})));
  assert.deepEqual(cat, { network: 3, redirect: 1, failed: 1, cache: 1, not_modified: 1 });
  const red = rec.requests.find(r => r.redirect);
  assert.equal(red.redirectUrl, "https://a.com/new");
  assert.equal(rec.requests.find(r => r.url.endsWith("f.woff")).contentLength, null); // NaN guarded
  assert.equal(rec.requests.find(r => r.url.endsWith("x.js")).contentLength, 500);
  assert.equal(rec.requests[0].frameType, "outermost_frame");
  assert.equal(store.nontab.items.length, 1);  // tabId<0 logged separately
  assert.equal(store.nontab.items[0].type, "fetch");
});

test("new main_frame resets the log; clearTab goes through the queue", async () => {
  const { store, L, flush } = setup();
  const b = { tabId: 2, method: "GET" };
  L.before({ ...b, requestId: "1", type: "main_frame", url: "https://a.com/" });
  L.completed({ ...b, requestId: "1", type: "main_frame", url: "https://a.com/", statusCode: 200, fromCache: false, responseHeaders: H(10) });
  L.before({ ...b, requestId: "2", type: "main_frame", url: "https://b.com/" });
  await flush();
  assert.equal(store.tab_2.url, "https://b.com/");
  assert.equal(store.tab_2.requests.length, 0);
  assert.equal(store.tab_2.diag.started, 1);
  let resp; L.message({ action: "clearTab", tabId: 2 }, {}, r => (resp = r));
  await flush();
  assert.equal(resp.ok, true);
  assert.equal(store.tab_2, undefined);
});
