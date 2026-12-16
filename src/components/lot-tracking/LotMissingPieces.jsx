import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, ArrowUpRight, Ban, Check, Clock, Download, Eye, History, Link2, PackageSearch, Printer,
  RotateCcw, Repeat2, ScanBarcode, XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { CONSULTATION_EXCLUDED_STATUSES, canonicalStep, consultationProgress } from '@/lib/orderConsultationModel.mjs';
import { pieceMachiningText } from '@/lib/pieceMachining.mjs';
import {
  formatDateTime, formatDuration, readingOperatorName, readingPlace, readingResultLabel,
  replacementOrderStatusLabel, stageLabel as translatedStage,
} from '@/lib/lotIntegrityLabels';
import { physicalTraceabilityCode, stripReplacementSuffix } from '@/lib/pieceTraceability.mjs';

const PAGE_SIZE = 20;
export const STALLED_WARNING_MS = 8 * 60 * 60 * 1000;
export const STALLED_CRITICAL_MS = 24 * 60 * 60 * 1000;
const EXCLUDED = new Set(CONSULTATION_EXCLUDED_STATUSES);
const REJECTED = new Set(['rejected', 'reproved', 'reprovada', 'reprovado']);
const OPEN_REWORK = new Set(['pending', 'in_progress']);
const OPEN_REPLACEMENT = new Set(['requested', 'in_production']);
const CLOSED_REPLACEMENT_ORDER = new Set(['cancelled', 'Cancelada']);
const CANCELLED = new Set(['cancelled', 'canceled', 'cancelado', 'cancelada']);
const STAGE_ORDER = ['cut', 'edge', 'drill', 'cnc', 'maranello', 'joinery', 'separation', 'packaging', 'shipping'];
const number = value => Number(value || 0).toLocaleString('pt-BR');
const time = value => { const parsed = new Date(value).getTime(); return Number.isFinite(parsed) ? parsed : null; };

export const MISSING_SITUATIONS = {
  rejected: { label: 'Reprovada', tone: 'rose', icon: XCircle },
  blocked: { label: 'Bloqueada', tone: 'rose', icon: Ban },
  rework: { label: 'Em retrabalho', tone: 'violet', icon: RotateCcw },
  replacement: { label: 'Em reposição', tone: 'cyan', icon: Repeat2 },
  pending: { label: 'Pendente', tone: 'amber', icon: AlertTriangle },
  unknown: { label: 'Roteiro a revisar', tone: 'slate', icon: AlertTriangle },
};
const FILTER_ORDER = ['pending', 'rejected', 'blocked', 'rework', 'replacement', 'unknown'];

const stageName = (step, labels) => (step && labels[step]) || translatedStage(step);

// Mesma leitura de roteiro da Consulta de Pedido: etapas exigidas × etapas concluídas da peça.
export function describeMissingPiece(piece) {
  const status = String(piece?.status || '').trim().toLowerCase();
  if (!piece?.id || EXCLUDED.has(status)) return null;
  const progress = consultationProgress(piece);
  const current = canonicalStep(piece.current_stage) || null;
  const kind = REJECTED.has(status) ? 'rejected'
    : piece.is_blocked === true ? 'blocked'
      : status.startsWith('rework') || OPEN_REWORK.has(piece.rework_status) ? 'rework'
        : status.startsWith('replacement') || OPEN_REPLACEMENT.has(piece.replacement_status)
          || (piece.is_replacement === true && progress.state === 'pending') ? 'replacement'
          : progress.state === 'pending' ? 'pending'
            : progress.state === 'unknown' ? 'unknown' : null;
  if (!kind) return null;
  // Reprovação e bloqueio acontecem na etapa em que a peça está; a pendência, na próxima etapa não concluída.
  const issueStep = ['rejected', 'blocked'].includes(kind) ? current || progress.pending_steps[0] || null : null;
  const nextStep = progress.pending_steps[0] || null;
  return { piece, kind, progress, current, issueStep, nextStep, focusStep: issueStep || nextStep || current };
}

