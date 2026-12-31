/** Per-tab scope. The server revalidates every request; this is also a stale-result barrier. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const WORKSPACE_HEADER_PREFIX = 'acprod-workspace/1/';
/** Comparar setores: só estas consultas podem pedir outro setor, e o banco confere a permissão de quem pede.
 * O cabeçalho é interno: vira o marcador do setor e não sai do navegador. Gravação nunca muda de setor. */
export const READ_SECTOR_HEADER = 'x-leoflow-read-sector';
const OTHER_SECTOR_READS = new Set(['cap_setup_state_v1', 'cap_board_v1', 'cap_board_v2', 'cap_calendar_v1', 'cap_simulate_v1']);
export const CONTROL_RPCS = new Set(['list_sectors_v1', 'get_sector_access_status_v1',
  'get_active_sector_context_v1', 'get_profile_sector_access_v1', 'set_profile_sector_access_v1',
  'get_sector_options_v1', 'save_sector_v1', 'activate_sector_access_v1', 'logout_operator_session',
  'get_workspace_release_v1', 'list_unassigned_sector_imports_v1']);
export function workspaceError(message = 'O setor mudou. A operação anterior foi descartada.') {
  return Object.assign(new Error(message), { code: 'SECTOR_CONTEXT_CHANGED' });
}
// Registro de atividade e presença: leva o setor no próprio envio, repete pelo id e a fila guarda o setor de origem.
// Não é salvamento de ninguém, então não segura a troca de setor.
const BACKGROUND_RPCS = new Set(['record_client_activity_v1']);
export function createSectorRuntime() {
  let enabled = false, frozen = false, leaving = false, generation = 0, context = null, writes = 0;
  const reads = new Set();
  const snapshot = () => ({ enabled, frozen, leaving, generation, context, writes });
  const assert = () => {
    if (enabled && (frozen || !context)) throw workspaceError('Selecione um setor e conclua a troca antes de registrar dados.');
    return context;
  };
  return {
    snapshot, assert,
    enable() { enabled = true; },
    /** A pessoa pediu a troca: a fila de leituras termina o lote em envio e não começa outro. */
    leave() { leaving = true; },
    freeze() { if (writes) throw workspaceError('Conclua o salvamento em andamento antes de trocar de setor.'); frozen = true; },
    thaw() { frozen = false; leaving = false; },
    activate(value) {
      if (!value || !UUID.test(value.id) || value.active !== true || !Array.isArray(value.cells)) throw workspaceError('Contexto de setor inválido.');
      for (const read of reads) read.abort(); reads.clear();
      generation += 1; context = Object.freeze({ ...value, generation }); frozen = false; leaving = false;
      return context;
    },
    lock() { generation += 1; context = null; frozen = true; for (const read of reads) read.abort(); reads.clear(); },
    reset() { this.lock(); enabled = false; frozen = false; leaving = false; },
    beginLocalWrite() { const captured = assert(); writes += 1; let ended = false; return { context: captured, finish() { if (!ended) { writes -= 1; ended = true; } } }; },
    async fetch(input, init = {}, underlying = globalThis.fetch) {
      if (!enabled) return underlying(input, init);
      const url = new URL(typeof input === 'string' ? input : input.url, 'http://localhost');
      // Auth is deliberately independent of the operational workspace.
      if (url.pathname.includes('/auth/v1/')) return underlying(input, init);
      const rpc = url.pathname.split('/rpc/')[1]?.split('/')[0];
      const bootstrap = CONTROL_RPCS.has(rpc) || rpc?.startsWith('get_public_')
        || /\/(profiles|system_settings|admin-users|recover-password)$/.test(url.pathname);
      if (!bootstrap) assert();
      const captured = snapshot();
      const headers = new Headers(typeof input !== 'string' ? input.headers : undefined);
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
      const ownProfile = url.pathname.endsWith('/profiles') && url.searchParams.get('id') === `eq.${captured.context?.accountId}`;
      if (captured.context && !CONTROL_RPCS.has(rpc) && !ownProfile) headers.set('x-client-info', `${WORKSPACE_HEADER_PREFIX}${captured.context.id}`);
      const otherSector = headers.get(READ_SECTOR_HEADER);
      headers.delete(READ_SECTOR_HEADER);
      if (otherSector) {
        if (!OTHER_SECTOR_READS.has(rpc) || !UUID.test(otherSector)) throw workspaceError('Esta operação só pode ser feita no setor aberto.');
        headers.set('x-client-info', `${WORKSPACE_HEADER_PREFIX}${otherSector}`);
      }
      const method = String(init.method || (typeof input !== 'string' && input.method) || 'GET').toUpperCase();
      let savedLabelsRead = false;
      if (rpc === 'saved_piece_labels_v1' && typeof init.body === 'string') {
        try { savedLabelsRead = ['list', 'recipients'].includes(JSON.parse(init.body)?.p_action); }
        catch { /* An unknown/malformed action retains the write barrier. */ }
      }
      const isRead = ['GET', 'HEAD'].includes(method) || ['search_replacement_orders_by_name_v1', 'search_mobile_pieces_v1', 'cap_board_v1', 'cap_calendar_v1', 'cap_simulate_v1', 'cap_setup_state_v1'].includes(rpc)
        || savedLabelsRead
        || (rpc && /^(get_|list_|has_|can_|current_|resolve_production_context$)/.test(rpc));
      const holdsSwitch = !bootstrap && !isRead && !BACKGROUND_RPCS.has(rpc);
      const controller = new AbortController();
      const originalSignal = init.signal || (typeof input !== 'string' ? input.signal : undefined);
      const onAbort = () => controller.abort();
      if (originalSignal?.aborted) controller.abort();
      originalSignal?.addEventListener('abort', onAbort, { once: true });
      if (!bootstrap && isRead) reads.add(controller);
      if (holdsSwitch) writes += 1;
      try {
        const response = await underlying(input, { ...init, headers, signal: controller.signal });
        // Resolve the response body inside the barrier: fetch alone finishes at headers.
        const bytes = await response.arrayBuffer();
        if (!bootstrap && (generation !== captured.generation || context?.id !== captured.context?.id)) throw workspaceError();
        return new Response(response.status === 204 || response.status === 205 || response.status === 304 ? null : bytes,
          { status: response.status, statusText: response.statusText, headers: response.headers });
      } finally {
        originalSignal?.removeEventListener('abort', onAbort);
        reads.delete(controller);
        if (holdsSwitch) writes -= 1;
      }
    },
  };
}
export const sectorRuntime = createSectorRuntime();
export const getWorkspaceContext = () => sectorRuntime.snapshot().context;
export const workspaceFetch = (input, init) => sectorRuntime.fetch(input, init);
export function pendingBelongsToSector(event, sector) {
  if (event.sector_id) return event.sector_id === sector.id;
  const name = String(event.cellName || event.cell_name || event.cell || '').trim().toLowerCase();
  return Boolean(name && sector.cells.some(c => String(c.name).trim().toLowerCase() === name));
}
