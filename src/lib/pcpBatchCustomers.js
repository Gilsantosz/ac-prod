import { supabase } from '@/lib/supabaseClient';

// A importação do PCP grava "Múltiplos clientes" no lote geral sempre que ele tem mais de um
// PEDIDO, mesmo quando todos os pedidos são do mesmo cliente. O Histórico confere os clientes
// reais nos pedidos do lote antes de mostrar esse rótulo.
export const MULTIPLE_CUSTOMERS_LABEL = 'Múltiplos clientes';

/** Clientes distintos, por lote geral, só dos lotes marcados como "Múltiplos clientes". */
export async function fetchBatchCustomers(batches = []) {
  const ids = batches.filter((batch) => batch?.customer_name === MULTIPLE_CUSTOMERS_LABEL).map((batch) => batch.id);
  if (!ids.length) return {};
  const { data, error } = await supabase.from('production_lots')
    .select('pcp_import_batch_id, customer_name').in('pcp_import_batch_id', ids).range(0, 4999);
  if (error) return {};
  const grouped = {};
  for (const lot of data || []) {
    const name = String(lot.customer_name || '').trim();
    if (!name) continue;
    const names = grouped[lot.pcp_import_batch_id] || (grouped[lot.pcp_import_batch_id] = new Map());
    if (!names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  }
  return Object.fromEntries(Object.entries(grouped).map(([id, names]) => [id, [...names.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'))]));
}

/** Texto e dica da coluna Cliente do Histórico. */
export function batchCustomerLabel(batch, customersByBatch = {}) {
  const names = customersByBatch[batch?.id];
  if (batch?.customer_name !== MULTIPLE_CUSTOMERS_LABEL || !names?.length) return { label: batch?.customer_name || '—', title: undefined };
  if (names.length === 1) return { label: names[0], title: undefined };
  return { label: `${names.length} clientes`, title: names.join(', ') };
}
