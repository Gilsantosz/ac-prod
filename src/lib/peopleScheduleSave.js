// Envio de jornadas em lotes (um lote por dia, até 100 pessoas): usado pelo cadastro por período
// e pelas jornadas lidas do cartão de ponto. Cada lote é atômico no servidor e tem identificador
// estável; se um colaborador tem conflito, o dia é refeito pessoa a pessoa para salvar os demais.
import { executePeopleCommand } from '@/lib/peopleWorkspaceService';
import { batchRequestId } from '@/lib/peopleSchedulePeriod';

// Problemas de um colaborador específico: o lote do dia é refeito pessoa a pessoa.
export const RECORD_ERRORS = new Set(['HR_PERSON_DOUBLE_BOOKED', 'HR_ALLOCATION_MISMATCH', 'HR_OUTSIDE_EMPLOYMENT_WINDOW', 'HR_PERSON_OUTSIDE_CELL_SCOPE',
  'HR_PERSON_OUTSIDE_SUPERVISOR_SCOPE', 'HR_CELL_OUTSIDE_SCOPE', 'HR_SCHEDULE_CIVIL_DATE_MISMATCH', 'HR_INVALID_BULK']);
export const serverCode = (error) => error?.cause?.message || error?.serverCode || error?.code;

export async function saveScheduleBatch(batch, scope, { execute = executePeopleCommand } = {}) {
  const request = { entity: 'schedule', sectorId: scope?.id, generation: scope?.generation };
  try {
    await execute({ ...request, operation: 'bulk_create', payload: { records: batch.records }, requestId: await batchRequestId(scope?.id, batch.records) });
    return { created: batch.records.length, errors: [] };
  } catch (error) {
    if (!RECORD_ERRORS.has(serverCode(error)) || batch.records.length === 1) {
      if (batch.records.length > 1) return { created: 0, errors: [{ date: batch.date, name: `${batch.records.length} colaborador(es)`, message: error?.message || 'Não foi possível salvar o dia.' }], failed: batch };
      return { created: 0, errors: [{ date: batch.date, employment_id: batch.records[0].employment_id, message: error?.message || 'Não foi possível salvar.' }], failed: batch };
    }
    let created = 0;
    const errors = [];
    for (const record of batch.records) {
      try {
        await execute({ ...request, operation: 'save', payload: record, requestId: await batchRequestId(scope?.id, [record]) });
        created += 1;
      } catch (single) {
        errors.push({ date: batch.date, employment_id: record.employment_id, message: single?.message || 'Não foi possível salvar.' });
      }
    }
    return { created, errors };
  }
}

/** Envia os lotes em sequência (a mesma pessoa não pode ser travada por dois lotes ao mesmo tempo). */
export async function saveScheduleBatches(batches, scope, { onProgress, execute } = {}) {
  const summary = { created: 0, errors: [], failed: [] };
  let done = 0;
  for (const batch of batches) {
    const outcome = await saveScheduleBatch(batch, scope, { execute });
    summary.created += outcome.created;
    summary.errors.push(...outcome.errors);
    if (outcome.failed) summary.failed.push(outcome.failed);
    done += 1;
    onProgress?.(done, batches.length);
  }
  return summary;
}
