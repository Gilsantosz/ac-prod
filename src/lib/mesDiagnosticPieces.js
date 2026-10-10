// One database statement supplies a complete snapshot; JSON avoids row caps.
export async function fetchMesDiagnosticPieces(client) {
  const query = client.rpc('get_mes_diagnostic_pieces_v1', {});
  const { data, error } = await (query.abortSignal ? query.abortSignal(AbortSignal.timeout(30_000)) : query);
  if (error) throw error;
  if (data?.complete !== true || !Array.isArray(data.pieces) || !Number.isSafeInteger(data.count)
      || data.count !== data.pieces.length || data.count > 20000) {
    throw new Error('Consulta de peças incompleta ou acima do limite de diagnóstico. Nenhum alerta foi baixado.');
  }
  const ids = new Set();
  for (const piece of data.pieces) {
    if (!piece?.id || ids.has(piece.id)) throw new Error('Consulta de peças inválida. Nenhum alerta foi baixado.');
    ids.add(piece.id);
  }
  return data.pieces;
}
