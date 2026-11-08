import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { listOngoingConsultationLots, loadOrderConsultationSummary } from '@/lib/orderConsultationService';
import { CATEGORY_LABELS, CONSULTATION_CATEGORIES } from '@/lib/orderConsultationModel.mjs';
import { consultationSearchHref } from '../../../shared/consultationSearchIntent.mjs';
import { barsChart, progressTone } from './chatCharts';

const normalize = value => String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const count = value => Number(value || 0).toLocaleString('pt-BR');
const clean = value => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
const aborted = () => new DOMException('Consulta cancelada.', 'AbortError');
const MAX_LOTS = 12;
const CONCURRENCY = 4;

const ACTIVE = /\b(?:em\s+andamento|andamento|abertos?|ativos?|em\s+producao|produzindo|rodando|correndo|atuais|na\s+fabrica|nao\s+(?:concluidos?|finalizados?|fechados?|encerrados?))\b/;
const LISTING = /\b(?:quais|qual|liste|listar|lista|mostre|mostrar|ver|veja|traga|me\s+de|me\s+passa|quantos)\b/;

/** "Quais lotes estão em andamento?", "liste os lotes abertos", "pedidos em produção". */
export function isActiveLotsQuestion(question) {
  const text = normalize(question);
  if (!text || text.length > 300 || /\d{4,}/.test(text)) return false;
  if (!/\b(?:lotes?|pedidos|capas)\b/.test(text)) return false;
  return ACTIVE.test(text) || (/\blotes\b/.test(text) && LISTING.test(text));
}

