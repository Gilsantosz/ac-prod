import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

// Reproducible synthetic workload, with original-output hashes recorded before
// the index change. Timing is evidence only, not a machine-dependent CI gate.
const root = fileURLToPath(new URL('../../', import.meta.url));
const hashes = {
  31: 'eae86f305206398e8f7ac834946772490b21707af8b6575a69e011cfea771302',
  90: '5b9b3607f735efb319063374922d735296bdca9522bacfc19738c75c6f701473',
  365: '22bcc0c6a540a38f3c489a5b560cf2d260f80dd467cfde1d448c58c585138409',
};
const before = { 31: 357, 90: 2149, 365: 28813 };
const server = await createServer({ configFile: false, root, server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] }, resolve: { alias: { '@': `${root}src` } } });
try {
  const { buildOperationalCapacity } = await server.ssrLoadModule('/src/lib/peopleOperationalCapacity.js');
  const observations = [];
  for (const length of [31, 90, 365]) {
    const cells = Array.from({ length: 8 }, (_, i) => ({ id: `cell-${i}`, name: `Célula ${i}`, active: true }));
    const employees = Array.from({ length: 44 }, (_, i) => ({ id: `person-${i}`, name: `Pessoa ${i}`, active: true, source_details: { cell_name: cells[i % 8].name, shift: '1º Turno' } }));
    const schedules = employees.flatMap((person, index) => Array.from({ length }, (_, n) => {
      const day = new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);
      return { id: `s-${index}-${n}`, employee_id: person.id, work_date: day, cell_id: cells[index % 8].id, shift: '1º Turno', starts_at: `${day}T11:00:00Z`, ends_at: `${day}T19:00:00Z` };
    }));
    const data = { sector_id: 'LSM', cells, employees, schedules, allocations: [], absences: [], vacations: [], goalContext: { goals: [], calendar: [] }, goalError: null };
    const filters = { from: '2026-01-01', to: new Date(Date.UTC(2026, 0, length)).toISOString().slice(0, 10), cells: [], shifts: [] };
    const started = performance.now();
    const result = buildOperationalCapacity(data, filters);
    const milliseconds = Math.round(performance.now() - started);
    const hash = createHash('sha256').update(JSON.stringify(result)).digest('hex');
    assert.equal(hash, hashes[length], 'all operational rows must remain unchanged');
    observations.push({ days: length, people: 44, schedules: schedules.length, rows: result.length, baseline_ms: before[length], current_ms: milliseconds, result_hash: hash });
  }
  console.log(JSON.stringify(observations, null, 2));
} finally {
  await server.close();
}
