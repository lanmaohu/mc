const DAMAGE_SOURCES = new Set(['melee', 'arrow', 'throw', 'counter']);

function playerKey(value) {
  if (typeof value === 'string' && value.length > 0) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return null;
}

function actualDamage(hit) {
  if (!DAMAGE_SOURCES.has(hit.kind) ||
      !Number.isFinite(hit.before) ||
      !Number.isFinite(hit.after) ||
      hit.before < 0 ||
      hit.after < 0 ||
      hit.after >= hit.before) {
    return 0;
  }
  return hit.before - hit.after;
}

function reportFor(reports, key, reason) {
  let report = reports.get(key);
  if (!report) {
    report = {
      dealt: 0,
      taken: 0,
      kills: 0,
      net: 0,
      reason,
      sources: { melee: 0, arrow: 0, throw: 0, counter: 0 }
    };
    reports.set(key, report);
  }
  return report;
}

/**
 * Summarize one committed arena round.
 *
 * `hits` contains only room-confirmed events. HP and point totals therefore
 * come from the event's before/after snapshot and its actual transfer rather
 * than from the nominal attack amount.
 */
export function arenaReports(hits, reason) {
  const reports = new Map();
  if (!Array.isArray(hits)) return reports;

  for (const hit of hits) {
    if (hit === null || typeof hit !== 'object') continue;

    const source = playerKey(hit.from);
    const target = playerKey(hit.to);
    if (source === null && target === null) continue;

    const sourceReport = source === null ? null : reportFor(reports, source, reason);
    const targetReport = target === null ? null : reportFor(reports, target, reason);
    const damage = actualDamage(hit);

    if (damage > 0 && sourceReport && targetReport) {
      sourceReport.dealt += damage;
      sourceReport.sources[hit.kind] += damage;
      targetReport.taken += damage;
    }

    if (hit.kill === true && sourceReport) sourceReport.kills += 1;

    if (Number.isFinite(hit.transfer) && hit.transfer >= 0) {
      if (targetReport) targetReport.net -= hit.transfer;
      if (sourceReport) sourceReport.net += hit.transfer;
    }
  }

  return reports;
}
