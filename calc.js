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
    const budget = fits[0];
    const used = new Set([budget]);
    let optimal = null;
    for (const o of fits) {
      if (used.has(o)) continue;
      if (o.cap < tiers.optimal_min * req.batteryWh || o.cap > tiers.optimal_max * req.batteryWh) continue;
      if (optimal === null || o.price / o.cap < optimal.price / optimal.cap) optimal = o;
    }
    if (optimal) used.add(optimal);
    const reserve = fits.find(o => !used.has(o) && o.cap >= tiers.reserve_min * req.batteryWh) || null;
    return { budget: budget, optimal: optimal, reserve: reserve };
  }

  const api = { requirement: requirement, runtimeHours: runtimeHours, pick: pick };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.EnergyCalc = api;
})(this);
