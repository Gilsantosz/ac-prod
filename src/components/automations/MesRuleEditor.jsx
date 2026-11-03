import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  MES_RULE_KINDS,
  MES_RULE_STAGES,
  MES_RULE_SEVERITIES,
  isFrequencyRule,
  mesRuleStage,
} from '@/lib/mesAlertConfiguration';
import { canonicalProductionStage } from '@/lib/productionStagePolicyService';

export default function MesRuleEditor({ rule, cells, onClose, onSave, busy, embedded = false, confirmedUpdate = null }) {
  const [form, setForm] = useState(
    rule || {
      name: '',
      kind: 'retention',
      stage: 'cut',
      cell: '',
      threshold_minutes: 240,
      threshold_count: 5,
      window_minutes: 60,
      grace_days: 0,
      severity: 'warning',
      use_priority: false,
      active: true,
    }
  );
  useEffect(() => {
    if (!confirmedUpdate) return;
    // Only our own successful toggle may advance the draft's optimistic version.
    // Other refreshed revisions must still produce a conflict when the draft saves.
    setForm(current => current.id === confirmedUpdate.id && current.revision === confirmedUpdate.previousRevision
      ? { ...current, revision: confirmedUpdate.revision, active: confirmedUpdate.active }
      : current);
  }, [confirmedUpdate]);
  const [error, setError] = useState('');
  const wholeSector = ['late_lot', 'blocked_lot'].includes(form.kind);
  const applicableCells = cells.filter((cell) => {
    if (form.kind === 'retention')
      return (
        !['packaging', 'shipping'].includes(canonicalProductionStage(cell)) &&
        mesRuleStage(cell) === form.stage
      );
    if (form.kind === 'special_piece') return mesRuleStage(cell) === 'joinery';
    return true;
  });
  const field = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const choice = (key, label, options) => (
    <div className="space-y-1.5">
      <Label htmlFor={`mes-${key}`}>{label}</Label>
      <select
        id={`mes-${key}`}
        className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm"
        value={form[key] ?? ''}
        disabled={
          busy || (!!rule?.native_key && ['kind', 'stage'].includes(key))
        }
        onChange={(e) =>
          key === 'kind'
            ? setForm((f) => ({
                ...f,
                kind: e.target.value,
                cell: '',
                stage: e.target.value === 'retention' ? 'cut' : null,
                threshold_minutes:
                  e.target.value === 'retention'
                    ? 240
                    : e.target.value === 'stuck_collection'
                      ? 15
                      : 0,
              }))
            : key === 'stage'
              ? setForm((f) => ({ ...f, stage: e.target.value, cell: '' }))
              : field(key, e.target.value)
        }
      >
        {Object.entries(options).map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
  const number = (key, label, min, max) => (
    <div className="space-y-1.5">
      <Label htmlFor={`mes-${key}`}>{label}</Label>
      <Input
        id={`mes-${key}`}
        type="number"
        min={min}
        max={max}
        step="1"
        required
        value={form[key]}
        disabled={busy}
        onChange={(e) => field(key, e.target.value)}
      />
    </div>
  );
  async function submit(e) {
    e.preventDefault();
    setError('');
    try {
      const payload = {
        ...form,
        name: form.name.trim(),
        cell: wholeSector ? '' : form.cell,
      };
      if (payload.cell && !applicableCells.includes(payload.cell))
        throw new Error(
          'Escolha uma célula que corresponda à condição e à etapa.'
        );
      for (const key of [
        'threshold_minutes',
        'threshold_count',
        'window_minutes',
        'grace_days',
      ]) {
        if (
          String(form[key]).trim() === '' ||
          !Number.isInteger(Number(form[key]))
        )
          throw new Error('Informe valores inteiros nos limites.');
        payload[key] = Number(form[key]);
      }
      await onSave(payload);
      onClose();
    } catch (err) {
      setError(err.message || 'Não foi possível salvar a regra.');
    }
  }
  const Heading = embedded ? 'h3' : DialogTitle;
  const Description = embedded ? 'p' : DialogDescription;
  const Footer = embedded ? 'div' : DialogFooter;
  const content = <>
        <Heading className="text-base font-bold">{rule?.id ? 'Editar regra' : 'Nova regra de alerta'}</Heading>
        <Description className="text-xs text-muted-foreground">{rule?.native_key ? 'Regra nativa: ajuste o prazo, a gravidade ou a ativação.' : 'Escolha uma condição do MES e personalize seus limites. A regra vale somente para o setor selecionado.'}</Description>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="mes-name">Nome da regra</Label>
            <Input
              id="mes-name"
              required
              maxLength={120}
              value={form.name}
              disabled={busy}
              onChange={(e) => field('name', e.target.value)}
            />
          </div>
          <div className="lf4-rule-fields">
            <label>Tipo<span className="lf4-readout">Alerta MES</span></label>
            {wholeSector ? (
              <p className="text-sm text-muted-foreground sm:col-span-2">
                Esta condição acompanha todos os lotes do setor selecionado.
              </p>
            ) : (
              choice('cell', 'Célula', {
                '': 'Todas as células aplicáveis do setor',
                ...Object.fromEntries(applicableCells.map((c) => [c, c])),
              })
            )}
            {choice('kind', 'Condição', MES_RULE_KINDS)}
          </div>

          <label className="lf4-readout-label">Ação<span className="lf4-readout">Registrar alerta MES</span></label>
          <label className="lf4-rule-editor-state"><span>Estado da regra</span>
            <input aria-label="Regra ativa ao salvar"
              type="checkbox"
              checked={form.active}
              onChange={(e) => field('active', e.target.checked)}
              disabled={busy}
            />
            {form.active ? "Ativa" : "Pausada"}
          </label>
          <details className="lf4-rule-advanced" open={!rule?.id || undefined}><summary>Parâmetros avançados</summary>
                        {form.kind === 'retention' &&
              choice('stage', 'Etapa', MES_RULE_STAGES)}

            {form.kind === 'late_lot' ? (
              number('grace_days', 'Tolerância após entrega (dias)', 0, 365)
            ) : isFrequencyRule(form) ? (
              <>
                {number('threshold_count', 'Quantidade mínima', 1, 100000)}
                {number(
                  'window_minutes',
                  'Período observado (minutos)',
                  1,
                  1440
                )}
              </>
            ) : (
              number(
                'threshold_minutes',
                'Tempo limite (minutos)',
                ['retention', 'stuck_collection'].includes(form.kind) ? 1 : 0,
                525600
              )
            )}
          {form.kind === 'pending_replacement' && (
            <label className="flex gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.use_priority}
                onChange={(e) => field('use_priority', e.target.checked)}
                disabled={busy}
              />
              Usar gravidade crítica para reposições com prioridade crítica
            </label>
          )}

            {choice('severity', 'Gravidade', MES_RULE_SEVERITIES)}
          <p className="rounded-xl bg-muted/50 p-3 text-xs text-muted-foreground">
            {form.kind === 'retention'
              ? 'Horas corridas desde a última atualização da peça, inclusive antes de iniciar a produção. Embalagem e expedição continuam no Promob.'
              : form.kind === 'blocked_lot'
                ? 'O tempo considera a última atualização do lote bloqueado.'
                : form.kind === 'special_piece'
                  ? 'O tempo considera a última atualização da peça aguardando baixa.'
                  : isFrequencyRule(form)
                    ? 'Conta as leituras da mesma célula dentro do período escolhido.'
                    : 'Use 0 para alertar assim que a condição for identificada. Prazos positivos consideram o registro da pendência.'}
          </p>
          </details>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Footer className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Salvando…' : 'Salvar regra'}
            </Button>
          </Footer>
        </form>
  </>;
  if (embedded) return <section className="reference-rule-editor reference-surface space-y-4" aria-label="Editor da regra MES">{content}</section>;
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}><DialogContent className="max-w-xl max-h-[90dvh] overflow-y-auto">{content}</DialogContent></Dialog>;
}