async function mapLimited(items, limit, task) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => { while (next < items.length) { const index = next++; results[index] = await task(items[index], index); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function checkScope(scope, signal) {
  if (signal?.aborted) throw aborted();
  const current = getWorkspaceContext();
  if (!current || current.id !== scope.id || current.generation !== scope.generation) throw workspaceError();
}

/** Lotes gerais em andamento do setor: resumo oficial, pedidos, capas e progresso. */
export async function loadActiveLotsOverview({ signal } = {}) {
  const scope = getWorkspaceContext();
  if (!scope?.id) return null;
  const page = await listOngoingConsultationLots({}, scope.id, signal);
  checkScope(scope, signal);
  const lots = page.options.slice(0, MAX_LOTS);
  const ids = lots.map(lot => lot.id);
  const { supabase } = await import('@/lib/supabaseClient');
  const [summaries, extras] = await Promise.all([
    mapLimited(lots, CONCURRENCY, lot => loadOrderConsultationSummary({ kind: 'general_lot', id: lot.id }, scope.id, signal)
      .catch(error => { if (error?.name === 'AbortError' || error?.code === 'SECTOR_CONTEXT_CHANGED') throw error; return null; })),
    ids.length ? Promise.all([
      supabase.from('promob_import_batches').select('id,total_parts,progress_percent,customers_count').in('id', ids).abortSignal(signal),
      supabase.from('customer_covers').select('pcp_import_batch_id,cover_code,customer_name_exact,status').in('pcp_import_batch_id', ids).order('cover_code').abortSignal(signal),
    ]) : [{ data: [] }, { data: [] }],
  ]);
  checkScope(scope, signal);
  const [batches, covers] = extras;
  const batchById = new Map((batches.data || []).map(row => [row.id, row]));
  const coversByBatch = new Map();
  for (const row of covers.data || []) {
    if (!coversByBatch.has(row.pcp_import_batch_id)) coversByBatch.set(row.pcp_import_batch_id, []);
    coversByBatch.get(row.pcp_import_batch_id).push(row);
  }
  return {
    hasMore: page.has_more || page.options.length > MAX_LOTS,
    lots: lots.map((lot, index) => {
      const summary = summaries[index];
      const original = summary?.summary_by_population?.original;
      const replacement = summary?.summary_by_population?.replacement;
      const orders = new Map();
      const orderRows = summary?.context?.orders?.length ? summary.context.orders : summary?.context?.lots || [];
      for (const row of orderRows) {
        const number = clean(row.order_number || row.order_code || row.lot_code);
        if (number && !orders.has(number)) orders.set(number, clean(row.customer_name));
      }
      const batch = batchById.get(lot.id);
      return {
        id: lot.id, code: lot.code,
        quantity: original ? original.quantity : Number(batch?.total_parts || 0),
        progress: batch ? Number(batch.progress_percent) : null,
        categories: original?.categories || null,
        summary: original || null,
        replacementSummary: replacement || null,
        orders: [...orders].map(([number, customer]) => ({ number, customer })),
        covers: (coversByBatch.get(lot.id) || []).map(row => ({ code: clean(row.cover_code), customer: clean(row.customer_name_exact), status: row.status })),
              };
    }),
  };
}

const lotHref = (lot, extra = {}) => consultationSearchHref({ kind: 'general_lot', id: lot.id, ...extra });
const listPreview = (items, size, format) => `${items.slice(0, size).map(format).join(', ')}${items.length > size ? ` e mais ${items.length - size}` : ''}`;
const progressEmoji = percent => percent >= 100 ? '✅' : percent >= 90 ? '🟢' : percent >= 50 ? '🔵' : percent > 0 ? '🟡' : '⚪';
const progressText = lot => Number.isFinite(lot.progress) ? ` · ${progressEmoji(lot.progress)} ${lot.progress.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}% concluído` : '';

function highlights(lot) {
  if (!lot.categories) return '';
  const items = CONSULTATION_CATEGORIES.map(([code, label]) => [label, Number(lot.categories[code] || 0)]).filter(([, value]) => value > 0)
    .sort((a, b) => b[1] - a[1]).slice(0, 6);
  return items.length ? `\n  🧩 Tipos: ${items.map(([label, value]) => `${label} ${count(value)}`).join(' · ')}` : '';
}

function activeLotsCharts(lots) {
  const progress = lots.filter(lot => Number.isFinite(lot.progress)).map(lot => ({ label: `Lote ${lot.code}`, value: lot.progress,
    hint: `${count(lot.quantity)} peças`, tone: progressTone(lot.progress) }));
  const totals = {};
  for (const lot of lots) for (const [code, label] of CONSULTATION_CATEGORIES) totals[label] = (totals[label] || 0) + Number(lot.categories?.[code] || 0);
  return [
    progress.length ? { type: 'progress', title: '📈 Progresso dos lotes', items: progress } : null,
    barsChart('🧩 Tipos de peça nos lotes em andamento', Object.entries(totals), { unit: 'peças' }),
  ].filter(Boolean);
}

export function formatActiveLotsAnswer(overview) {
  const { lots, hasMore } = overview;
  if (!lots.length) return { content: 'Não há lotes em andamento no setor selecionado.', actions: [{ label: 'Abrir consulta', path: '/consulta-pedidos' }], mode: 'active_lots' };
  const blocks = lots.map(lot => {
    const orders = lot.orders.length ? `\n  🧾 Pedidos (${lot.orders.length}): ${listPreview(lot.orders, 6, order => order.customer ? `${order.number} ${order.customer}` : order.number)}` : '';
    const covers = lot.covers.length ? `\n  📦 Capas (${lot.covers.length}): ${listPreview(lot.covers, 8, cover => cover.code || cover.customer)}` : '';
    return `🏭 Lote ${lot.code} — ${count(lot.quantity)} peças${progressText(lot)}${orders}${covers}${highlights(lot)}`;
  });
  return {
    content: `📋 Lotes em andamento no setor (${lots.length}${hasMore ? '+' : ''}):\n\n${blocks.join('\n\n')}${hasMore ? '\n\nℹ️ Há mais lotes na Consulta de Lotes e Pedidos.' : ''}`,
    charts: activeLotsCharts(lots),
    actions: lots.slice(0, 8).map(lot => ({ label: `Abrir lote ${lot.code}`, path: lotHref(lot) })),
    mode: 'active_lots',
  };
}

const categoryLabel = code => code === 'special' ? 'Peças especiais' : CATEGORY_LABELS[code] || code;
const categoryCount = (summary, code) => Number((code === 'special' ? summary?.special_quantity : summary?.categories?.[code]) || 0);

function categorySection(overview, category, filters) {
  const label = categoryLabel(category);
  const counted = overview.lots.filter(lot => lot.summary).map(lot => ({ lot, original: categoryCount(lot.summary, category),
    replacement: categoryCount(lot.replacementSummary, category) }));
  const withPieces = counted.filter(item => item.original + item.replacement > 0).sort((a, b) => (b.original + b.replacement) - (a.original + a.replacement));
  const total = withPieces.reduce((sum, item) => sum + item.original, 0);
  const replacements = withPieces.reduce((sum, item) => sum + item.replacement, 0);
  if (!withPieces.length) return { text: `🔎 ${label}: nenhuma peça nos ${counted.length} lotes em andamento.`, actions: [] };
  const lines = withPieces.map(({ lot, original, replacement }) => {
    const orders = lot.orders.length ? ` · ${lot.orders.length} ${lot.orders.length === 1 ? 'pedido' : 'pedidos'}` : '';
    return `🏭 Lote ${lot.code}: ${count(original)} peça(s)${replacement ? ` + ${count(replacement)} reposição(ões)` : ''}${orders}${progressText(lot)}`;
  });
  return {
    text: `🔎 ${label}: ${count(total)} peça(s)${replacements ? ` e ${count(replacements)} reposição(ões)` : ''} em ${withPieces.length} lote(s) em andamento.\n${lines.join('\n')}`,
    actions: withPieces.map(({ lot }) => ({ label: `${label} · lote ${lot.code}`, path: lotHref(lot, { ...filters, category }) })),
    chart: barsChart(`${label} por lote`, withPieces.map(({ lot, original, replacement }) => [`Lote ${lot.code}`, original + replacement, replacement ? `${count(replacement)} reposição(ões)` : '']), { unit: 'peças', tone: 'amber' }),
  };
}

export function formatCategoryAcrossLots(overview, { categories, pieceSearch = '', status = null }) {
  const filters = { ...(pieceSearch ? { pieceSearch } : {}), ...(status ? { status } : {}) };
  const sections = categories.map(category => categorySection(overview, category, filters));
  const missing = overview.lots.filter(lot => !lot.summary).length;
  const note = [
    pieceSearch ? `O filtro “${clean(pieceSearch)}” é aplicado ao abrir cada lote.` : '',
    status ? 'A situação pedida é aplicada ao abrir cada lote; as contagens são do lote inteiro.' : '',
    missing ? `${missing} lote(s) não retornaram o resumo agora.` : '',
    overview.hasMore ? 'Considerei os lotes mais recentes em andamento.' : '',
  ].filter(Boolean).join(' ');
  const actions = sections.flatMap(section => section.actions);
  return {
    content: `${sections.map(section => section.text).join('\n\n')}${note ? `\n\nℹ️ ${note}` : ''}${actions.length ? '\n\n👉 Abra um lote para ver as peças, medidas e desenhos já filtrados.' : ''}`,
    charts: sections.map(section => section.chart).filter(Boolean),
    actions: actions.length ? actions.slice(0, 8) : [{ label: 'Abrir consulta', path: '/consulta-pedidos' }],
    mode: 'active_lots_category',
  };
}

/** request: { categories: string[], pieceSearch?, status? } ou null para a lista de lotes. */
export async function answerActiveLotsQuestion(user, { signal, request = null } = {}) {
  const scope = getWorkspaceContext();
  if (!scope?.id) return { content: 'Selecione um setor para eu listar os lotes em andamento.', actions: [], mode: 'active_lots' };
  if (scope.accountId && scope.accountId !== user?.id) throw workspaceError();
  const overview = await loadActiveLotsOverview({ signal });
  if (!overview) return { content: 'Selecione um setor para eu listar os lotes em andamento.', actions: [], mode: 'active_lots' };
  return request?.categories?.length ? formatCategoryAcrossLots(overview, request) : formatActiveLotsAnswer(overview);
}
