import { REPORT_SHIFTS, validateDailyReport } from './manualDailyReport';
import { openDailyReport } from './manualReportMachines';

const object = value => value != null && typeof value === 'object' && !Array.isArray(value);
function equal(a, b) {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((value, index) => equal(value, b[index]));
  if (object(a) && object(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && equal(a[key], b[key]));
  }
  return false;
}
function conflict(path) {
  throw Object.assign(new Error(`Outra pessoa também alterou ${path}. Seu rascunho foi preservado; confira a revisão salva antes de substituir esses dados.`), { code: 'MANUAL_REPORT_CONFLICT' });
}
function mergeValue(base, local, remote, path) {
  if (equal(local, base)) return remote;
  if (equal(remote, base) || equal(local, remote)) return local;
  if (object(base) && object(local) && object(remote)) {
    return Object.fromEntries([...new Set([...Object.keys(remote), ...Object.keys(local), ...Object.keys(base)])].map(key => [key, mergeValue(base[key], local[key], remote[key], `${path} · ${key}`)]).filter(([, value]) => value !== undefined));
  }
  return conflict(path);
}
function mergeRows(base = [], local = [], remote = []) {
  const index = rows => new Map(rows.map(row => [row.key, row]));
  const before = index(base), ours = index(local), theirs = index(remote);
  return [...new Set([...theirs.keys(), ...ours.keys(), ...before.keys()])].flatMap(key => {
    const b = before.get(key), l = ours.get(key), r = theirs.get(key);
    if (!b || !l || !r) {
      const merged = mergeValue(b, l, r, `a linha ${l?.label || r?.label || b?.label || key}`);
      return merged ? [merged] : [];
    }
    // A total derived from the shift values must not conflict merely because
    // two independent shifts were entered concurrently. Explicit daily-only
    // totals still go through the regular conflict check.
    const values = mergeValue(b.values, l.values, r.values, `${l.label} · quantidade`);
    const hasValues = Object.values(values || {}).some(value => value !== '' && value != null);
    const strip = row => Object.fromEntries(Object.entries(row).filter(([field]) => field !== 'values' && field !== 'total'));
    const merged = mergeValue(strip(b), strip(l), strip(r), `a configuração de ${l.label}`);
    const total = hasValues && [b, l, r].some(row => row.total !== '' && row.total != null)
      ? String(Object.values(values).reduce((sum, value) => sum + Number(value || 0), 0))
      : mergeValue(b.total, l.total, r.total, `${l.label} · total`);
    return [{ ...merged, values, total }];
  });
}
function mergeAbsences(base = [], local = [], remote = []) {
  const before = new Map(base.map(item => [item.id, item]));
  const ours = new Map(local.map(item => [item.id, item]));
  const theirs = new Map(remote.map(item => [item.id, item]));
  return [...new Set([...theirs.keys(), ...ours.keys(), ...before.keys()])].flatMap(id => {
    const b = before.get(id), l = ours.get(id), r = theirs.get(id);
    const strip = item => item && Object.fromEntries(Object.entries(item).filter(([key]) => key !== 'revision'));
    const merged = mergeValue(strip(b), strip(l), strip(r), `a ausência de ${l?.name || r?.name || b?.name || 'uma pessoa'}`);
    return merged ? [{ ...merged, ...(r?.revision != null ? { revision: r.revision } : {}) }] : [];
  });
}
// Máquinas tiradas do relatório por cada pessoa somam; a que alguém trouxe de volta deixa de estar tirada.
function mergeHidden(base = [], local = [], remote = []) {
  const kept = [...new Set([...base, ...local, ...remote])].filter(id => !base.includes(id) || (local.includes(id) && remote.includes(id)));
  return kept.length || base.length || local.length || remote.length ? { hiddenMachines: kept } : {};
}
/** Merge only disjoint edits, then let the existing server revision check
 * serialize the result. A conflicting quantity/name/reason is never guessed. */
export function mergeDailyReport(base, local, remote) {
  if (base?.date !== local?.date || remote?.date !== local?.date) throw new Error('A data do relatório mudou. Reabra o relatório correto.');
  const strip = report => Object.fromEntries(Object.entries(report).filter(([key]) => !['rows', 'absences', 'shift', 'customMessages', 'hiddenMachines'].includes(key)));
  const merged = { ...mergeValue(strip(base), strip(local), strip(remote), 'o relatório'), shift: local.shift, ...mergeHidden(base.hiddenMachines, local.hiddenMachines, remote.hiddenMachines),
    customMessages: mergeValue(base.customMessages || {}, local.customMessages || {}, remote.customMessages || {}, 'a mensagem do turno'),
    rows: mergeRows(base.rows, local.rows, remote.rows), absences: mergeAbsences(base.absences, local.absences, remote.absences) };
  if (!REPORT_SHIFTS.includes(merged.shift)) throw new Error('Confira o turno do relatório.');
  return validateDailyReport(merged);
}
export function mergeDailyReportSnapshot(base, local, data) {
  return mergeDailyReport(base, local, openDailyReport(local.date, data));
}