// Liberar uma reposição cria um segundo registro para a mesma peça física. A original que já tem
// peça de reposição viva (não cancelada) é representada por ela: a peça conta e aparece uma única vez.
export function supersededOriginalIds(pieces = []) {
  const ids = new Set();
  for (const piece of pieces) {
    if (piece?.is_replacement !== true || !piece.original_piece_id || piece.original_piece_id === piece.id) continue;
    if (!CANCELLED.has(String(piece.status || '').trim().toLowerCase())) ids.add(piece.original_piece_id);
  }
  return ids;
}

// Sobe o vínculo da reposição até a peça original: é dela a rastreabilidade que identifica a peça física.
function lineageOf(piece, byId) {
  const ancestors = [];
  const seen = new Set([piece.id]);
  let current = piece;
  while (current?.is_replacement && current.original_piece_id && !seen.has(current.original_piece_id)) {
    current = byId.get(current.original_piece_id);
    if (!current) break;
    seen.add(current.id);
    ancestors.push(current);
  }
  return ancestors;
}

// Acrescenta à peça faltante o que a rastreabilidade sabe dela: leituras, tempo parado e reposição.
export function enrichMissingPieces({ pieces = [], readings = [], replacements = [], now = Date.now() }) {
  const byId = new Map(pieces.map(piece => [piece.id, piece]));
  const superseded = supersededOriginalIds(pieces);
  const readingsByPiece = new Map();
  for (const reading of readings) {
    if (!reading?.piece_id) continue;
    const list = readingsByPiece.get(reading.piece_id) || [];
    list.push(reading);
    readingsByPiece.set(reading.piece_id, list);
  }
  for (const list of readingsByPiece.values()) list.sort((a, b) => (time(a.created_at) || 0) - (time(b.created_at) || 0));
  const ordersByOriginal = new Map();
  const ordersByReplacement = new Map();
  const latest = (map, key, order) => {
    const previous = map.get(key);
    if (!previous || (time(order.created_at) || 0) > (time(previous.created_at) || 0)) map.set(key, order);
  };
  for (const order of replacements) {
    if (!order?.original_piece_id || CLOSED_REPLACEMENT_ORDER.has(order.status)) continue;
    latest(ordersByOriginal, order.original_piece_id, order);
    if (order.replacement_piece_id) latest(ordersByReplacement, order.replacement_piece_id, order);
  }
  return pieces.filter(piece => !superseded.has(piece?.id)).map(describeMissingPiece).filter(Boolean).map(item => {
    const ancestors = lineageOf(item.piece, byId);
    const originalPiece = ancestors[ancestors.length - 1] || null;
    const own = readingsByPiece.get(item.piece.id) || [];
    // O histórico acompanha a peça física: leituras da original e da reposição, em ordem.
    const history = ancestors.length
      ? [...ancestors.flatMap(piece => readingsByPiece.get(piece.id) || []), ...own].sort((a, b) => (time(a.created_at) || 0) - (time(b.created_at) || 0))
      : own;
    // Tempo parado e última leitura são do registro em produção.
    const last = own[own.length - 1] || null;
    const lastAt = time(last?.created_at) ?? time(item.piece.updated_at);
    const idleMs = lastAt === null ? null : Math.max(0, now - lastAt);
    const rejection = [...history].reverse().find(reading => String(reading.status || '').toLowerCase() === 'rejected') || null;
    const replacementOrder = ordersByOriginal.get(item.piece.id) || ordersByReplacement.get(item.piece.id) || null;
    const replacementPiece = replacementOrder?.replacement_piece_id && replacementOrder.replacement_piece_id !== item.piece.id
      ? byId.get(replacementOrder.replacement_piece_id) || null : null;
    return {
      ...item, history, last, idleMs,
      aging: idleMs === null ? null : idleMs >= STALLED_CRITICAL_MS ? 'critical' : idleMs >= STALLED_WARNING_MS ? 'warning' : null,
      rejection, replacementOrder, replacementPiece, originalPiece,
    };
  });
}

