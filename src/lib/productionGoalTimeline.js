// A goal revision belongs to a sector/cell/shift. Its unit is a value of that
// revision, not a separate endlessly inherited timeline. Selecting a unit first
// revives old sheets/meters plans after the registry switches to pieces.
export function compareGoalVersions(a, b) {
  return String(a.date || '').localeCompare(String(b.date || ''))
    || String(a.updated_at || a.created_at || '').localeCompare(String(b.updated_at || b.created_at || ''))
    || String(a.id || '').localeCompare(String(b.id || ''));
}

export function buildGoalTimelines(goals, contextKey) {
  const timelines = new Map();
  for (const goal of goals || []) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(goal.date || ''))) continue;
    const key = contextKey(goal);
    if (!timelines.has(key)) timelines.set(key, []);
    timelines.get(key).push(goal);
  }
  for (const history of timelines.values()) history.sort(compareGoalVersions);
  return timelines;
}

export function effectiveGoalAt(history = [], date) {
  let lo = 0, hi = history.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (history[mid].date <= date) lo = mid + 1;
    else hi = mid;
  }
  return lo ? history[lo - 1] : null;
}

export function selectEffectiveGoalRows(goals, date, contextKey) {
  return [...buildGoalTimelines(goals, contextKey).values()]
    .map(history => effectiveGoalAt(history, date)).filter(Boolean);
}

// Keep the complete authorized history: a global top-50/top-1000 cutoff can
// hide a cell's last valid goal. Unit/cell matching happens after date selection.
export async function fetchProductionGoalHistory(client, date, { signal } = {}) {
  const rows = [];
  for (let offset = 0; ;) {
    let query = client.from('production_daily_goals').select('*')
      .lte('date', date).order('date', { ascending: false })
      .order('updated_at', { ascending: false }).order('id', { ascending: false })
      .range(offset, offset + 999);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    if (error) throw error;
    const page = data || [];
    if (!page.length) return rows;
    rows.push(...page);
    offset += page.length;
  }
}
