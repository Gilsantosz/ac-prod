// Avoid oversized PostgREST URLs and global row-limit truncation in MES alerts.
const PIECES_PER_REQUEST = 50;
const READINGS_PER_PAGE = 500;
const MAX_CONCURRENT_REQUESTS = 3;

export async function fetchLatestMesReadings(client, pieceIds = []) {
  const ids = [...new Set(pieceIds.filter(Boolean))];
  const readingsByPiece = Object.create(null);
  const batches = [];
  for (let offset = 0; offset < ids.length; offset += PIECES_PER_REQUEST) {
    batches.push(ids.slice(offset, offset + PIECES_PER_REQUEST));
  }
  let nextBatch = 0;

  async function worker() {
    while (nextBatch < batches.length) {
      const batch = batches[nextBatch++];
      const pending = new Set(batch);
      let offset = 0;
      while (pending.size > 0) {
        const { data, error } = await client
          .from('production_stage_readings')
          .select('id, piece_id, operator, machine_name, created_at')
          .in('piece_id', batch)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(offset, offset + READINGS_PER_PAGE - 1);

        // Do not reconcile alerts from incomplete/failed diagnostic input.
        if (error) throw error;
        const rows = data || [];
        if (rows.length === 0) break;
        for (const row of rows) {
          if (pending.delete(row.piece_id)) {
            readingsByPiece[row.piece_id] = row;
          }
        }
        // Respect the actual server page size, which may be below our request.
        offset += rows.length;
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(MAX_CONCURRENT_REQUESTS, batches.length) }, worker),
  );
  return readingsByPiece;
}