function whereText(item, labels) {
  const { kind, issueStep, nextStep, current } = item;
  if (kind === 'rejected') return `Reprovada em ${stageName(issueStep, labels)}`;
  if (kind === 'blocked') return `Bloqueada em ${stageName(issueStep, labels)}`;
  if (kind === 'unknown') return current ? `Está em ${stageName(current, labels)}` : 'Sem roteiro definido';
  if (nextStep) return `Falta ${stageName(nextStep, labels)}`;
  return current ? `Está em ${stageName(current, labels)}` : 'Etapa não informada';
}
// A reposição mostra o código físico original; o sufixo interno .REP. não aparece.
const pieceCode = piece => physicalTraceabilityCode(piece) || stripReplacementSuffix(piece?.piece_uid) || 'Sem código';
// A peça é identificada pela rastreabilidade original, mesmo quando quem está em produção é a reposição.
const tracePiece = item => item.originalPiece || item.piece;
const replacementText = item => [
  item.replacementOrder ? `${item.replacementOrder.replacement_code || 'Ordem'} · ${replacementOrderStatusLabel(item.replacementOrder.status)}` : '',
  item.originalPiece ? `peça ${pieceCode(item.piece)}` : '',
].filter(Boolean).join(' · ');

function RouteSteps({ item, labels }) {
  const { progress, issueStep } = item;
  if (!progress.required_steps.length) return <span className="lot-missing-muted">Roteiro não definido</span>;
  return <span className="lot-missing-route" role="list" aria-label="Roteiro da peça">
    {progress.required_steps.map(step => {
      const done = !progress.pending_steps.includes(step);
      const state = step === issueStep ? 'issue' : done ? 'done' : step === item.nextStep ? 'next' : 'pending';
      const text = state === 'issue' ? 'com problema' : done ? 'concluída' : state === 'next' ? 'próxima' : 'pendente';
      return <span role="listitem" key={step} data-state={state} title={`${stageName(step, labels)}: ${text}`}>
        {state === 'done' && <Check aria-hidden="true" />}
        {state === 'issue' && <XCircle aria-hidden="true" />}
        <span>{stageName(step, labels)}</span>
        <span className="sr-only">: {text}</span>
      </span>;
    })}
  </span>;
}

