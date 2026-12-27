// PostgREST caps each response independently of .limit(). Never present a
// truncated response as a complete report. A fresh range overrides old limits.
export async function readCompleteReportQuery(query, { pageSize = 500, maxRows = 100000, orderColumns = ['id'] } = {}) {
  const ordered = orderColumns.reduce((ordered, column) => ordered.order(column, { ascending: true }), query);
  const rows = [];
  const seen = new Set();
  for (let offset = 0; offset <= maxRows; offset += pageSize) {
    const { data, error } = await ordered.range(offset, offset + pageSize - 1);
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('O servidor não confirmou os dados do relatório.');
    for (const row of data) {
      const key = orderColumns.every(column => row[column] != null) ? JSON.stringify(orderColumns.map(column => row[column])) : null;
      if (key != null && seen.has(key)) throw new Error('Os dados mudaram durante a consulta. Atualize o relatório.');
      if (key != null) seen.add(key);
      rows.push(row);
    }
    if (rows.length > maxRows) throw new Error('O período excede o limite do relatório. Reduza o período ou os filtros.');
    if (data.length < pageSize) return rows;
  }
  throw new Error('Não foi possível confirmar todos os registros do relatório.');
}
