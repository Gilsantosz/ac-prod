import { useMemo, useState } from 'react';
import { Search, UserPlus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { workstationTeam } from '@/lib/workstationTeam';

const plain = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const shiftShort = (shift) => String(shift || 'Sem turno').replace(' Turno', '');
const SHOWN = 8;

/** Quem trabalha no posto. `value` guarda só o que muda: quem entra (e se o posto vira o principal) e quem sai. */
export default function WorkstationTeamField({ operators = [], machineId = null, machineName = '', value, onChange, loading = false, error = null, disabled = false }) {
  const [search, setSearch] = useState('');
  const current = useMemo(() => workstationTeam(operators, machineId), [operators, machineId]);
  const staying = current.filter(({ operator }) => !value.remove.includes(operator.id));
  const adding = value.add.map((item) => ({ ...item, operator: operators.find((operator) => operator.id === item.id) })).filter((item) => item.operator);
  const taken = new Set([...staying.map(({ operator }) => operator.id), ...value.add.map((item) => item.id)]);
  const term = plain(search);
  const found = operators.filter((operator) => operator.active !== false && !taken.has(operator.id)
    && (!term || plain(`${operator.name} ${operator.corporate_id || ''}`).includes(term)));
  const add = (operator) => onChange({ remove: value.remove.filter((id) => id !== operator.id), add: value.remove.includes(operator.id) ? value.add : [...value.add, { id: operator.id, principal: true }] });

  if (loading) return <p role="status" className="text-xs text-muted-foreground">Carregando os colaboradores do setor…</p>;
  if (error) return <p role="alert" className="text-xs text-destructive">Não foi possível carregar os colaboradores. O posto pode ser salvo agora e a equipe, depois, em Operadores.</p>;
  return <div className="space-y-3">
    {staying.length + adding.length > 0 && <ul className="divide-y rounded-lg border" aria-label={`Equipe de ${machineName || 'posto novo'}`}>
      {staying.map(({ operator, principal }) => <li key={operator.id} className="flex min-h-11 items-center justify-between gap-2 px-3 py-1.5 text-sm">
        <span className="min-w-0"><strong className="font-semibold">{operator.name}</strong><small className="block text-xs text-muted-foreground">{shiftShort(operator.shift)} turno · {principal ? 'posto principal' : 'autorizado a usar'}</small></span>
        <Button type="button" size="sm" variant="ghost" disabled={disabled} aria-label={`Tirar ${operator.name} deste posto`} onClick={() => onChange({ ...value, remove: [...value.remove, operator.id] })}><X className="size-4" aria-hidden="true" />Tirar</Button>
      </li>)}
      {adding.map(({ id, principal, operator }) => <li key={id} className="space-y-1 bg-primary/5 px-3 py-2 text-sm">
        <div className="flex items-center justify-between gap-2">
          <span className="min-w-0"><strong className="font-semibold">{operator.name}</strong><small className="block text-xs text-muted-foreground">{shiftShort(operator.shift)} turno · entra ao salvar</small></span>
          <Button type="button" size="sm" variant="ghost" disabled={disabled} aria-label={`Desfazer a entrada de ${operator.name}`} onClick={() => onChange({ ...value, add: value.add.filter((item) => item.id !== id) })}><X className="size-4" aria-hidden="true" />Desfazer</Button>
        </div>
        {operator.primary_machine?.name && <label className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" disabled={disabled} checked={!principal}
          onChange={(event) => onChange({ ...value, add: value.add.map((item) => item.id === id ? { ...item, principal: !event.target.checked } : item) })} />
          <span>Manter em <strong>{operator.primary_machine.name}</strong> e só autorizar a usar este posto</span></label>}
      </li>)}
    </ul>}
    {value.remove.length > 0 && <p className="text-xs text-muted-foreground">Saem ao salvar: {value.remove.map((id) => operators.find((operator) => operator.id === id)?.name).filter(Boolean).join(', ')}. <button type="button" className="font-semibold text-primary underline" onClick={() => onChange({ ...value, remove: [] })}>Desfazer</button></p>}
    <div className="rounded-lg border">
      <label className="relative block border-b"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input type="search" aria-label="Buscar colaborador para o posto" placeholder="Buscar por nome ou matrícula" disabled={disabled} value={search} onChange={(event) => setSearch(event.target.value)}
          className="h-10 w-full rounded-t-lg bg-background pl-9 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" /></label>
      <ul className="max-h-44 overflow-y-auto" aria-label="Colaboradores disponíveis">
        {found.slice(0, term ? 40 : SHOWN).map((operator) => <li key={operator.id}><button type="button" disabled={disabled} onClick={() => add(operator)}
          className="flex min-h-10 w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
          <UserPlus className="size-4 shrink-0 text-primary" aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{operator.name}</span>
          <small className="shrink-0 text-xs text-muted-foreground">{shiftShort(operator.shift)}{operator.primary_machine?.name ? ` · hoje em ${operator.primary_machine.name}` : ' · sem posto'}</small></button></li>)}
        {!found.length && <li className="p-3 text-xs text-muted-foreground">{operators.length ? 'Nenhum colaborador encontrado.' : 'Nenhum colaborador cadastrado neste setor. Cadastre em Operadores.'}</li>}
        {!term && found.length > SHOWN && <li className="px-3 py-2 text-xs text-muted-foreground">Mais {found.length - SHOWN}. Digite o nome para achar.</li>}
      </ul>
    </div>
  </div>;
}
