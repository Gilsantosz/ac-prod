import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Pencil, Bell, FileWarning, Plus, Search } from 'lucide-react';
import { describeRule, ACTION_LABELS } from '@/lib/automationRules';

export default function RuleList({ rules, onToggle, onEdit, busy, toolsTarget, onNew }) {
  const [search, setSearch] = useState('');
  const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
  const visible = rules.filter(rule => normalize(`${rule.name} ${rule.cell || ''} ${describeRule(rule)}`).includes(normalize(search)));
  const tools = <div className="lf4-rule-tools"><label><Search aria-hidden="true" /><Input aria-label="Buscar automação de apontamento" placeholder="Buscar regra por nome, condição ou célula…" value={search} onChange={event => setSearch(event.target.value)} /></label>{onNew && <Button disabled={busy} onClick={onNew}><Plus />Nova regra</Button>}</div>;
  return <div className="space-y-3">
    {toolsTarget ? createPortal(tools, toolsTarget) : tools}
    <div className="reference-rule-list lf-reference-table-wrap overflow-x-auto"><table className="w-full text-sm"><thead><tr>{['Regra', 'Célula', 'Condição', 'Ação', 'Estado', ''].map((label, index) => <th className="text-left" key={label || index}>{label}</th>)}</tr></thead><tbody>
      {visible.map(rule => <tr key={rule.id} className="border-t border-border/50">
        <td><button type="button" disabled={busy} onClick={() => onEdit(rule)} className="flex items-center gap-2 text-left font-semibold text-xs hover:text-primary"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">{rule.action === 'alert' ? <Bell className="h-4 w-4" /> : <FileWarning className="h-4 w-4" />}</span>{rule.name}</button></td>
        <td><Badge variant="outline" className="whitespace-nowrap">{rule.cell || 'Todas as células'}</Badge></td>
        <td className="text-xs text-muted-foreground">{describeRule(rule)}</td>
        <td className="text-xs">{ACTION_LABELS[rule.action] || rule.action}</td>
        <td><div className="admin-rule-state"><button type="button" className="admin-rule-toggle" aria-pressed={Boolean(rule.active)} disabled={busy} onClick={() => onToggle(rule)} aria-label={`${rule.active ? 'Pausar' : 'Ativar'} ${rule.name}`}><span /></button><span>{rule.active ? 'Ativa' : 'Pausada'}</span></div></td>
        <td><Button size="icon" variant="ghost" disabled={busy} onClick={() => onEdit(rule)} aria-label={`Editar ${rule.name}`}><Pencil className="h-4 w-4" /></Button></td>
      </tr>)}
      {!visible.length && <tr><td colSpan={6} className="py-12 text-center text-muted-foreground">{rules.length ? 'Nenhuma regra corresponde à busca.' : 'Nenhuma regra criada. Preencha o formulário para cadastrar uma automação.'}</td></tr>}
    </tbody></table><p className="border-t px-4 py-3 text-xs text-muted-foreground">{visible.length} de {rules.length} regras cadastradas</p></div>
  </div>;
}
