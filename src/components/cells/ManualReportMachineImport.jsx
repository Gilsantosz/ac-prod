import { useMemo, useState } from 'react';
import { Factory } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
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
      catch (error) { failed.push(`${item.name}: ${error?.message || 'erro'}`); }
    }
    setSaving(false); setSelected(null);
    if (created) toast.success(`${created} ${created === 1 ? 'máquina cadastrada' : 'máquinas cadastradas'}. Defina a meta e as capacidades em Metas Produtivas.`);
    if (failed.length) toast.error(`Não foi possível cadastrar: ${failed.join(' · ')}`);
    await onCreated?.();
  }
  return <Card className="space-y-3 p-4" aria-label="Máquinas do relatório manual">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h3 className="flex items-center gap-2 font-semibold"><Factory className="size-5" aria-hidden="true" />Máquinas do relatório manual</h3>
        <p className="text-sm text-muted-foreground">{missing.length ? `${missing.length} de ${candidates.length} máquinas do relatório ainda não estão no cadastro. Cadastre para ligar cada linha do relatório à sua meta e capacidade.` : 'Todas as máquinas do relatório manual já estão cadastradas e ligadas às suas células.'}</p></div>
      {missing.length > 0 && canEdit && <Button type="button" disabled={saving || !missing.some((item) => chosen.has(item.key))} onClick={create}>{saving ? 'Cadastrando…' : `Cadastrar ${missing.filter((item) => chosen.has(item.key)).length} selecionadas`}</Button>}
    </div>
    <div className="grid gap-3 sm:grid-cols-3">{byCell.map(([cell, items]) => <fieldset key={cell} className="rounded-lg border p-3"><legend className="px-1 text-sm font-medium">{cell}</legend>
      {items.map((item) => <label key={item.key} className="flex items-center gap-2 py-0.5 text-sm">
        <input type="checkbox" aria-label={`Cadastrar ${item.name} em ${cell}`} checked={Boolean(item.existing) || chosen.has(item.key)} disabled={Boolean(item.existing) || !canEdit || saving} onChange={() => toggle(item.key)} />
        <span>{item.name}<small className="ml-1 text-xs text-muted-foreground">{item.existing ? '· já cadastrada' : `· ${item.metric_unit}`}</small></span></label>)}
    </fieldset>)}</div>
  </Card>;
}
