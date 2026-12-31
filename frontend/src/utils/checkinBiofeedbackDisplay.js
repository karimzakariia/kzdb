/**
 * C37: how the coach review page reads energy and sleep out of a stored
 * check-in's biofeedback.
 *
 * Two scales live in one object, and mixing them up is exactly what broke
 * the page: the server stores the engine trio (energy_level /
 * sleep_quality, 1-5) for the check-in engine, and the 1-10 values the
 * client actually sent under energy_10 / sleep_10 for display. The page
 * used to read safeBio.energy / safeBio.sleep — keys the server never
 * stored — so both "/10" cells rendered empty.
 *
 * Why the display keys are energy_10 / sleep_10 and not energy / sleep:
 * the mesocycle debrief, retention radar and milestone metrics already
 * read biofeedback.energy / .sleep as engine-scale 1-5 fallbacks; storing
 * 8 there would corrupt their averages.
 */

const finiteNumberOrNull = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * The "/10" values for the review page's recovery cards: the 1-10 numbers
 * the client sent, stored as energy_10 / sleep_10. Falls back to the
 * legacy energy / sleep keys (the page's own missing-biofeedback
 * placeholder shape). Null when the check-in carries no such value — the
 * page then shows an empty "/10", never an invented number. Rows stored
 * before C37 have neither key and stay empty; their 1-10 values are
 * unrecoverable (the engine 4 could have been a sent 7 or 8).
 */
export function biofeedbackDisplay10(biofeedback) {
  const bio = biofeedback && typeof biofeedback === "object" ? biofeedback : {};
  return {
    energy: finiteNumberOrNull(bio.energy_10 ?? bio.energy),
    sleep: finiteNumberOrNull(bio.sleep_10 ?? bio.sleep),
  };
}

/**
 * The engine-scale (1-5) values for the recovery composite and its bars.
 * Energy reads energy_level — the key the server actually stores.
 * energy_in_gym survives only as a legacy alias: the server reads it as
 * an input alias but never stores it, so reading it first made the
 * composite (and the energy bar) a constant 4 whatever the client sent.
 * A value the check-in does not carry is null: the page says so, it never
 * fills one in (T3-14). A stored stress of 2 is treated as not carried: no
 * form asks about stress, and the server used to store 2 by default.
 */
export function biofeedbackEngineTrio(biofeedback) {
  const bio = biofeedback && typeof biofeedback === "object" ? biofeedback : {};
  const stress = finiteNumberOrNull(bio.stress_level);
  return {
    sleep: finiteNumberOrNull(bio.sleep_quality),
    energy: finiteNumberOrNull(bio.energy_level ?? bio.energy_in_gym),
    hunger: finiteNumberOrNull(bio.hunger_level),
    stress: stress === 2 ? null : stress,
  };
}
