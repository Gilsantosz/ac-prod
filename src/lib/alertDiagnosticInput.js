// Every diagnostic input must be complete before it may close any alert.
// The offset follows the actual returned size, including a lower server cap.
export async function fetchCompleteAlertInput(buildQuery) {
  const rows = [], ids = new Set();
  let expected;
  while (true) {
    const query = buildQuery().order('id').range(rows.length, rows.length + 499);
    const { data, error, count } = await (query.abortSignal ? query.abortSignal(AbortSignal.timeout(30_000)) : query);
    if (error) throw error;
    if (!Array.isArray(data) || !Number.isSafeInteger(count) || count < 0) {
      throw new Error('Diagnóstico incompleto: a consulta não confirmou o total. Nenhum alerta foi baixado.');
    }
    if (expected !== undefined && count !== expected) throw new Error('Os dados mudaram durante o diagnóstico. Atualize novamente; nenhum alerta foi baixado.');
    expected = count;
    for (const row of data) {
      if (!row?.id || ids.has(row.id)) throw new Error('Diagnóstico incompleto: registros repetidos ou sem identidade. Nenhum alerta foi baixado.');
      ids.add(row.id);
    }
    rows.push(...data);
    if (rows.length === expected) return rows;
    if (!data.length || rows.length > expected) throw new Error('Diagnóstico incompleto: faltam registros. Nenhum alerta foi baixado.');
  }
}
