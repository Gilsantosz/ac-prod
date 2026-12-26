import { useMemo, useState } from 'react';
import { Factory } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { friendlyErrorMessage } from '@/lib/friendlyErrors';
import { manualReportMachineCandidates } from '@/lib/manualReportMachines';

/** Traz para o cadastro as máquinas que já aparecem no relatório manual, cada uma
 * na sua célula. Só cria as que faltam; nada é alterado nas máquinas existentes. */
export default function ManualReportMachineImport({ cells, machines, canEdit, createMachine, onCreated }) {
  const candidates = useMemo(() => manualReportMachineCandidates(cells, machines), [cells, machines]);
  const missing = candidates.filter((item) => !item.existing);
  const [selected, setSelected] = useState(null);
  const [saving, setSaving] = useState(false);
  const chosen = selected ?? new Set(missing.map((item) => item.key));
  if (!candidates.length) return null;
  const toggle = (key) => setSelected(() => { const next = new Set(chosen); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const byCell = [...new Set(candidates.map((item) => item.cell_name))].map((cell) => [cell, candidates.filter((item) => item.cell_name === cell)]);
  async function create() {
    setSaving(true);
    const failed = [];
    let created = 0;
    for (const item of missing.filter((candidate) => chosen.has(candidate.key))) {
      try { await createMachine({ name: item.name, cell_name: item.cell_name, metric_unit: item.metric_unit, active: true }); created++; }
      catch (error) { failed.push(`${item.name}: ${friendlyErrorMessage(error)}`); }
    }
    setSaving(false); setSelected(null);
    if (created) toast.success(`${created} ${created === 1 ? 'máquina cadastrada' : 'máquinas cadastradas'}. Use “Informar capacidade” em cada uma.`);
    if (failed.length) toast.error(`Não foi possível cadastrar: ${failed.join(' · ')}`);
    await onCreated?.();
  }
  if (!missing.length) return null;
  return <Card className="p-3" aria-label="Máquinas do relatório manual">
    <details>
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm"><Factory className="size-4" aria-hidden="true" /><strong>{missing.length} {missing.length === 1 ? 'máquina do relatório manual ainda não está' : 'máquinas do relatório manual ainda não estão'} no cadastro</strong><span className="text-muted-foreground">· Revisar e cadastrar de uma vez</span></summary>
      <div className="mt-3 space-y-3">
        <p className="text-sm text-muted-foreground">Marque as que existem de fato na fábrica. Depois de cadastradas, use “Informar capacidade” em cada uma para definir a capacidade e a meta por hora. Para cadastrar uma por vez já com a capacidade, use “Nova máquina”.</p>
        <div className="grid gap-3 sm:grid-cols-3">{byCell.map(([cell, items]) => <fieldset key={cell} className="rounded-lg border p-3"><legend className="px-1 text-sm font-medium">{cell}</legend>
          {items.map((item) => <label key={item.key} className="flex items-center gap-2 py-0.5 text-sm">
            <input type="checkbox" aria-label={`Cadastrar ${item.name} em ${cell}`} checked={Boolean(item.existing) || chosen.has(item.key)} disabled={Boolean(item.existing) || !canEdit || saving} onChange={() => toggle(item.key)} />
            <span>{item.name}<small className="ml-1 text-xs text-muted-foreground">{item.existing ? '· já cadastrada' : `· ${item.metric_unit}`}</small></span></label>)}
        </fieldset>)}</div>
        {canEdit && <Button type="button" disabled={saving || !missing.some((item) => chosen.has(item.key))} onClick={create}>{saving ? 'Cadastrando…' : `Cadastrar ${missing.filter((item) => chosen.has(item.key)).length} selecionadas`}</Button>}
      </div>
    </details>
  </Card>;
}
