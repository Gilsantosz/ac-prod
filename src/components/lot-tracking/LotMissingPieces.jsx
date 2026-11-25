import { useMemo, useState } from 'react';
import { AlertTriangle, Ban, Check, ChevronRight, Eye, PackageSearch, RotateCcw, Repeat2, Search, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { CONSULTATION_EXCLUDED_STATUSES, STAGE_LABELS, canonicalStep, consultationProgress } from '@/lib/orderConsultationModel.mjs';
import { pieceMachiningText } from '@/lib/pieceMachining.mjs';

const PAGE_SIZE = 20;
const EXCLUDED = new Set(CONSULTATION_EXCLUDED_STATUSES);
const REJECTED = new Set(['rejected', 'reproved', 'reprovada', 'reprovado']);
const OPEN_REWORK = new Set(['pending', 'in_progress']);
const OPEN_REPLACEMENT = new Set(['requested', 'in_production']);
const number = value => Number(value || 0).toLocaleString('pt-BR');

export const MISSING_SITUATIONS = {
  rejected: { label: 'Reprovada', tone: 'rose', icon: XCircle },
  blocked: { label: 'Bloqueada', tone: 'rose', icon: Ban },
  rework: { label: 'Em retrabalho', tone: 'violet', icon: RotateCcw },
  replacement: { label: 'Em reposição', tone: 'cyan', icon: Repeat2 },
  pending: { label: 'Pendente', tone: 'amber', icon: AlertTriangle },
  unknown: { label: 'Roteiro a revisar', tone: 'slate', icon: AlertTriangle },
};
const FILTER_ORDER = ['pending', 'rejected', 'blocked', 'rework', 'replacement', 'unknown'];

const stageLabel = (step, labels) => (step && (labels[step] || STAGE_LABELS[step])) || 'Não informada';

// Mesma leitura de roteiro da Consulta de Pedido: etapas exigidas × etapas concluídas da peça.
export function describeMissingPiece(piece) {
  const status = String(piece?.status || '').trim().toLowerCase();
  if (!piece?.id || EXCLUDED.has(status)) return null;
  const progress = consultationProgress(piece);
  const current = canonicalStep(piece.current_stage) || null;
  const kind = REJECTED.has(status) ? 'rejected'
    : piece.is_blocked === true ? 'blocked'
      : status.startsWith('rework') || OPEN_REWORK.has(piece.rework_status) ? 'rework'
        : status.startsWith('replacement') || OPEN_REPLACEMENT.has(piece.replacement_status) ? 'replacement'
          : progress.state === 'pending' ? 'pending'
            : progress.state === 'unknown' ? 'unknown' : null;
  if (!kind) return null;
  // Reprovação e bloqueio acontecem na etapa em que a peça está; a pendência, na próxima etapa não concluída.
  const issueStep = ['rejected', 'blocked'].includes(kind) ? current || progress.pending_steps[0] || null : null;
  const nextStep = progress.pending_steps[0] || null;
  return { piece, kind, progress, current, issueStep, nextStep, focusStep: issueStep || nextStep || current };
}

function RouteSteps({ item, labels }) {
  const { progress, issueStep } = item;
  if (!progress.required_steps.length) return <span className="lot-missing-muted">Roteiro não definido</span>;
  return <span className="lot-missing-route" role="list" aria-label="Roteiro da peça">
    {progress.required_steps.map(step => {
      const done = !progress.pending_steps.includes(step);
      const state = step === issueStep ? 'issue' : done ? 'done' : step === item.nextStep ? 'next' : 'pending';
      const text = state === 'issue' ? 'com problema' : done ? 'concluída' : state === 'next' ? 'próxima' : 'pendente';
      return <span role="listitem" key={step} data-state={state} title={`${stageLabel(step, labels)}: ${text}`}>
        {state === 'done' && <Check aria-hidden="true" />}
        {state === 'issue' && <XCircle aria-hidden="true" />}
        <span>{stageLabel(step, labels)}</span>
        <span className="sr-only">: {text}</span>
      </span>;
    })}
  </span>;
}

function whereText(item, labels) {
  const { kind, issueStep, nextStep, current } = item;
  if (kind === 'rejected') return `Reprovada em ${stageLabel(issueStep, labels)}`;
  if (kind === 'blocked') return `Bloqueada em ${stageLabel(issueStep, labels)}`;
  if (kind === 'unknown') return current ? `Está em ${stageLabel(current, labels)}` : 'Sem roteiro definido';
  if (nextStep) return `Falta ${stageLabel(nextStep, labels)}`;
  return current ? `Está em ${stageLabel(current, labels)}` : 'Etapa não informada';
}

export default function LotMissingPieces({ pieces = [], loading = false, error = null, onRetry, onOpenPiece = null, stages = [] }) {
  const [situation, setSituation] = useState('all');
  const [stage, setStage] = useState('all');
  const [search, setSearch] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const labels = useMemo(() => Object.fromEntries((stages || []).filter(s => s?.stage_code).map(s => [canonicalStep(s.stage_code), s.stage_label])), [stages]);
  const items = useMemo(() => pieces.map(describeMissingPiece).filter(Boolean), [pieces]);
  const counts = useMemo(() => items.reduce((acc, item) => ({ ...acc, [item.kind]: (acc[item.kind] || 0) + 1 }), {}), [items]);
  const stageCounts = useMemo(() => {
    const map = new Map();
    for (const item of items) if (item.focusStep) map.set(item.focusStep, (map.get(item.focusStep) || 0) + 1);
    return [...map.entries()];
  }, [items]);
  const term = search.trim().toLocaleLowerCase('pt-BR');
  const filtered = items.filter(item => (situation === 'all' || item.kind === situation)
    && (stage === 'all' || item.focusStep === stage)
    && (!term || [item.piece.traceability_code, item.piece.piece_name, item.piece.piece_code, pieceMachiningText(item.piece)]
      .some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(term))));
  const visible = filtered.slice(0, visibleCount);
  const resetPage = () => setVisibleCount(PAGE_SIZE);

  return <Card className="lot-missing space-y-4 p-5" aria-labelledby="lot-missing-title">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h5 id="lot-missing-title" className="flex items-center gap-2 text-sm font-extrabold text-foreground">
          <PackageSearch className="h-4 w-4 text-primary" aria-hidden="true" />
          Peças faltantes{!loading && !error ? ` (${number(items.length)})` : ''}
        </h5>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Cada peça que ainda não concluiu o roteiro, com a etapa em que está, foi reprovada ou bloqueada.{onOpenPiece ? ' Clique na peça para ver os detalhes.' : ''}
        </p>
      </div>
      {!loading && !error && items.length > 0 && <div className="lot-missing-search">
        <Search aria-hidden="true" />
        <Input aria-label="Buscar peça faltante" placeholder="Código, peça ou usinagem" value={search}
          onChange={event => { setSearch(event.target.value); resetPage(); }} />
      </div>}
    </div>

    {error ? <div role="alert" className="space-y-2 text-sm text-destructive">
      <p>{error.message || 'Não foi possível carregar as peças deste pedido.'}</p>
      {onRetry && <Button variant="outline" size="sm" onClick={onRetry}>Tentar novamente</Button>}
    </div> : loading ? <p role="status" className="text-sm text-muted-foreground">Carregando peças do pedido…</p>
      : items.length === 0 ? <p className="lot-missing-done"><Check aria-hidden="true" />Nenhuma peça faltante: todas concluíram o roteiro.</p>
        : <>
          <div className="space-y-2">
            <div className="lot-missing-chips" role="group" aria-label="Filtrar por situação">
              <button type="button" aria-pressed={situation === 'all'} onClick={() => { setSituation('all'); resetPage(); }}>Todas <strong>{number(items.length)}</strong></button>
              {FILTER_ORDER.filter(kind => counts[kind]).map(kind => {
                const meta = MISSING_SITUATIONS[kind];
                return <button key={kind} type="button" data-tone={meta.tone} aria-pressed={situation === kind}
                  onClick={() => { setSituation(situation === kind ? 'all' : kind); resetPage(); }}>
                  <meta.icon aria-hidden="true" />{meta.label} <strong>{number(counts[kind])}</strong>
                </button>;
              })}
            </div>
            {stageCounts.length > 1 && <div className="lot-missing-chips" role="group" aria-label="Filtrar por etapa">
              <span className="lot-missing-chips-label">Por etapa</span>
              {stageCounts.map(([step, count]) => <button key={step} type="button" aria-pressed={stage === step}
                onClick={() => { setStage(stage === step ? 'all' : step); resetPage(); }}>
                {stageLabel(step, labels)} <strong>{number(count)}</strong>
              </button>)}
            </div>}
          </div>

          {filtered.length === 0 ? <p className="py-4 text-center text-xs text-muted-foreground">Nenhuma peça faltante corresponde aos filtros.</p>
            : <ul className="lot-missing-list">
              {visible.map(item => {
                const meta = MISSING_SITUATIONS[item.kind];
                const code = item.piece.traceability_code || item.piece.piece_uid || 'Sem código';
                const body = <>
                  <span className="lot-missing-identity">
                    <span className="lot-missing-code">{code}</span>
                    <span className="lot-missing-name">{item.piece.piece_name || 'Peça sem descrição'}{item.piece.is_replacement ? ' · Reposição' : ''}</span>
                  </span>
                  <span className="lot-missing-where" data-tone={meta.tone}>
                    <span className="lot-missing-badge" data-tone={meta.tone}><meta.icon aria-hidden="true" />{meta.label}</span>
                    <strong>{whereText(item, labels)}</strong>
                    {item.kind === 'blocked' && item.piece.block_reason && <span className="lot-missing-muted">{item.piece.block_reason}</span>}
                  </span>
                  <RouteSteps item={item} labels={labels} />
                  {onOpenPiece && <span className="lot-missing-open" aria-hidden="true"><Eye />Detalhes<ChevronRight /></span>}
                </>;
                return <li key={item.piece.id}>
                  {onOpenPiece
                    ? <button type="button" className="lot-missing-row" aria-label={`Ver detalhes da peça ${code}`} onClick={() => onOpenPiece(item.piece.id)}>{body}</button>
                    : <div className="lot-missing-row">{body}</div>}
                </li>;
              })}
            </ul>}

          {filtered.length > 0 && <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>Exibindo {number(visible.length)} de {number(filtered.length)} peças faltantes</span>
            {visible.length < filtered.length && <Button variant="outline" size="sm" onClick={() => setVisibleCount(value => value + PAGE_SIZE)}>Mostrar mais peças</Button>}
          </div>}
        </>}
  </Card>;
}
