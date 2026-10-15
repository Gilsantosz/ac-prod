import { supabase } from '@/lib/supabaseClient';

/** One request per history batch, never one request per scan/member. */
export async function enrichCollectionTeamHistory(rows = [], { signal } = {}) {
  const assertActive = () => { if (signal?.aborted) throw new DOMException('Consulta de equipe cancelada.', 'AbortError'); };
  assertActive();
  if (!rows.length) return rows;
  const ids = [...new Set(rows.map(row => row.client_event_id).filter(Boolean))];
  if (!ids.length) return rows;
  const teams = {};
  try {
    for (let start = 0; start < ids.length; start += 100) {
      assertActive();
      let query = supabase.rpc('get_collection_event_teams_v1', { p_event_ids: ids.slice(start, start + 100) });
      if (signal) query = query.abortSignal(signal);
      const { data, error } = await query;
      assertActive();
      if (error || !data || typeof data !== 'object' || Array.isArray(data)) throw error || new Error('Equipe indisponível.');
      Object.assign(teams, data);
    }
    return rows.map(row => ({ ...row, collection_team: teams[row.client_event_id] || null, team_source: 'server', team_unavailable: false }));
  } catch (error) {
    assertActive();
    if (error?.name === 'AbortError') throw error;
    // Do not hide production history, restore a local roster as authoritative,
    // or assert that an unavailable team means solo work.
    return rows.map(row => ({ ...row, collection_team: null, team_unavailable: true }));
  }
}
