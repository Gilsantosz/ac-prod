import { describe, expect, it } from 'vitest';
import { vacationEnd, vacationDuration, vacationScheduleSvg, vacationScheduleIcs, vacationScheduleText, isImportedVacationSchedule } from './vacationSchedule';
describe('inclusive civil vacation dates and private share calendar', () => {
  it('counts the first day, crosses months, leap years and year boundaries without timezone drift', () => {
    expect(vacationEnd('2026-10-26', 16)).toBe('2026-11-10');
    expect(vacationEnd('2028-02-28', 3)).toBe('2028-03-01');
    expect(vacationEnd('2026-12-31', 1)).toBe('2026-12-31');
    expect(vacationEnd('2026-12-31', 2)).toBe('2027-01-01');
    expect(vacationDuration('2026-10-26', '2026-11-10')).toBe(16);
    for (const count of ['', 0, -1, 1.5, 62, 'abc']) expect(vacationEnd('2026-10-26', count)).toBe('');
    expect(vacationEnd('2026-02-30', 10)).toBe('');
  });
  it('renders every spanned month and escapes untrusted names', () => {
    const svg = vacationScheduleSvg({ name: '<script>&"Ana', corporate_id: '000123<&', start: '2026-12-28', end: '2027-01-10' });
    expect(svg).toContain('dezembro de 2026'); expect(svg).toContain('janeiro de 2027');
    expect(svg).toContain('&lt;script&gt;&amp;&quot;Ana'); expect(svg).not.toContain('<script>');
    expect(svg).toContain('Matrícula: 000123&lt;&amp;');
    expect(svg.match(/fill="#d1fae5"/g)).toHaveLength(14);
    expect(svg).toContain('28/12/2026 a 10/01/2027 · 14 dias');
  });
  it('honors the server classification without treating a legally validated imported grant as a pending schedule', () => {
    const source = {historical_fact:true,source:'LSM-Ferias',compliance_status:'pending'};
    expect(isImportedVacationSchedule(source)).toBe(true);
    expect(isImportedVacationSchedule({...source,imported_schedule:false})).toBe(false);
    expect(isImportedVacationSchedule({...source,legal_validation:{checked_at:'2026-10-24'}})).toBe(false);
  });
  it('exports all-day calendar with exclusive end, escaped fields and byte-safe folding', () => {
    const schedule = { id: 'qa-id', name: 'Ana, Silva;Teste\nLinha', corporate_id: '000123', start: '2026-10-26', end: '2026-11-10' };
    const ics = vacationScheduleIcs(schedule), unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain('DTSTART;VALUE=DATE:20261026'); expect(unfolded).toContain('DTEND;VALUE=DATE:20261111');
    expect(unfolded).toContain('Ana\\, Silva\\;Teste\\nLinha');
    expect(ics.split('\r\n').every(line => new TextEncoder().encode(line).length <= 75)).toBe(true);
    expect(vacationScheduleText(schedule)).toContain('16 dias corridos');
    expect(vacationScheduleText(schedule)).toContain('Matrícula: 000123');
    expect(unfolded).toContain('Matrícula: 000123');
    expect(unfolded).not.toContain('CONFIRMED');
    expect(unfolded).toContain('UID:qa-id@leoflow.net');
    expect(vacationScheduleIcs({...schedule,start:'2026-10-27',revision:2})).toContain('UID:qa-id@leoflow.net');
  });
  it('marks a missing corporate registration explicitly without using login credentials or record IDs', () => {
    const schedule = { id: 'internal-id', name: 'Ana', registration: 'credential-forbidden', start: '2026-10-26', end: '2026-11-10' };
    for (const output of [vacationScheduleText(schedule), vacationScheduleSvg(schedule), vacationScheduleIcs(schedule).replace(/\r\n /g, '')]) {
      expect(output).toContain('Matrícula: Não informada');
      expect(output).not.toContain('credential-forbidden');
    }
  });
});
