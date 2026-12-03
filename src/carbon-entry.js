import { co2, averageIntensity } from "@tgwf/co2";

const swd = new co2({ model: "swd", version: 4, results: "segment" });

export const SCENARIOS = {
  swdm_default: { label: "SWDM default (494 g/kWh)", gridIntensity: null },
  india: {
    label: `India (${averageIntensity.data.IND} g/kWh, CO2.js data)`,
    gridIntensity: averageIntensity.data.IND,
  },
};

// Grid override applies to OPERATIONAL emissions only in 0.19.0;
// embodied always uses 494.
export function estimate(bytes, scenarioKey = "swdm_default") {
  const sc = SCENARIOS[scenarioKey];
  const opts = {};
  if (sc.gridIntensity != null) {
    const v = sc.gridIntensity;
    opts.gridIntensity = { device: v, network: v, dataCenter: v };
  }
  const r = swd.perByteTrace(bytes, false, opts).co2;
  if (r === 0) return { total: 0, dataCenter: 0, network: 0, device: 0, operational: 0, embodied: 0 };
  return {
    total: r.total,
    dataCenter: r.dataCenterCO2e,
    network: r.networkCO2e,
    device: r.consumerDeviceCO2e,
    operational: r.totalOperationalCO2e,
    embodied: r.totalEmbodiedCO2e,
  };
}

export const MODEL_INFO = { name: "SWDM", version: swd.model.version, library: "@tgwf/co2", libraryVersion: "0.19.0" };