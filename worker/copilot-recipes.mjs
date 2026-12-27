// Respostas sem IA ("receitas"): para as buscas mais comuns, o Worker chama as
// mesmas ferramentas do agente (só leitura, JWT do usuário e setor pedido) e
// monta a resposta com tabela, gráfico e botões. São exatas, instantâneas e não
// gastam a cota grátis do Workers AI. Usadas:
//  - primeiro, em buscas claras sem pedido de análise (modo "first");
//  - como reserva quando a IA não responde (cota do dia esgotada ou falha
//    passageira), com critério mais largo (modo "fallback").
// Perguntas de análise, comparação ou com mais de um assunto vão ao agente.
import { normalize, metricUnit } from './copilot-core.mjs';
import { asksForAnalysis, routeToAgent, consultationIntentFromHistory } from '../shared/consultationSearchIntent.mjs';
import { toolData } from './copilot-agent.mjs';
import { pieceSearchText } from '../shared/pieceAnswers.mjs';

const CELLS = ['Usinagem CNC', 'Capas Fechadas', 'Almoxarifado', 'Movimentação', 'Separação', 'Marcenaria', 'Expedição', 'Embalagem', 'Furação', 'Bordo', 'Corte'];
const SEVERITY = { critical: 'Crítico', high: 'Alto', warning: 'Atenção', medium: 'Médio', low: 'Baixo' };
const MONTHS = /\b(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b/;

// Pedido de análise, causa, comparação ou plano: fica com o agente.
const DEEP = /\b(por que|porque|por qual motivo|motivo d[eao]|causa|explique|explica|compar\w*|versus|\bvs\b|ranking|prioriz\w*|priorid\w*|pior(es)?|melhor(es)?|tendencia|risco|gargal\w*|recomend\w*|sugest\w*|sugir\w*|plano|analis\w*|diagnost\w*|previs\w*|vai (dar|atrasar|terminar)|consigo|devo|deveria|cruz\w*|relacion\w*|deles|delas|desses|dessas|destes|destas)\b/;

// Conceito, método ou "como fazer": conversa do agente, não busca (nos dois modos).
const CONCEPT = /\b(o que (e|significa)|como (montar|fazer|faco|reduzir|melhorar|aumentar|evitar|diminuir|calcular|organizar|implantar|treinar|usar|registrar|lancar)|5w2h|pdca|ishikawa|5 porques|kaizen|5s|lean|oee)\b/;
// Pedido para gravar, apagar ou mudar algo: o Copilot não grava; o agente explica onde fazer.
const WRITE = /\b(apague|apagar|exclua|excluir|delete|deletar|cancele|cancelar|remova|remover|grave|gravar|salve|salvar|altere|alterar|mude|mudar|edite|editar|aprove|aprovar|libere|liberar|conclua|concluir|finalize|finalizar|encerre|encerrar|envie|enviar|mande|mandar|lance|lancar|registre|registrar|dar baixa|de baixa)\b/;
const MEASURE = /\d+(?:[.,]\d+)?\s*(?:mm\s*)?[x×]\s*\d+/;
const PIECE_WORD = /\b(laterais|lateral|prateleiras?|portas?|paineis|painel|fundos?|tampos?|gavetas?|frentes?|reguas?|filetes?|travessas?|rodapes?)\b/;

const fmt = (value, digits = 1) => (Number.isFinite(Number(value)) ? Number(value).toLocaleString('pt-BR', { maximumFractionDigits: digits }) : '—');
const cellText = (value) => String(value ?? '—').replace(/\|/g, '/').replace(/\s+/g, ' ').trim() || '—';
function table(headers, rows, limit = 20) {
  if (!rows.length) return '';
  const lines = [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.slice(0, limit).map((row) => `| ${row.map(cellText).join(' | ')} |`)];
  return `${lines.join('\n')}${rows.length > limit ? `\n\n…e mais ${rows.length - limit}.` : ''}`;
}
const progressTone = (percent) => (percent >= 90 ? 'green' : percent >= 50 ? 'blue' : percent >= 20 ? 'amber' : 'slate');
const unavailable = (data) => `Não consegui ler esses dados agora${data?.erro ? ` (${String(data.erro).replace(/^[a-z_]+:\s*/, '')})` : ''}. Isso não significa zero; tente de novo em instantes ou abra a tela correspondente.`;
const minutesAgo = (iso, now) => { const time = Date.parse(iso || ''); return Number.isFinite(time) ? Math.max(0, Math.round((now.getTime() - time) / 60000)) : null; };
const ago = (minutes) => (minutes === null ? '' : minutes < 60 ? `há ${minutes} min` : minutes < 2880 ? `há ${fmt(minutes / 60, 0)} h` : `há ${fmt(minutes / 1440, 0)} dias`);

/** Códigos citados: lote/pedido/carga com rótulo e peças de 8 dígitos (zeros à esquerda preservados). */
export function codesIn(question) {
  const text = normalize(question);
  const found = { lote: '', pedido: '', carga: '', pecas: [] };
  for (const match of text.matchAll(/\b(lote(?:\s+geral)?|pedido|carga)\s*(?:n[º°.]\s*|n\s+|numero\s*)?[:#]?\s*([a-z0-9]+(?:[._/-][a-z0-9]+)*)/g)) {
    const key = match[1].startsWith('lote') ? 'lote' : match[1];
    if (/\d/.test(match[2]) && !/^\d{8}$/.test(match[2]) && !found[key]) found[key] = match[2];
  }
  found.pecas = [...new Set(String(question).match(/(?<![\d.,])\d{8}(?![\d.,])/g) || [])].slice(0, 20);
  return found;
}
// "no Corte", "na Embalagem": preposição certa para cada célula.
const MASCULINE = new Set(['Corte', 'Bordo', 'Almoxarifado']);
const atCell = (cell) => `${MASCULINE.has(cell) ? 'no' : cell === 'Capas Fechadas' ? 'nas' : 'na'} ${cell}`;
const plural = (count, one, many) => `${fmt(count, 0)} ${Number(count) === 1 ? one : many}`;
const cellIn = (text) => CELLS.find((cell) => new RegExp(`\\b${normalize(cell)}\\b`).test(text)) || '';
function periodIn(text) {
  if (/\bontem\b/.test(text)) return { ontem: true, rotulo: 'ontem' };
  const days = text.match(/\bultim[oa]s?\s+(\d{1,2})\s+dias?\b/);
  if (days) { const n = Math.min(31, Math.max(1, Number(days[1]))); return { dias: n, rotulo: `últimos ${n} dias` }; }
  if (/\bsemana\b/.test(text)) return { dias: 7, rotulo: 'últimos 7 dias' };
  if (/\b(mes|30 dias)\b/.test(text)) return { dias: 30, rotulo: 'últimos 30 dias' };
  return { dias: 1, rotulo: 'hoje' };
}

const TOPICS = [
  { id: 'etiquetas', test: (t, c) => /\b(etiquet\w*|reimprim\w*|reimpress\w*|refaz\w*|refazer|repor)\b/.test(t) && Boolean(c.lote || c.pedido || c.carga || c.pecas.length) },
  { id: 'peca', test: (t, c) => c.pecas.length > 0 },
  { id: 'busca_pecas', test: (t, c) => !c.pecas.length && (MEASURE.test(t) || PIECE_WORD.test(t)) && Boolean(pieceSearchText(t)) },
  { id: 'lotes', test: (t) => /\blotes\b|\blote (mais|menos)\b|\bqual (o )?lote\b/.test(t) },
  { id: 'reposicoes', test: (t) => /\breposic(ao|oes)\b/.test(t) && !/\b(feitas|concluid\w*|finalizad\w*|cancelad\w*|aprovad\w*)\b/.test(t) },
  { id: 'alertas', test: (t) => /\balertas?\b/.test(t) && !/\b(resolvid\w*|fechad\w*|configur\w*)\b/.test(t) },
  { id: 'composicao', test: (t, c) => Boolean(c.lote || c.pedido || c.carga) },
  { id: 'movimentacoes', test: (t) => /\b(bipag\w*|bipou|bipad\w*|bipe|coleta|leituras?|movimentac\w*|apontament\w*)\b/.test(t) && /\b(ultim\w*|recente\w*|agora|parad\w*|por ultimo|ha pouco|funcionando|rodando)\b/.test(t) },
  { id: 'producao', test: (t) => /\b(produc\w*|produz\w*|produtividade|metas?|atingiment\w*|paradas?|parou|nao conformidade\w*|refugo)\b/.test(t) },
];
// Assunto que só filtra outro (o código do lote numa pergunta de reposições, a busca
// de uma peça já citada por código): não conta como segundo assunto.
const SUBSUMED = { composicao: ['etiquetas', 'peca', 'busca_pecas', 'reposicoes', 'alertas'], peca: ['etiquetas'], producao: ['movimentacoes'], lotes: ['composicao'] };

/**
 * Decide se a pergunta tem resposta direta das buscas. Retorna { id, ids, ... } ou null.
 * mode "first": só buscas claras (um assunto, sem análise, sem mês/período nomeado).
 * mode "fallback": a IA não está disponível; responde até dois assuntos reconhecidos.
 */
export function matchRecipe(question, { mode = 'first' } = {}) {
  const text = normalize(question);
  if (!text || text.length > 400 || CONCEPT.test(text) || WRITE.test(text)) return null;
  const codes = codesIn(question);
  const matched = TOPICS.filter((topic) => topic.test(text, codes)).map((topic) => topic.id);
  const ids = matched.filter((id) => !(SUBSUMED[id] || []).some((other) => matched.includes(other)));
  if (!ids.length) return null;
  if (mode === 'first') {
    if (DEEP.test(text) || MONTHS.test(text) || /\b(passad\w*|anterior)\b/.test(text)) return null;
    // Mesmo critério de análise do roteamento ("mais atrasado", "termina primeiro"), exceto "o que falta", que a busca responde.
    if (asksForAnalysis(question) && !/\b(o que|quanto|quantas? pecas?) (ainda )?falta/.test(text)) return null;
    // Mais de um assunto independente na mesma pergunta pede cruzamento: agente.
    if (ids.length > 1) return null;
  }
  return { id: ids[0], ids: ids.slice(0, mode === 'first' ? 1 : 2), codes, cell: cellIn(text), period: periodIn(text), text };
}

/**
 * Quem responde a pergunta: receita sem IA, atalho da Consulta ou agente.
 * Pedido de desenho/3D/roteiro com código vai à receita da peça (que traz o botão do
 * desenho) mesmo quando o atalho da Consulta também atenderia.
 */
export function planRoute(question, history = [], { sectorReady = false, ai = false } = {}) {
  const agentFirst = sectorReady && ai && routeToAgent(question, history);
  const drawing = /\b(desenho|3d|roteiro)\b/.test(normalize(question));
  // Sem o motor de IA, toda busca reconhecida é respondida pelas receitas.
  const recipe = !sectorReady ? null : !ai ? matchRecipe(question, { mode: 'fallback' })
    : agentFirst || drawing ? matchRecipe(question, { mode: 'first' }) : null;
  if (recipe) return { kind: 'recipe', recipe };
  if (!agentFirst) { const consultation = consultationIntentFromHistory(question, history); if (consultation) return { kind: 'consultation', consultation }; }
  return { kind: 'agent' };
}

// ---------------------------------------------------------------------------
// Montagem das respostas
// ---------------------------------------------------------------------------
async function lots(recipe, run) {
  const data = await run('listar_lotes_em_andamento', {});
  if (data?.erro) return { content: unavailable(data) };
  const rows = Array.isArray(data?.lotes) ? data.lotes : [];
  if (!rows.length) return { content: 'Não há lotes gerais em andamento neste setor agora.' };
  const ahead = /\b(adiantad\w*|quase pront\w*|termina\w* primeiro|perto de acabar|mais avancad\w*)\b/.test(recipe.text);
  const known = rows.filter((row) => Number.isFinite(Number(row.percentual)));
  const sorted = [...rows].sort((a, b) => (Number(a.percentual ?? (ahead ? -1 : 101)) - Number(b.percentual ?? (ahead ? -1 : 101))) * (ahead ? -1 : 1));
  const lead = known.length ? sorted.find((row) => Number.isFinite(Number(row.percentual))) : null;
  const intro = `🏭 **${rows.length} ${rows.length === 1 ? 'lote geral em andamento' : 'lotes gerais em andamento'}** neste setor.`
    + (lead ? ` ${ahead ? 'O mais adiantado' : 'O menos adiantado'} é o **lote ${lead.lote}** (${fmt(lead.percentual)}% concluído, ${fmt(lead.pendentes, 0)} peças pendentes).` : '');
  const body = table(['Lote', 'Peças', 'Concluídas', 'Pendentes', 'Progresso', 'Faltantes no CSV', 'Criado em'],
    sorted.map((row) => [row.lote, fmt(row.pecas_total, 0), fmt(row.concluidas, 0), fmt(row.pendentes, 0), Number.isFinite(Number(row.percentual)) ? `${fmt(row.percentual)}%` : '—', fmt(row.faltantes_documentadas, 0), row.criado_em_brasilia || '—']));
  const charts = known.length ? [{ type: 'progress', title: '🏭 Progresso dos lotes', unit: '%',
    items: sorted.filter((row) => Number.isFinite(Number(row.percentual))).slice(0, 12).map((row) => ({ label: `Lote ${row.lote}`, value: Number(row.percentual), tone: progressTone(Number(row.percentual)) })) }] : [];
  return { content: [intro, body, data.aviso ? `⚠️ ${data.aviso}` : 'Pergunte "o que falta no lote X" para ver os pedidos e as etapas de um lote.'].filter(Boolean).join('\n\n'), charts };
}

async function movements(recipe, run, now) {
  const data = await run('ultimas_movimentacoes', { celula: recipe.cell, quantidade: 10 });
  if (data?.erro) return { content: unavailable(data) };
  const scans = Array.isArray(data?.ultimas_bipagens?.linhas) ? data.ultimas_bipagens.linhas : [];
  const entries = Array.isArray(data?.ultimos_apontamentos) ? data.ultimos_apontamentos : [];
  const where = recipe.cell ? ` ${atCell(recipe.cell)}` : '';
  const parts = [];
  if (scans.length) {
    const last = scans[0]; const minutes = minutesAgo(last.created_at, now);
    const stopped = /\bparad\w*|funcionando|rodando\b/.test(recipe.text);
    parts.push(`🕒 Última bipagem${where}: **${last.created_at_brasilia || '—'}** (${ago(minutes)})${last.cell_name && !recipe.cell ? ` ${atCell(last.cell_name).split(' ')[0]} **${last.cell_name}**` : ''}${last.operator_name_snapshot ? `, por ${last.operator_name_snapshot}` : ''}.`
      + (stopped ? (minutes !== null && minutes > 30 ? ` ⚠️ Sem novas leituras ${ago(minutes)}: confira se a coleta${where} está parada.` : ' ✅ A coleta está registrando leituras.') : ''));
    parts.push(table(['Quando', 'Célula', 'Operador', 'Peça', 'Lote', 'Pedido', 'Resultado'],
      scans.map((row) => [row.created_at_brasilia, row.cell_name, row.operator_name_snapshot, row.piece_code, row.general_lot_code || row.lot_code, row.order_number, row.result_status || row.status])));
  } else if (data?.ultimas_bipagens?.erro) parts.push(unavailable(data.ultimas_bipagens));
  else parts.push(`Nenhuma bipagem${where} nos últimos ${data?.ultimas_bipagens?.janela_dias || 45} dias neste setor.`);
  if (entries.length) {
    parts.push('**Últimos apontamentos de produção**');
    parts.push(table(['Quando', 'Célula', 'Quantidade', 'Unidade', 'Origem'],
      entries.map((row) => [row.created_at_brasilia, row.cell, fmt(row.realized_quantity ?? row.produced), metricUnit(row), row.is_manual ? 'manual' : 'coleta']), 10));
  }
  return { content: parts.filter(Boolean).join('\n\n') };
}

const UNIT_LABEL = { 'peças': 'peças', metros: 'm', chapas: 'chapas', capas: 'capas' };
async function production(recipe, run) {
  const data = await run('consultar_producao', { ...(recipe.period.ontem ? { ontem: true } : { dias: recipe.period.dias }), ...(recipe.cell ? { celula: recipe.cell } : {}) });
  if (data?.erro || !data?.range) return { content: unavailable(data) };
  const range = data.range.startDate === data.range.endDate ? data.range.startDate.split('-').reverse().join('/')
    : `${data.range.startDate.split('-').reverse().join('/')} a ${data.range.endDate.split('-').reverse().join('/')}`;
  const cells = (data.byCell || []).filter((row) => row.recordedProduction > 0 || row.target > 0)
    .sort((a, b) => String(a.unit).localeCompare(String(b.unit)) || b.recordedProduction - a.recordedProduction);
  const parts = [`📊 **Produção registrada — ${range}**${recipe.cell ? ` · ${recipe.cell}` : ''}${data.sector ? ` (setor ${data.sector})` : ''}.`];
  if (!cells.length) parts.push('Nenhum apontamento de produção nem meta no período, nas células do seu acesso.');
  else {
    const units = [...new Set(cells.map((row) => row.unit))];
    parts[0] += units.length > 1 ? ' Cada célula mede numa unidade (peças, metros, chapas): os totais não se somam.' : '';
    parts.push(table(['Célula', 'Produção', 'Unidade', 'Meta', 'Atingimento', 'Refugo'],
      cells.map((row) => [row.cell, fmt(row.recordedProduction), row.unit, row.target == null ? '—' : fmt(row.target), row.attainmentPercent == null ? '—' : `${fmt(row.attainmentPercent)}%`, row.recordedScrap ? fmt(row.recordedScrap) : '—'])));
  }
  const stops = (data.stops || []).slice(0, 5);
  if (stops.length) parts.push(`⏱️ **Paradas registradas**\n\n${table(['Célula', 'Motivo', 'Minutos', 'Registros'], stops.map((row) => [row.cell, row.reason, fmt(row.recordedMinutes, 0), row.records]))}`);
  const quality = (data.quality || []).slice(0, 5);
  if (quality.length) parts.push(`🔎 **Não conformidades**\n\n${table(['Célula', 'Defeito', 'Ocorrências', 'Quantidade', 'Abertas'], quality.map((row) => [row.cell, row.defect, row.occurrences, fmt(row.affectedQuantity), row.open]))}`);
  else if (/\b(nao conformidade|refugo|qualidade)\b/.test(recipe.text)) parts.push('🔎 Nenhuma não conformidade registrada no período.');
  if (!stops.length && /\b(parad\w*|parou)\b/.test(recipe.text)) parts.push('⏱️ Nenhuma parada registrada no período.');
  const partial = Object.values(data.coverage || {}).some((item) => item && item.complete === false);
  if (partial) parts.push('⚠️ Leitura parcial de alguma fonte: os totais podem estar incompletos (não representam zero).');
  if ((data.warnings || []).some((warning) => /divergentes/.test(warning))) parts.push('⚠️ Há metas duplicadas com valores diferentes: o atingimento dessas células não foi calculado.');
  const main = cells.length ? Object.entries(cells.reduce((acc, row) => ({ ...acc, [row.unit]: (acc[row.unit] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1])[0][0] : '';
  const charts = cells.filter((row) => row.unit === main && row.recordedProduction > 0).length > 1 ? [{ type: 'bars', title: `📊 Produção por célula (${main})`, unit: UNIT_LABEL[main] || main,
    items: cells.filter((row) => row.unit === main && row.recordedProduction > 0).slice(0, 12).map((row) => ({ label: row.cell, value: row.recordedProduction, ...(row.attainmentPercent != null ? { hint: `${fmt(row.attainmentPercent)}% da meta`, tone: row.attainmentPercent >= 100 ? 'green' : row.attainmentPercent >= 80 ? 'blue' : 'amber' } : {}) })) }] : [];
  return { content: parts.join('\n\n'), charts };
}

async function composition(recipe, run) {
  const { lote, pedido, carga } = recipe.codes;
  // O andamento oficial do lote geral (mesmo número da Consulta) completa a resposta
  // e responde sozinho quando os pedidos do lote ainda não estão cruzados.
  const [data, ongoing] = await Promise.all([run('cruzar_lote_pedido_carga', { ...(lote ? { lote } : {}), ...(pedido ? { pedido } : {}), ...(carga ? { carga } : {}) }),
    lote && !pedido && !carga ? run('listar_lotes_em_andamento', {}) : null]);
  const lotRow = (Array.isArray(ongoing?.lotes) ? ongoing.lotes : []).find((row) => String(row.lote) === lote);
  const lotLine = lotRow ? `🏭 Andamento do lote ${lote}: **${Number.isFinite(Number(lotRow.percentual)) ? `${fmt(lotRow.percentual)}% concluído` : 'sem percentual'}** — ${fmt(lotRow.pecas_total, 0)} peças, ${fmt(lotRow.concluidas, 0)} concluídas, ${fmt(lotRow.pendentes, 0)} pendentes${lotRow.faltantes_documentadas ? `, ${fmt(lotRow.faltantes_documentadas, 0)} faltantes no CSV` : ''}.` : '';
  if (data?.erro && !lotLine) return { content: unavailable(data) };
  const label = [carga && `carga ${carga}`, pedido && `pedido ${pedido}`, lote && `lote ${lote}`].filter(Boolean).join(' · ');
  if (data?.erro || !data?.encontrado) {
    if (lotLine) return { content: `${lotLine}

Os pedidos deste lote ainda não aparecem cruzados com as peças e cargas; abra o lote na Consulta de Lotes e Pedidos para o detalhe.`,
      charts: Number.isFinite(Number(lotRow.percentual)) ? [{ type: 'progress', title: `🏭 Lote ${lote}`, unit: '%', items: [{ label: `Lote ${lote}`, value: Number(lotRow.percentual), tone: progressTone(Number(lotRow.percentual)) }] }] : [] };
    return { content: `Não encontrei ${label} neste setor. ${data?.motivo || ''} Confira o número ou abra a Consulta de Lotes e Pedidos.`.trim() };
  }
  const total = data.totais || {};
  const done = total.pecas && total.faltando === 0;
  const stages = {};
  for (const order of data.pedidos || []) for (const [stage, count] of Object.entries(order.faltando_por_etapa || {})) stages[stage] = (stages[stage] || 0) + count;
  const parts = [`🧾 **${label.charAt(0).toUpperCase()}${label.slice(1)}**: ${fmt(total.pedidos, 0)} ${total.pedidos === 1 ? 'pedido' : 'pedidos'}, ${fmt(total.pecas, 0)} peças — `
    + (done ? '✅ **todas concluídas**.' : `**${fmt(total.faltando, 0)} faltando**, ${fmt(total.concluidas, 0)} concluídas`
      + `${total.bloqueadas ? `, ⚠️ ${plural(total.bloqueadas, 'bloqueada', 'bloqueadas')}` : ''}${total.reposicoes ? `, ${plural(total.reposicoes, 'peça de reposição', 'peças de reposição')}` : ''}.`)];
  if (lotLine) parts.push(lotLine);
  if (Object.keys(stages).length) parts.push(`**Faltando por etapa:** ${Object.entries(stages).sort((a, b) => b[1] - a[1]).map(([stage, count]) => `${stage} ${fmt(count, 0)}`).join(' · ')}`);
  parts.push(table(['Pedido', 'Lote geral', 'Cliente', 'Cargas', 'Peças', 'Concluídas', 'Faltando', 'Etapas pendentes', 'Bloqueadas'],
    (data.pedidos || []).map((row) => [row.pedido, row.lote_geral, row.cliente, (row.cargas || []).join(', '), fmt(row.pecas, 0), fmt(row.concluidas, 0), fmt(row.faltando, 0),
      Object.entries(row.faltando_por_etapa || {}).map(([stage, count]) => `${stage} ${count}`).join(', ') || '—', fmt(row.bloqueadas, 0)])));
  if (data.pedidos_omitidos) parts.push(`…e mais ${data.pedidos_omitidos} pedidos.`);
  if (data.aviso) parts.push(`⚠️ ${data.aviso}`);
  parts.push('Os botões para abrir o lote e a carga na consulta estão abaixo.');
  const charts = Object.keys(stages).length > 1 ? [{ type: 'bars', title: '🛠️ Peças faltando por etapa', unit: 'peças',
    items: Object.entries(stages).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([stage, count]) => ({ label: stage, value: count, tone: 'amber' })) }] : [];
  return { content: parts.join('\n\n'), charts };
}

async function replacements(recipe, run) {
  const { lote, pedido } = recipe.codes;
  const filters = [{ coluna: 'status', operador: 'neq', valor: 'completed' }, { coluna: 'status', operador: 'neq', valor: 'cancelled' },
    ...(lote ? [{ coluna: 'general_lot_code', operador: 'eq', valor: lote }] : []), ...(pedido ? [{ coluna: 'order_number', operador: 'eq', valor: pedido }] : [])];
  const [byReason, byCell] = await Promise.all([run('agrupar_dados', { tabela: 'replacement_orders', agrupar_por: ['reason'], filtros: filters }),
    run('agrupar_dados', { tabela: 'replacement_orders', agrupar_por: ['origin_cell_name'], filtros: filters })]);
  if (byReason?.erro) return { content: unavailable(byReason) };
  const total = byReason.total_que_atende_aos_filtros ?? byReason.registros_lidos;
  const scope = [lote && `do lote ${lote}`, pedido && `do pedido ${pedido}`].filter(Boolean).join(' ');
  if (!total) return { content: `✅ Nenhuma reposição em aberto${scope ? ` ${scope}` : ''} neste setor.` };
  const parts = [`🔁 **${fmt(total, 0)} ${total === 1 ? 'reposição em aberto' : 'reposições em aberto'}**${scope ? ` ${scope}` : ''} (ainda não concluídas nem canceladas).`,
    `**Por motivo**\n\n${table(['Motivo', 'Reposições'], byReason.grupos.map((row) => [row.reason || 'Sem motivo', fmt(row.registros, 0)]), 12)}`];
  if (/\blotes\b/.test(recipe.text) && !lote) {
    const byLot = await run('agrupar_dados', { tabela: 'replacement_orders', agrupar_por: ['general_lot_code'], filtros: filters });
    if (!byLot?.erro && byLot?.grupos?.length) parts.push(`**Por lote geral**\n\n${table(['Lote', 'Reposições'], byLot.grupos.map((row) => [row.general_lot_code || 'Sem lote', fmt(row.registros, 0)]), 15)}`);
  }
  if (!byCell?.erro && byCell?.grupos?.length) parts.push(`**Por célula de origem**\n\n${table(['Célula', 'Reposições'], byCell.grupos.map((row) => [row.origin_cell_name || 'Não informada', fmt(row.registros, 0)]), 12)}`);
  if (byReason.aviso) parts.push(`⚠️ ${byReason.aviso}`);
  parts.push('Para acompanhar ou concluir, abra a tela de Reposição.');
  const charts = byReason.grupos.length > 1 ? [{ type: 'bars', title: '🔁 Reposições abertas por motivo', unit: 'reposições',
    items: byReason.grupos.slice(0, 12).map((row) => ({ label: row.reason || 'Sem motivo', value: row.registros, tone: 'amber' })) }] : [];
  return { content: parts.join('\n\n'), charts };
}

async function alerts(recipe, run) {
  const open = [{ coluna: 'resolved', operador: 'is', valor: 'false' }, ...(recipe.cell ? [{ coluna: 'cell', operador: 'eq', valor: recipe.cell }] : [])];
  const [groups, latest] = await Promise.all([run('agrupar_dados', { tabela: 'alert_logs', agrupar_por: ['severity', 'cell'], filtros: open }),
    run('consultar_dados', { tabela: 'alert_logs', colunas: ['message', 'severity', 'cell', 'occurrence_count', 'last_detected_at'], filtros: open, ordenar: 'last_detected_at.desc', limite: 10 })]);
  if (groups?.erro) return { content: unavailable(groups) };
  const total = groups.total_que_atende_aos_filtros ?? groups.registros_lidos;
  const where = recipe.cell ? ` ${atCell(recipe.cell)}` : '';
  if (!total) return { content: `✅ Nenhum alerta MES aberto${where} neste setor.` };
  const bySeverity = {};
  for (const row of groups.grupos) bySeverity[row.severity] = (bySeverity[row.severity] || 0) + row.registros;
  const parts = [`🚨 **${fmt(total, 0)} ${total === 1 ? 'alerta MES aberto' : 'alertas MES abertos'}**${where}: ${Object.entries(bySeverity).sort((a, b) => b[1] - a[1]).map(([severity, count]) => `${fmt(count, 0)} ${SEVERITY[severity] || severity}`).join(', ')}.`,
    `**Por célula e severidade**\n\n${table(['Célula', 'Severidade', 'Alertas'], groups.grupos.map((row) => [row.cell || 'Sem célula', SEVERITY[row.severity] || row.severity, fmt(row.registros, 0)]), 15)}`];
  if (!latest?.erro && latest?.linhas?.length) parts.push(`**Mais recentes**\n\n${table(['Última detecção', 'Severidade', 'Célula', 'Alerta', 'Vezes'], latest.linhas.map((row) => [row.last_detected_at_brasilia || '—', SEVERITY[row.severity] || row.severity, row.cell, String(row.message || '').slice(0, 90), fmt(row.occurrence_count, 0)]), 10)}`);
  if (groups.aviso) parts.push(`⚠️ ${groups.aviso}`);
  parts.push('Para tratar os alertas, abra o painel MES.');
  return { content: parts.join('\n\n') };
}

async function labels(recipe, run) {
  const { lote, pedido, carga, pecas } = recipe.codes;
  const missingOnly = /\b(faltant\w*|pendent\w*|que falta\w*)\b/.test(recipe.text);
  const data = await run('preparar_etiquetas', { ...(lote ? { lote } : {}), ...(pedido ? { pedido } : {}), ...(carga ? { carga } : {}), ...(pecas.length ? { pecas } : {}), ...(missingOnly ? { somente_faltantes: true } : {}) });
  if (data?.erro) return { content: unavailable(data) };
  if (!data?.preparado) return { content: `Não encontrei ${[carga && `a carga ${carga}`, pedido && `o pedido ${pedido}`, lote && `o lote ${lote}`, pecas.length && `a(s) peça(s) ${pecas.join(', ')}`].filter(Boolean).join(', ')} neste setor. Confira o número.` };
  const repair = /\b(refaz\w*|repor|reposic\w*)\b/.test(recipe.text);
  return { content: `🏷️ Preparei ${data.botoes.length === 1 ? 'o botão' : 'os botões'} abaixo (${data.botoes.join('; ')}). Nele você escolhe as peças${missingOnly ? ' (já filtradas nas faltantes)' : ''}, imprime ou baixa as etiquetas${repair ? ' e confirma a reposição (refazer a peça), se tiver permissão' : ' e, se precisar, pede a reposição'}. Nada foi gravado até você confirmar.` };
}

async function piece(recipe, run) {
  const codes = recipe.codes.pecas.slice(0, 3);
  const parts = [];
  for (const codigo of codes) {
    const data = await run('abrir_peca', { codigo });
    if (data?.erro) parts.push(`Peça ${codigo}: ${unavailable(data)}`);
    else if (!data?.encontradas) parts.push(`Não encontrei a peça **${codigo}** neste setor. Confira o código (8 dígitos, com os zeros à esquerda) ou busque pelo lote/pedido.`);
    else parts.push(...data.pecas);
  }
  if (parts.some((part) => part.startsWith('🧱'))) parts.push('O botão com o desenho, a visão 3D, o roteiro e a posição no processo está abaixo.');
  return { content: parts.join('\n\n') };
}

async function pieceSearch(recipe, run) {
  const texto = pieceSearchText(recipe.text) || recipe.text.slice(0, 120);
  const data = await run('buscar_pecas', { texto });
  if (data?.erro) return { content: unavailable(data) };
  if (!data?.encontradas) return { content: `Não encontrei peças para "${texto}" neste setor. Tente com o código de 8 dígitos, o pedido ou o lote, ou com outra descrição/medida (ex.: lateral 700x550).` };
  return { content: [`🔎 **${data.encontradas}${data.ha_mais ? '+' : ''} ${data.encontradas === 1 ? 'peça encontrada' : 'peças encontradas'}** para "${texto}":`, ...data.pecas,
    data.ha_mais ? 'Há mais resultados: refine com o lote, o pedido ou a medida completa, ou abra a Consulta de Lotes e Pedidos.' : ''].filter(Boolean).join('\n\n') };
}

const BUILDERS = { busca_pecas: pieceSearch, lotes: lots, movimentacoes: movements, producao: production, composicao: composition, reposicoes: replacements, alertas: alerts, etiquetas: labels, peca: piece };

/** Executa a receita com as ferramentas do agente (mesmo ctx) e devolve { content, charts, steps }. */
export async function answerWithRecipe(recipe, ctx) {
  const run = (name, args) => toolData(name, args, ctx);
  const outs = [];
  for (const id of recipe.ids || [recipe.id]) outs.push(await BUILDERS[id](recipe, run, ctx.now || new Date()));
  return { content: outs.map((out) => out.content).join('\n\n---\n\n'), charts: outs.flatMap((out) => out.charts || []).slice(0, 3) };
}

/** Lista curta do que funciona sem IA (para a mensagem de cota esgotada). */
export const RECIPE_HINTS = 'Sem IA, continuam funcionando: lotes em andamento; busca de peças por descrição e medida (ex.: lateral 700x550 no lote X); última bipagem ou coleta parada; produção de hoje, ontem ou dos últimos N dias (por célula); o que falta na carga, pedido ou lote X; reposições e alertas abertos; onde está ou o desenho da peça 00012345; etiquetas do lote, pedido ou carga.';
