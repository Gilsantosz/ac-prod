import { useId, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

export default function PeopleMultiSelect({ options, value, onChange, disabled, label = 'Colaboradores', limit = 100 }) {
  const id = useId();
  const [search, setSearch] = useState('');
  const normalize = text => String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
  const visible = options.filter(option => normalize(option.label).includes(normalize(search)));
  return <fieldset className="min-w-0 space-y-2 rounded-xl border p-3 sm:col-span-2" disabled={disabled}>
    <legend className="px-1 font-semibold">{label}</legend>
    <label htmlFor={id} className="text-sm">Buscar nome ou matrícula</label>
    <Input id={id} value={search} onChange={event => setSearch(event.target.value)} placeholder="Digite para filtrar" />
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span role="status">{value.length} selecionado(s)</span>
      <Button type="button" variant="ghost" size="sm" disabled={new Set([...value, ...visible.map(option => option.id)]).size > limit} onClick={() => onChange([...new Set([...value, ...visible.map(option => option.id)])])}>Selecionar resultados</Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => onChange([])}>Limpar seleção</Button>
    </div>
    <div className="max-h-48 space-y-1 overflow-y-auto overscroll-contain">
      {visible.map(option => <label key={option.id} className="flex min-h-10 cursor-pointer items-center gap-3 rounded-lg p-2 hover:bg-muted">
        <input type="checkbox" className="size-4 shrink-0 accent-blue-600" checked={value.includes(option.id)} disabled={disabled || value.length >= limit && !value.includes(option.id)} onChange={event => onChange(event.target.checked ? [...value, option.id] : value.filter(item => item !== option.id))} />
        <span className="min-w-0 break-words text-sm">{option.label}</span>
      </label>)}
      {!visible.length && <p className="p-2 text-sm text-muted-foreground">Nenhum colaborador encontrado.</p>}
    </div>
    <p className="text-xs text-muted-foreground">Até {limit} colaboradores por cadastro. A busca mantém as pessoas já selecionadas.</p>
  </fieldset>;
}
