// Avoid oversized PostgREST URLs and global row-limit truncation in MES alerts.
const PIECES_PER_REQUEST = 1000;

export async function fetchLatestMesReadings(client, pieceIds = []) {
  const ids = [...new Set(pieceIds.filter(Boolean))];
  const readingsByPiece = Object.create(null);
  const batches = [];
  for (let offset = 0; offset < ids.length; offset += PIECES_PER_REQUEST) {
    batches.push(ids.slice(offset, offset + PIECES_PER_REQUEST));
  }
  for (const batch of batches) {
    const query = client.rpc('get_mes_diagnostic_readings_v1', { p_piece_ids: batch });
    const { data, error } = await (query.abortSignal ? query.abortSignal(AbortSignal.timeout(30_000)) : query);
    if (error) throw error;
    if (data?.complete !== true || data.requestedCount !== batch.length || !Array.isArray(data.readings)) {
      throw new Error('Histórico de peças incompleto. Nenhum alerta foi baixado.');
    }
    const pending = new Set(batch);
    for (const row of data.readings) {
      if (!row?.id || !pending.delete(row.piece_id)) throw new Error('Histórico de peças inválido. Nenhum alerta foi baixado.');
      readingsByPiece[row.piece_id] = row;
    }
  }
  return readingsByPiece;
}
