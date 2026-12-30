import { plainCellName } from '@/lib/cellNames';
import { supabase } from '@/lib/supabaseClient';

export const MANUAL_NOTES_REASON = 'Observação do relatório manual';

/** Liga as observações a uma ocorrência própria (ID fixo no relatório), na célula
 * escolhida. Salvar de novo atualiza a mesma ocorrência; apagar o texto a cancela. */
export function withNotesOccurrence(report, notes, cells = []) {
  const current = report.notesOccurrence;
  if (current?.id || !String(notes || '').trim()) return { ...report, notes };
  const cell = cells.find((item) => plainCellName(item.name) === 'Embalagem')?.name || cells[0]?.name || '';
  return { ...report, notes, notesOccurrence: cell ? { id: crypto.randomUUID(), cell } : undefined };
}

export async function syncManualReportNotes({ report, date, actorId }) {
  const link = report?.notesOccurrence;
  if (!link?.id || !link.cell) return { skipped: true };
  const notes = String(report.notes || '').trim().slice(0, 4000);
  const { error } = await supabase.from('occurrences').upsert({
    id: link.id, date, shift: report.shift, cell: link.cell, reason: MANUAL_NOTES_REASON, notes, downtime: 0,
    operator: report.supervisors?.[report.shift] || '', occurrence_type: 'observation', source: 'manual_daily_report',
    severity: 'low', status: notes ? 'open' : 'cancelled', created_by: actorId,
  }, { onConflict: 'id' });
  if (error) throw error;
  return { saved: true, status: notes ? 'open' : 'cancelled' };
}
