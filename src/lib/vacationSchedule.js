import { addCivilDays, daysInclusive } from './peopleCapacityDomain';

export const vacationDuration = (start, end) => {
  try { const days = daysInclusive(start, end); return Number.isInteger(days) && days > 0 ? days : null; }
  catch { return null; }
};
export function vacationEnd(start, days) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start || '') || !Number.isInteger(Number(days)) || Number(days) < 1 || Number(days) > 61) return '';
  try { return addCivilDays(start, Number(days) - 1); } catch { return ''; }
}
// Light operational snapshots omit compliance details. The server rechecks the
// provenance, pending status and absence of ledger movements under the person lock.
export const isImportedVacationSchedule = record => Boolean(typeof record?.imported_schedule === 'boolean' ? record.imported_schedule : record?.historical_fact && record?.source?.startsWith('LSM-Ferias') && (record.compliance_status == null || record.compliance_status === 'pending') && !record.legal_validation?.checked_at);
export const scheduleDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value.split('-').reverse().join('/') : 'Não informado';
export const scheduleRegistration = value => String(value ?? '').trim() || 'Não informada';
export function vacationScheduleText({ name, corporate_id, start, end, label = 'Agendamento de férias' }) {
  return `${label}\nColaborador: ${name}\nMatrícula: ${scheduleRegistration(corporate_id)}\nInício: ${scheduleDate(start)}\nÚltimo dia de gozo: ${scheduleDate(end)}\nDuração: ${vacationDuration(start, end)} dias corridos\nO retorno segue a escala de trabalho. Planejamentos e reservas dependem de aprovação pelo superior.`;
}
const xml = text => String(text).replace(/[<>&"']/g, character => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[character]));
export function vacationScheduleSvg({ name, corporate_id, start, end, label = 'Agendamento de férias' }) {
  const days = vacationDuration(start, end);
  if (!days || days > 61) throw new Error('Confira a data de início e a quantidade de dias (1 a 61).');
  const months = [];
  for (let cursor = `${start.slice(0, 7)}-01`; cursor <= end;) {
    months.push(cursor);
    const date = new Date(`${cursor}T12:00:00Z`);
    cursor = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
  }
  const width = 840, height = 242 + months.length * 270;
  const body = months.map((month, index) => {
    const date = new Date(`${month}T12:00:00Z`), offset = date.getUTCDay();
    const count = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    const top = 192 + index * 270;
    const heading = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
    const cells = Array.from({ length: count }, (_, n) => {
      const day = addCivilDays(month, n), selected = day >= start && day <= end, column = (offset + n) % 7, row = Math.floor((offset + n) / 7);
      const x = 38 + column * 109, y = top + 59 + row * 29;
      return `<rect x="${x}" y="${y}" width="101" height="26" rx="6" fill="${selected ? '#d1fae5' : '#f8fafc'}"/><text x="${x + 50}" y="${y + 19}" text-anchor="middle" font-size="16" fill="${selected ? '#065f46' : '#475569'}">${n + 1}</text>`;
    }).join('');
    return `<text x="38" y="${top + 12}" font-size="20" font-weight="700">${xml(heading)}</text>${['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((day, n) => `<text x="${88 + n * 109}" y="${top + 43}" text-anchor="middle" font-size="14" fill="#64748b">${day}</text>`).join('')}${cells}`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="white"/><g font-family="Arial, sans-serif" fill="#0f172a"><text x="38" y="40" font-size="24" font-weight="700">${xml(label)}</text><text x="38" y="73" font-size="20">${xml(String(name).slice(0, 65))}</text><text x="38" y="103" font-size="18">${xml(`Matrícula: ${scheduleRegistration(corporate_id)}`)}</text><text x="38" y="140" font-size="20" font-weight="700">${scheduleDate(start)} a ${scheduleDate(end)} · ${days} dias corridos</text><text x="38" y="167" font-size="14" fill="#64748b">Verde: dias de gozo, incluindo início e fim.</text>${body}<text x="38" y="${height - 32}" font-size="13" fill="#64748b">Retorno conforme escala. Planejamentos e reservas dependem de aprovação pelo superior.</text></g></svg>`;
}
const icsEscape = value => String(value).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
export function vacationScheduleIcs(schedule) {
  if (!vacationDuration(schedule.start, schedule.end)) throw new Error('Confira as datas.');
  const key = String(schedule.id || crypto.randomUUID()).replace(/[^a-zA-Z0-9-]/g, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//LeoFlow//Ferias//PT', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT', `UID:${key}@leoflow.net`, `SEQUENCE:${Number.isInteger(schedule.revision) ? schedule.revision : 0}`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}`, `DTSTART;VALUE=DATE:${schedule.start.replaceAll('-', '')}`, `DTEND;VALUE=DATE:${addCivilDays(schedule.end, 1).replaceAll('-', '')}`, `SUMMARY:${icsEscape(`${schedule.label || 'Agendamento de férias'} · ${schedule.name}`)}`, `DESCRIPTION:${icsEscape(vacationScheduleText(schedule))}`, 'END:VEVENT', 'END:VCALENDAR'];
  // RFC 5545 limits physical lines to 75 UTF-8 octets, including continuation space.
  return lines.map(line => { let result = '', size = 0; for (const char of line) { const bytes = new TextEncoder().encode(char).length; if (size + bytes > 74) { result += '\r\n '; size = 1; } result += char; size += bytes; } return result; }).join('\r\n') + '\r\n';
}
