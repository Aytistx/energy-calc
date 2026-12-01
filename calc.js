// Расчёт для Mini App — перенос powercalc (calc.py + recommend.py) на JS, чтобы считать прямо в браузере.
// Коэффициенты и справочник приходят из prices.json (их источник — Python), здесь только формулы.
// Совпадение с Python проверяется тестом tests/test_miniapp_parity.py — при правке формул менять оба места.
(function (root) {
  "use strict";

  // loads: [{watts, surge, duty, qty}], a: assumptions из prices.json
  function requirement(loads, hours, a) {
    if (!(hours > 0)) throw new Error("hours must be positive");
    let energy = 0, continuous = 0, surgeExtra = 0, avg = 0;
    for (const l of loads) {
      if (!(l.qty > 0)) continue;
      const running = l.watts * l.qty;
      energy += running * l.duty * hours;
      avg += running * l.duty;
      continuous += running;
      // эвристика: одновременно стартует только один мотор — берём самый большой пусковой довесок
      surgeExtra = Math.max(surgeExtra, (l.surge - 1) * running);
    }
    const surge = continuous + surgeExtra;
    return {
      hours: hours,
      energyWh: energy,
      batteryWh: energy / (a.inverter_eff * a.dod) * a.energy_reserve,
      continuousW: continuous,
      surgeW: surge,
      ratedW: Math.max(continuous * a.power_margin, surge / a.surge_capacity),
      avgW: avg,
    };
  }

  function runtimeHours(capWh, avgW, a) {
    return avgW > 0 ? capWh * a.inverter_eff * a.dod / avgW : Infinity;
  }

  // offers уже отфильтрованы (наличие, правдоподобие) и сведены к одной цене на модель — это делает экспорт
  function pick(req, offers, tiers) {
    const fits = offers
      .filter(o => o.cap >= req.batteryWh && o.pw >= req.ratedW)
      .sort((x, y) => x.price - y.price);
    if (!fits.length) return { budget: null, optimal: null, reserve: null };
    // правила как в recommend.py: оптимальный — самый дешёвый с запасом ≥20%,
    // с запасом — самый дешёвый, кто ≥1.5× нужного и ≥1.25× оптимального (варианты идут по нарастающей)
    const budget = fits[0];
    const optimal = fits.find(o => o !== budget && o.cap >= tiers.optimal_min * req.batteryWh) || null;
    const floor = Math.max(tiers.reserve_min * req.batteryWh, optimal ? tiers.reserve_over_optimal * optimal.cap : 0);
    const reserve = fits.find(o => o !== budget && o !== optimal && o.cap >= floor) || null;
    return { budget: budget, optimal: optimal, reserve: reserve };
  }

  // ---------- генераторы (перенос powercalc/generator.py; параметры-эвристики приходят в gp) ----------

  function genRequirement(loads, gp) {
    let continuous = 0, surgeExtra = 0, avg = 0, needsInverter = false;
    for (const l of loads) {
      if (!(l.qty > 0)) continue;
      const running = l.watts * l.qty;
      continuous += running;
      avg += running * l.duty;
      surgeExtra = Math.max(surgeExtra, (l.surge - 1) * running);
      if (gp.sensitive.indexOf(l.key) >= 0) needsInverter = true;
    }
    return { ratedW: continuous * gp.power_margin, maxW: continuous + surgeExtra, avgW: avg, needsInverter: needsInverter };
  }

  // g: {rated, inverter, fuel, lph}; расход л/год при нагрузке loadW (эвристика)
  function fuelLph(g, loadW, gp) {
    const idle = gp.idle_share[g.inverter ? "inverter" : "conventional"];
    const frac = Math.min(1, Math.max(0, loadW / g.rated));
    const shape = idle + (1 - idle) * frac;
    let full;
    if (g.lph) full = g.lph / (idle + (1 - idle) * gp.spec_load);
    else full = gp.specific_l_per_kwh[(g.inverter && g.fuel === "petrol") ? "inverter" : g.fuel] * g.rated / 1000;
    return full * shape;
  }

  // gens уже отфильтрованы и сведены к одной цене на модель — это делает экспорт
  function pickGenerators(req, gens, tiers) {
    const fits = gens
      .filter(g => g.rated >= req.ratedW && g.max >= req.maxW && (g.inverter || !req.needsInverter))
      .sort((x, y) => x.price - y.price);
    if (!fits.length) return { budget: null, optimal: null, reserve: null };
    const budget = fits[0];
    const optimal = fits.find(g => g !== budget && g.rated >= tiers.optimal_min * req.ratedW) || null;
    const floor = Math.max(tiers.reserve_min * req.ratedW, optimal ? tiers.reserve_over_optimal * optimal.rated : 0);
    const reserve = fits.find(g => g !== budget && g !== optimal && g.rated >= floor) || null;
    return { budget: budget, optimal: optimal, reserve: reserve };
  }

  const api = {
    requirement: requirement, runtimeHours: runtimeHours, pick: pick,
    genRequirement: genRequirement, fuelLph: fuelLph, pickGenerators: pickGenerators,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.EnergyCalc = api;
})(this);
