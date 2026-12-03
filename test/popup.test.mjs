import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const bundle = readFileSync(new URL("../vendor/co2.bundle.js", import.meta.url), "utf8");
const popup = readFileSync(new URL("../popup.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../popup.html", import.meta.url), "utf8");

test("default SWDM estimate is 148.2 g per 1e9 bytes and segments sum to total", () => {
  const context = vm.createContext({});
  vm.runInContext(bundle, context);
  const estimate = context.EmissyncCO2.estimate(1e9);
  assert.equal(estimate.total, 148.2);
  assert.ok(Math.abs(estimate.dataCenter + estimate.network + estimate.device - estimate.total) < 1e-10);
});

test("popup loads the CO2 bundle first and safely handles empty state", () => {
  assert.ok(html.indexOf('src="vendor/co2.bundle.js"') < html.indexOf('src="popup.js"'));
  assert.match(html, /id="scenario"/);
  assert.match(html, /id="attribution"/);
  assert.match(popup, /attrEl\.innerHTML = ""/);
  assert.match(popup, /setTimeout\(render, 250\)/);
  assert.doesNotThrow(() => new vm.Script(popup));
});
