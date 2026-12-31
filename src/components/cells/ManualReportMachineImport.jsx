import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { friendlyErrorMessage } from '@/lib/friendlyErrors';
import { fetchTypedReportMachines } from '@/lib/manualDailyReportService';
import { manualReportMachineCandidates } from '@/lib/manualReportMachines';
import { plainCellName } from '@/lib/cellNames';

/** Traz para o cadastro as máquinas e os postos do relatório manual (os da lista e os digitados
 * nele), cada um na sua célula. Só cria as que faltam; nada é alterado nas máquinas existentes. */
export default function ManualReportMachineImport({ cells, machines, canEdit, createMachine, onCreated }) {
  const typed = useQuery({ queryKey: ['manual-report-typed-machines'], queryFn: fetchTypedReportMachines, staleTime: 60_000, retry: 1 });
  const candidates = useMemo(() => manualReportMachineCandidates(cells, machines, typed.data || []), [cells, machines, typed.data]);
  const missing = candidates.filter((item) => !item.existing);
  const [selected, setSelected] = useState(null);
  const [saving, setSaving] = useState(false);
  const chosen = selected ?? new Set(missing.map((item) => item.key));
  if (!candidates.length) return null;
  const toggle = (key) => setSelected(() => { const next = new Set(chosen); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const groups = (items) => [...new Set(items.map((item) => item.cell_name))].map((cell) => [cell, items.filter((item) => item.cell_name === cell)]);
  const registered = candidates.filter((item) => item.existing);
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
    await Promise.all([onCreated?.(), typed.refetch()]);
  }
  if (!missing.length) return null;
  return <details className="cl-panel cl-disclosure" aria-label="Máquinas do relatório manual">
    <summary><ChevronRight className="cl-chevron size-4" aria-hidden="true" /><span><strong>{missing.length} {missing.length === 1 ? 'máquina ou posto do relatório manual ainda não está' : 'máquinas e postos do relatório manual ainda não estão'} no cadastro.</strong> <span className="cl-link">Revisar e registrar aqui</span></span></summary>
    <div className="cl-import">
      <p>Marque as que existem de fato na fábrica. Depois de cadastradas, use “Informar capacidade” em cada uma para definir a capacidade e a meta por hora. O relatório manual passa a usar o cadastro sozinho. Para cadastrar uma por vez já com a capacidade, use “Nova máquina”.</p>
      <div>{groups(missing).map(([cell, items]) => <fieldset key={cell}><legend>{plainCellName(cell)}</legend>
        {items.map((item) => <label key={item.key}>
          <input type="checkbox" aria-label={`Cadastrar ${item.name} em ${cell}`} checked={chosen.has(item.key)} disabled={!canEdit || saving} onChange={() => toggle(item.key)} />
          <span>{item.name}</span><small>{item.metric_unit}</small></label>)}
      </fieldset>)}</div>
      {canEdit && <Button type="button" variant="outline" disabled={saving || !missing.some((item) => chosen.has(item.key))} onClick={create}>{saving ? 'Cadastrando…' : `Registrar ${missing.filter((item) => chosen.has(item.key)).length} no cadastro`}</Button>}
      {registered.length > 0 && <details className="cl-explain"><summary>{registered.length} do relatório já {registered.length === 1 ? 'está cadastrada' : 'estão cadastradas'}</summary>
        <ul>{groups(registered).map(([cell, items]) => <li key={cell}><strong>{plainCellName(cell)}:</strong> {items.map((item) => item.name).join(', ')}</li>)}</ul></details>}
    </div>
  </details>;
}
