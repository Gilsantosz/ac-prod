import { fetchPeopleWorkspace } from './peopleWorkspaceService';
import { batchWindows } from './peopleVacationBatchPlanning';

const unique = rows => [...new Map(rows.map(row => [row.id || row.date || JSON.stringify(row), row])).values()];
export function mergeBatchWorkspaces(parts, from, to) {
  if (!parts.length) throw new Error('Base de planejamento indisponível.');
  const first = parts[0];
  const identity = part => JSON.stringify([part.sector_id, part.workspace_scope, part.revision, part.config?.revision, part.permissions]);
  if (parts.some(part => identity(part) !== identity(first))) throw new Error('A base ou as permissões mudaram durante a consulta. Gere as sugestões novamente.');
  const result = { ...first, from, to };
  for (const key of Object.keys(first)) if (Array.isArray(first[key])) result[key] = unique(parts.flatMap(part => part[key] || []));
  result.calendars = unique(parts.flatMap(part => part.calendars || [])).map(calendar => ({ ...calendar,
    days: unique(parts.flatMap(part => part.calendars?.find(row => row.id === calendar.id)?.days || [])) }));
  result.goalContext = { ...(first.goalContext || {}) };
  for (const key of new Set(parts.flatMap(part => Object.keys(part.goalContext || {})))) {
    if (parts.some(part => Array.isArray(part.goalContext?.[key])))
      result.goalContext[key] = unique(parts.flatMap(part => part.goalContext?.[key] || []));
  }
  result.goalError = parts.map(part => part.goalError).filter(Boolean).join(' ') || null;
  return result;
}
export async function fetchBatchVacationWorkspace({ from, to, signal, onProgress }) {
  const windows = batchWindows(from, to), parts = [];
  for (const window of windows) {
    if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
    parts.push(await fetchPeopleWorkspace({ ...window, signal, goals: true, capacity: false, detail: true }));
    onProgress?.(parts.length, windows.length);
  }
  return mergeBatchWorkspaces(parts, from, to);
}
