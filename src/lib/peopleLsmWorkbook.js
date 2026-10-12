// Read cached workbook values only. Formula text and Office Scripts are data.
const key = (value) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const text = (value) => value == null || String(value).startsWith('=') ? '' : String(value).trim();
const num = (value) => typeof value === 'number' && Number.isFinite(value) ? value : null;
export function lsmDate(value) {
  if (typeof value === 'number' && value > 20000 && value < 80000)
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000).toISOString().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text(value))) return text(value);
  const m = text(value).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}
const shift = (value) => text(value).match(/[123]/)?.[0] || null;
const minusDay = (value) => value ? new Date(Date.parse(`${value}T12:00:00Z`) - 86400000).toISOString().slice(0, 10) : null;
export function lsmSheetRows(workbook, name, header = 0) {
  const matrix = workbook.sheets?.find((s) => s.name === name)?.matrix || [];
  const headers = matrix[header] || [];
  return matrix.slice(header + 1).map((row, index) => {
    const obj = { source_index: index + 1 };
    headers.forEach((h, i) => { const k = key(h); if (k && !(k in obj)) obj[k] = row[i]; });
    return obj;
  });
}
export function normalizeLsmWorkbook(workbook) {
  if (workbook.date1904 || !/^[a-f0-9]{64}$/.test(workbook.sha256 || '') || !Array.isArray(workbook.sheets))
    throw new Error('Arquivo LSM sem origem verificável ou calendário Excel incompatível.');
  const employees = lsmSheetRows(workbook, 'Cadastro').filter((r) => num(r.matricula) > 0 && text(r.colaborador)).map((r) => ({
    corporate_id: text(r.matricula), name: text(r.colaborador), admission_date: lsmDate(r.datadeadmissao),
    department: text(r.setor), cell_name: text(r.celula), shift: shift(r.turno), job_title: text(r.funcao),
    active: key(r.status) === 'ativo', criticality: text(r.criticidade), source_daily_capacity: num(r.capacidadedia),
    source_index: r.source_index,
  }));
  const ids = new Set(employees.map((r) => r.corporate_id));
  if (!employees.length || employees.length !== ids.size) throw new Error('Matrículas ausentes ou duplicadas na origem.');
  const valid = (r) => ids.has(text(r.matricula));
  const events = new Map();
  for (const r of lsmSheetRows(workbook, 'Lançamentos').filter(valid)) {
    const start = lsmDate(r.datadesaida), back = lsmDate(r.dataderetorno), days = num(r.dias);
    if (!start || !back || !days || days !== (Date.parse(back) - Date.parse(start)) / 86400000)
      throw new Error(`Intervalo definitivo inválido na matrícula ${text(r.matricula)}.`);
    const id = `${text(r.matricula)}|${start}|${days}`, state = key(r.situacao);
    if (!['concluida', 'programada', 'ferias'].includes(state)) throw new Error('Situação definitiva desconhecida.');
    const event = events.get(id) || { corporate_id: text(r.matricula), start_date: start, end_date: minusDay(back),
      return_date: back, days, status: state === 'concluida' ? 'completed' : state === 'ferias' ? 'in_progress' : 'approved',
      original_status: text(r.situacao), acquisition_start: lsmDate(r.inicioperiodoreal), source_ids: [] };
    event.source_ids.push(text(r.id)); events.set(id, event);
  }
  const plans = lsmSheetRows(workbook, 'Planejamento_Anual', 1).filter(valid).map((r) => {
    const start = lsmDate(r.dataefetiva);
    return { corporate_id: text(r.matricula), start_date: start, end_date: minusDay(lsmDate(r.retorno)), days: num(r.diasescolhidos),
      acquisition_start: lsmDate(r.inicioperiodoreal), decision: text(r.decisao), recommendation: text(r.recomendacao),
      key: `${text(r.matricula)}|${start || 'undated'}|${num(r.diasescolhidos)}|${r.source_index}`,
      source_index: r.source_index, cell_name: text(r.celula), shift: shift(r.turno) };
  });
  const reference = (name, header = 3) => lsmSheetRows(workbook, name, header).filter((r) => text(r.celula) && text(r.turno));
  return {
    metadata: { source: 'LSM-Férias', workbook_revision: workbook.version, sha256: workbook.sha256, sheet_count: workbook.sheets.length, parser_version: 'lsm-workbook-v1' },
    employees, events: [...events.values()], plans,
    capacity: reference('Capacidade_Celulas'), demand: reference('Demanda_Producao'), motor: reference('Motor_Capacidade'),
    qualifications: reference('Matriz_Competencias').filter(valid), scenarios: reference('Cenarios_Capacidade'),
    routes: lsmSheetRows(workbook, 'Produtos_e_Roteiros', 3).filter((r) => text(r.produto)),
    costs: reference('Custos_Industriais'), parameters: lsmSheetRows(workbook, 'Config_Industrial', 3),
    balances: lsmSheetRows(workbook, 'Resumo').filter(valid).map((r) => ({ corporate_id: text(r.matricula),
      total_days: num(r.direitototal), completed_days: num(r.diasconcluidos), programmed_days: num(r.diasprogramados),
      current_balance: num(r.saldoatual), projected_balance: num(r.saldoprojetado), overdue_days: num(r.diasvencidos), next_deadline: lsmDate(r.proximoprazo) })),
    archive: workbook.sheets,
  };
}
