import { Clock, CheckCircle2, Pencil, Copy, AlertTriangle, Check } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

export function calculateHourEfficiency(produced, target, entriesCount) {
  if (produced == null || target == null || !(Number(entriesCount) > 0)) return null;
  const actual = Number(produced), goal = Number(target);
  if (!Number.isFinite(actual) || !Number.isFinite(goal) || goal <= 0) return null;
  return Math.round(actual / goal * 100);
}

export default function HourSummaryCard({ available = true, hour = '', produced = 0, target = 0, efficiency = null, scrap = 0, downtime = 0, entriesCount = 0, latestEntry = null, onCorrect = null, onDuplicate = null, onAddOccurrence = null, onCloseHour = null, isClosed = false }) {
  const hourNumber = Number(String(hour).split(':')[0]);
  const hourRange = hour && Number.isFinite(hourNumber) ? `${String(hourNumber).padStart(2, '0')}:00 – ${String((hourNumber + 1) % 24).padStart(2, '0')}:00` : 'Selecione a hora';
  const hasEntries = available && Number(entriesCount) > 0;
  const hasEfficiency = hasEntries && Number(target) > 0 && typeof efficiency === 'number' && Number.isFinite(efficiency);
  const quantity = value => available ? Number(value || 0).toLocaleString('pt-BR') : '—';
  const recordedAt = latestEntry?.created_date || latestEntry?.created_at;
  const recordDate = recordedAt ? new Date(recordedAt) : null;
  const dateLabel = recordDate && !Number.isNaN(recordDate.getTime()) ? recordDate.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : null;

  return <Card className="mes-hour-summary border-border/60 shadow-sm bg-card"><CardContent>
    <h2><Clock className="size-5" />Resumo da hora</h2>
    <div className="mes-hour-range"><span>Hora</span><strong>{hourRange}</strong></div>
    <div className="mes-hour-values"><div><span>Produzido</span><strong>{quantity(produced)}</strong><small>peças</small></div><div><span>Refugos</span><strong>{quantity(scrap)}</strong><small>peças</small></div><div><span>Parada</span><strong>{quantity(downtime)}</strong><small>min</small></div></div>
    <div className="mes-hour-state"><h3>Situação do lançamento</h3><span className="mes-hour-status" data-status={hasEntries ? 'registered' : 'empty'}>{hasEntries && <CheckCircle2 className="size-5" />}{!available ? 'Sem confirmação' : hasEntries ? 'Registrado' : 'Sem apontamento'}</span>{hasEntries ? <p>{dateLabel || `${entriesCount} registro(s) nesta hora`}{latestEntry?.operator && <><br />por {latestEntry.operator}</>}</p> : <p>O resumo será atualizado após a confirmação do apontamento.</p>}</div>
    <div className="mes-hour-actions"><Button variant="outline" size="sm" onClick={onCorrect} disabled={!onCorrect || !hasEntries}><Pencil className="size-4" />Corrigir</Button><Button variant="outline" size="sm" onClick={onDuplicate} disabled={!onDuplicate || !hasEntries}><Copy className="size-4" />Duplicar</Button></div>
    <div className="mes-hour-efficiency"><span>Eficiência da hora</span><strong>{hasEfficiency ? `${efficiency}%` : '—'}</strong>{!hasEfficiency ? <small>Sem base</small> : <small>Meta: {quantity(target)} peças</small>}</div><details className="mes-entry-advanced"><summary>Ocorrências e conferência</summary><div className="mes-hour-secondary-actions"><Button variant="outline" size="sm" onClick={onAddOccurrence} disabled={!onAddOccurrence || !hasEntries || isClosed}><AlertTriangle className="size-4" />Registrar ocorrência</Button><Button variant="outline" size="sm" onClick={onCloseHour} disabled={!onCloseHour || !hasEntries || isClosed}><Check className="size-4" />{isClosed ? 'Hora conferida' : 'Conferir hora'}</Button><p>A marca de conferência é mantida neste dispositivo.</p></div></details>
  </CardContent></Card>;
}