function csvCell(value) {
  const text = String(value ?? '');
  return /[";\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
export function missingPiecesRows(items, labels = {}) {
  return items.map(item => ({
    codigo: pieceCode(tracePiece(item)),
    peca: item.piece.piece_name || '',
    situacao: MISSING_SITUATIONS[item.kind].label,
    onde: whereText(item, labels),
    etapas_pendentes: item.progress.pending_steps.map(step => stageName(step, labels)).join(', '),
    ultima_leitura: item.last ? `${stageName(canonicalStep(item.last.step_name), labels)} · ${formatDateTime(item.last.created_at)}` : '',
    operador: item.last ? readingOperatorName(item.last) : '',
    local: item.last ? readingPlace(item.last) : '',
    parada_ha: item.idleMs === null ? '' : formatDuration(item.idleMs),
    reposicao: replacementText(item),
  }));
}
const COLUMNS = [['codigo', 'Código'], ['peca', 'Peça'], ['situacao', 'Situação'], ['onde', 'Onde está'], ['etapas_pendentes', 'Etapas pendentes'],
  ['ultima_leitura', 'Última leitura'], ['operador', 'Operador'], ['local', 'Local'], ['parada_ha', 'Parada há'], ['reposicao', 'Reposição']];

function downloadCsv(rows, fileName) {
  const body = [COLUMNS.map(([, label]) => label), ...rows.map(row => COLUMNS.map(([key]) => row[key]))]
    .map(line => line.map(csvCell).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob([`﻿${body}`], { type: 'text/csv;charset=utf-8' }));
  const anchor = Object.assign(document.createElement('a'), { href: url, download: fileName });
  document.body.appendChild(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
function printRows(rows, title) {
  const frame = Object.assign(document.createElement('iframe'), { title: 'Impressão das peças faltantes' });
  Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
    body{font:11px/1.35 system-ui,sans-serif;margin:16px;color:#111}h1{font-size:15px;margin:0 0 4px}p{margin:0 0 10px;color:#555}
    table{width:100%;border-collapse:collapse}th,td{border:1px solid #ccc;padding:4px 6px;text-align:left;vertical-align:top}th{background:#f1f3f5}
    td:first-child{font-family:ui-monospace,monospace;font-weight:700}</style></head><body>
    <h1>${escapeHtml(title)}</h1><p>${rows.length} peça(s) · impresso em ${escapeHtml(new Date().toLocaleString('pt-BR'))}</p>
    <table><thead><tr>${COLUMNS.map(([, label]) => `<th>${escapeHtml(label)}</th>`).join('')}</tr></thead><tbody>
    ${rows.map(row => `<tr>${COLUMNS.map(([key]) => `<td>${escapeHtml(row[key])}</td>`).join('')}</tr>`).join('')}</tbody></table></body></html>`);
  doc.close();
  setTimeout(() => { frame.contentWindow?.focus(); frame.contentWindow?.print(); setTimeout(() => frame.remove(), 1000); }, 100);
}

function PieceHistory({ item, labels }) {
  if (!item.history.length) return <p className="lot-missing-muted lot-missing-history-empty">Nenhuma leitura registrada para esta peça.</p>;
  return <ol className="lot-missing-history" aria-label={`Histórico da peça ${pieceCode(tracePiece(item))}`}>
    {[...item.history].reverse().map(reading => {
      const rejected = String(reading.status || '').toLowerCase() === 'rejected';
      return <li key={reading.id} data-tone={rejected ? 'rose' : 'green'}>
        <span className="lot-missing-history-dot" aria-hidden="true" />
        <span className="lot-missing-history-when">{formatDateTime(reading.created_at)}</span>
        <strong>{stageName(canonicalStep(reading.step_name), labels)}</strong>
        <span className="lot-missing-history-result">{readingResultLabel(reading.status)}</span>
        <span>{readingOperatorName(reading)}{readingPlace(reading) ? ` · ${readingPlace(reading)}` : ''}</span>
        {reading.notes && <span className="lot-missing-muted">{reading.notes}</span>}
      </li>;
    })}
  </ol>;
}

export default function LotMissingPieces({
  pieces = [], loading = false, error = null, onRetry, onOpenPiece = null, stages = [],
  readings = [], readingsLoading = false, readingsError = null, replacements = [],
  replacementsKnown = true, replacementsError = null, readingsTruncated = false,
  onCopyLink = null, consultationHref = null, exportTitle = 'Peças faltantes', filterRequest = null,
}) {
  const [situation, setSituation] = useState('all');
  const [stage, setStage] = useState('all');
  const [stalledOnly, setStalledOnly] = useState(false);
  const [sort, setSort] = useState('idle');
  const [search, setSearch] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [openHistory, setOpenHistory] = useState(() => new Set());
  const [copied, setCopied] = useState('');
  const [scanFeedback, setScanFeedback] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const panelRef = useRef(null);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(timer); }, []);
  useEffect(() => {
    if (!filterRequest) return;
    setSituation(filterRequest.situation || 'all');
    setStage(filterRequest.stage || 'all');
    setStalledOnly(Boolean(filterRequest.stalledOnly));
    setSearch('');
    setVisibleCount(PAGE_SIZE);
    panelRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [filterRequest]);

  const labels = useMemo(() => Object.fromEntries((stages || []).filter(s => s?.stage_code).map(s => [canonicalStep(s.stage_code), s.stage_label])), [stages]);
  const items = useMemo(() => enrichMissingPieces({ pieces, readings, replacements, now }), [pieces, readings, replacements, now]);
  const superseded = useMemo(() => supersededOriginalIds(pieces), [pieces]);
  const counts = useMemo(() => items.reduce((acc, item) => ({ ...acc, [item.kind]: (acc[item.kind] || 0) + 1 }), {}), [items]);
  const stalledCount = items.filter(item => item.aging === 'critical').length;
  const stageCounts = useMemo(() => {
    const map = new Map();
    for (const item of items) if (item.focusStep) map.set(item.focusStep, (map.get(item.focusStep) || 0) + 1);
    return [...map.entries()].sort(([a], [b]) => STAGE_ORDER.indexOf(a) - STAGE_ORDER.indexOf(b));
  }, [items]);
  const term = search.trim().toLocaleLowerCase('pt-BR');
  const filtered = items.filter(item => (situation === 'all' || item.kind === situation)
    && (stage === 'all' || item.focusStep === stage)
    && (!stalledOnly || item.aging === 'critical')
    && (!term || [item.piece.traceability_code, item.piece.piece_uid, item.piece.piece_name, item.piece.piece_code, pieceMachiningText(item.piece),
      item.originalPiece?.traceability_code, item.originalPiece?.piece_uid]
      .some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(term))));
  const byCode = (a, b) => pieceCode(tracePiece(a)).localeCompare(pieceCode(tracePiece(b)), 'pt-BR', { numeric: true });
  const sorted = [...filtered].sort((a, b) => sort === 'code' ? byCode(a, b)
    : sort === 'stage' ? (STAGE_ORDER.indexOf(a.focusStep) - STAGE_ORDER.indexOf(b.focusStep)) || byCode(a, b)
      : (b.idleMs ?? -1) - (a.idleMs ?? -1));
  const visible = sorted.slice(0, visibleCount);
  const resetPage = () => setVisibleCount(PAGE_SIZE);
  const filtersActive = situation !== 'all' || stage !== 'all' || stalledOnly || Boolean(term);

  // Leitor de código de barras: digita o código e envia Enter. Abre a peça exata, faltante ou não.
  const handleScan = event => {
    if (event.key !== 'Enter') return;
    const code = search.trim().toLocaleLowerCase('pt-BR');
    if (!code) return;
    const match = pieces.find(piece => [piece.traceability_code, piece.piece_uid].some(value => String(value || '').toLocaleLowerCase('pt-BR') === code));
    if (!match) { setScanFeedback(`Nenhuma peça deste pedido tem o código ${search.trim()}.`); return; }
    const listed = items.find(item => item.piece.id === match.id || item.originalPiece?.id === match.id);
    setScanFeedback(listed ? '' : superseded.has(match.id)
      ? `A peça ${pieceCode(match)} foi reposta e a reposição já concluiu o roteiro.`
      : `A peça ${pieceCode(match)} já concluiu o roteiro.`);
    if (onOpenPiece) { event.preventDefault(); onOpenPiece(match.id); }
  };
  const toggleHistory = id => setOpenHistory(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const copyLink = async id => {
    try { await onCopyLink(id); setCopied(id); setTimeout(() => setCopied(value => value === id ? '' : value), 2000); }
    catch { setCopied(''); }
  };

  return <Card ref={panelRef} className="lot-missing space-y-4 p-5" aria-labelledby="lot-missing-title">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h5 id="lot-missing-title" className="flex items-center gap-2 text-sm font-extrabold text-foreground">
          <PackageSearch className="h-4 w-4 text-primary" aria-hidden="true" />
          Peças faltantes{!loading && !error ? ` (${number(items.length)})` : ''}
        </h5>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Cada peça que ainda não concluiu o roteiro: onde está, desde quando, quem leu por último e o que aconteceu se foi reprovada.
          A peça em reposição aparece uma única vez, com a rastreabilidade original.
        </p>
      </div>
      {!loading && !error && <div className="lot-missing-search">
        <ScanBarcode aria-hidden="true" />
        <Input aria-label="Bipar ou buscar peça do pedido" placeholder="Bipe ou busque a peça" value={search}
          onKeyDown={handleScan} onChange={event => { setSearch(event.target.value); setScanFeedback(''); resetPage(); }} />
      </div>}
    </div>
    {scanFeedback && <p role="status" className="lot-missing-scan-feedback">{scanFeedback}</p>}

    {error ? <div role="alert" className="space-y-2 text-sm text-destructive">
      <p>{error.message || 'Não foi possível carregar as peças deste pedido.'}</p>
      {onRetry && <Button variant="outline" size="sm" onClick={onRetry}>Tentar novamente</Button>}
    </div> : loading ? <p role="status" className="text-sm text-muted-foreground">Carregando peças do pedido…</p>
      : items.length === 0 ? <p className="lot-missing-done"><Check aria-hidden="true" />Nenhuma peça faltante: todas concluíram o roteiro.</p>
        : <>
          <div className="space-y-2">
            <div className="lot-missing-chips" role="group" aria-label="Filtrar por situação">
              <button type="button" aria-pressed={situation === 'all' && !stalledOnly} onClick={() => { setSituation('all'); setStalledOnly(false); resetPage(); }}>Todas <strong>{number(items.length)}</strong></button>
              {FILTER_ORDER.filter(kind => counts[kind]).map(kind => {
                const meta = MISSING_SITUATIONS[kind];
                return <button key={kind} type="button" data-tone={meta.tone} aria-pressed={situation === kind}
                  onClick={() => { setSituation(situation === kind ? 'all' : kind); resetPage(); }}>
                  <meta.icon aria-hidden="true" />{meta.label} <strong>{number(counts[kind])}</strong>
                </button>;
              })}
              {stalledCount > 0 && <button type="button" data-tone="rose" aria-pressed={stalledOnly} onClick={() => { setStalledOnly(value => !value); resetPage(); }}>
                <Clock aria-hidden="true" />Paradas há +24 h <strong>{number(stalledCount)}</strong>
              </button>}
            </div>
            {stageCounts.length > 1 && <div className="lot-missing-chips" role="group" aria-label="Filtrar por etapa">
              <span className="lot-missing-chips-label">Por etapa</span>
              {stageCounts.map(([step, count]) => <button key={step} type="button" aria-pressed={stage === step}
                onClick={() => { setStage(stage === step ? 'all' : step); resetPage(); }}>
                {stageName(step, labels)} <strong>{number(count)}</strong>
              </button>)}
            </div>}
          </div>

          <div className="lot-missing-toolbar">
            <label className="lot-missing-sort">Ordenar
              <select aria-label="Ordenar peças faltantes" value={sort} onChange={event => setSort(event.target.value)}>
                <option value="idle">Mais tempo parada</option>
                <option value="stage">Etapa do roteiro</option>
                <option value="code">Código</option>
              </select>
            </label>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" className="gap-1.5" disabled={!filtered.length}
                onClick={() => downloadCsv(missingPiecesRows(sorted, labels), `${exportTitle.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}.csv`)}>
                <Download aria-hidden="true" className="h-4 w-4" />Exportar planilha
              </Button>
              <Button variant="outline" size="sm" className="gap-1.5" disabled={!filtered.length} onClick={() => printRows(missingPiecesRows(sorted, labels), exportTitle)}>
                <Printer aria-hidden="true" className="h-4 w-4" />Imprimir lista
              </Button>
              {consultationHref && <Button asChild variant="outline" size="sm" className="gap-1.5">
                <Link to={consultationHref} title="Etiquetas, relatório PDF e reposição em lote na Consulta de Pedido">
                  <ArrowUpRight aria-hidden="true" className="h-4 w-4" />Etiquetas e reposição
                </Link>
              </Button>}
            </div>
          </div>
          {readingsError && <p className="lot-missing-muted">Histórico de leituras indisponível agora; a lista mostra a situação atual das peças.</p>}
          {readingsTruncated && <p className="lot-missing-muted" role="note">Histórico parcial: este pedido tem mais leituras do que o limite exibido. São mostradas as mais recentes; o tempo parado de peças sem leitura nesse intervalo pode estar superestimado.</p>}
          {replacementsError && <p className="lot-missing-muted">Ordens de reposição indisponíveis agora; a ligação entre peça reprovada e reposição não pôde ser conferida.</p>}

          {sorted.length === 0 ? <p className="py-4 text-center text-xs text-muted-foreground">Nenhuma peça faltante corresponde aos filtros.</p>
            : <ul className="lot-missing-list">
              {visible.map(item => {
                const meta = MISSING_SITUATIONS[item.kind];
                const trace = tracePiece(item);
                const code = pieceCode(trace);
                const liveCode = pieceCode(item.piece);
                const historyOpen = openHistory.has(item.piece.id);
                const historyId = `lot-missing-history-${item.piece.id}`;
                return <li key={item.piece.id} className="lot-missing-item" data-aging={item.aging || undefined}>
                  <div className="lot-missing-row">
                    <span className="lot-missing-identity">
                      {onOpenPiece
                        ? <button type="button" className="lot-missing-code lot-missing-code-link" aria-label={`Ver detalhes da peça ${code}`} onClick={() => onOpenPiece(trace.id)}>{code}</button>
                        : <span className="lot-missing-code">{code}</span>}
                      <span className="lot-missing-name">{item.piece.piece_name || trace.piece_name || 'Peça sem descrição'}</span>
                      {item.originalPiece && <span className="lot-missing-muted">Peça de reposição em produção: {onOpenPiece
                        ? <button type="button" className="lot-missing-inline-link" onClick={() => onOpenPiece(item.piece.id)}>{liveCode}</button>
                        : liveCode}</span>}
                      {item.piece.is_replacement && !item.originalPiece && <span className="lot-missing-muted">Peça de reposição</span>}
                    </span>
                    <span className="lot-missing-where" data-tone={meta.tone}>
                      <span className="lot-missing-badge" data-tone={meta.tone}><meta.icon aria-hidden="true" />{meta.label}</span>
                      <strong>{whereText(item, labels)}</strong>
                      {item.kind === 'blocked' && item.piece.block_reason && <span className="lot-missing-muted">{item.piece.block_reason}</span>}
                      {item.rejection && ['rejected', 'rework', 'replacement'].includes(item.kind) && <span className="lot-missing-muted">
                        Reprovada por {readingOperatorName(item.rejection)} em {formatDateTime(item.rejection.created_at)}{item.rejection.notes ? ` · ${item.rejection.notes}` : ''}
                      </span>}
                      {item.replacementOrder && <span className="lot-missing-replacement">
                        <Repeat2 aria-hidden="true" />Reposição {item.replacementOrder.replacement_code || ''} · {replacementOrderStatusLabel(item.replacementOrder.status)}
                        {item.replacementPiece && <> · {onOpenPiece
                          ? <button type="button" className="lot-missing-inline-link" onClick={() => onOpenPiece(item.replacementPiece.id)}>peça {pieceCode(item.replacementPiece)}</button>
                          : `peça ${pieceCode(item.replacementPiece)}`} em {stageName(canonicalStep(item.replacementPiece.current_stage), labels)}</>}
                      </span>}
                      {item.kind === 'rejected' && !item.replacementOrder && replacementsKnown && <span className="lot-missing-muted">Sem ordem de reposição aberta</span>}
                    </span>
                    <span className="lot-missing-trace">
                      <RouteSteps item={item} labels={labels} />
                      <span className="lot-missing-last">
                        {readingsLoading ? 'Carregando última leitura…' : item.last
                          ? <>Última leitura: <strong>{stageName(canonicalStep(item.last.step_name), labels)}</strong> · {readingOperatorName(item.last)}{readingPlace(item.last) ? ` · ${readingPlace(item.last)}` : ''} · {formatDateTime(item.last.created_at)}</>
                          : 'Sem leitura registrada'}
                      </span>
                      {item.idleMs !== null && <span className="lot-missing-idle" data-aging={item.aging || undefined}>
                        <Clock aria-hidden="true" />{item.aging ? 'Parada há' : 'Sem movimento há'} {formatDuration(item.idleMs)}
                      </span>}
                    </span>
                    <span className="lot-missing-actions">
                      {onOpenPiece && <Button type="button" variant="outline" size="sm" className="gap-1" aria-label={`Abrir detalhes da peça ${liveCode}`} onClick={() => onOpenPiece(item.piece.id)}>
                        <Eye aria-hidden="true" className="h-3.5 w-3.5" />Detalhes
                      </Button>}
                      <Button type="button" variant="ghost" size="sm" className="gap-1" aria-expanded={historyOpen} aria-controls={historyId}
                        aria-label={`${historyOpen ? 'Ocultar' : 'Ver'} histórico da peça ${code}`} onClick={() => toggleHistory(item.piece.id)}>
                        <History aria-hidden="true" className="h-3.5 w-3.5" />Histórico{item.history.length ? ` (${item.history.length})` : ''}
                      </Button>
                      {onCopyLink && <Button type="button" variant="ghost" size="sm" className="gap-1" aria-label={`Copiar link da peça ${liveCode}`} onClick={() => copyLink(item.piece.id)}>
                        {copied === item.piece.id ? <Check aria-hidden="true" className="h-3.5 w-3.5" /> : <Link2 aria-hidden="true" className="h-3.5 w-3.5" />}
                        {copied === item.piece.id ? 'Copiado' : 'Link'}
                      </Button>}
                    </span>
                  </div>
                  {historyOpen && <div id={historyId} className="lot-missing-history-wrap"><PieceHistory item={item} labels={labels} /></div>}
                </li>;
              })}
            </ul>}

          {sorted.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>Exibindo {number(visible.length)} de {number(sorted.length)} peças faltantes{filtersActive ? ' no filtro' : ''}</span>
            {visible.length < sorted.length && <Button variant="outline" size="sm" onClick={() => setVisibleCount(value => value + PAGE_SIZE)}>Mostrar mais peças</Button>}
          </div>}
        </>}
  </Card>;
}
