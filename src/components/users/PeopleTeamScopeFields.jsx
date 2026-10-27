import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { useState } from 'react';

export default function PeopleTeamScopeFields({ value = {}, onChange, disabled = false }) {
  const scope = getWorkspaceContext();
  const [search, setSearch] = useState('');
  const query = useQuery({ queryKey: ['people-team-directory', scope?.accountId, scope?.id, scope?.generation], enabled: !!scope?.id,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_people_team_directory_v1');
      if (error) throw error;
      const current = getWorkspaceContext();
      if (current?.accountId !== scope.accountId || current?.id !== scope.id || current?.generation !== scope.generation || data?.sector_id !== scope.id) throw new Error('O setor mudou. Reabra o cadastro.');
      return data;
    }, retry: false });
  if (!scope?.id) return null;
  const team = value.people_teams?.[scope.id];
  const set = update => onChange({ ...value, people_teams: { ...value.people_teams, [scope.id]: { mode: 'assigned', shifts: [], cell_ids: [], employee_ids: [], ...team, ...update } } });
  const toggle = (key, id, checked) => set({ [key]: checked ? [...new Set([...(team?.[key] || []), id])] : (team?.[key] || []).filter(x => x !== id) });
  const people = query.data?.employees || [];
  return <fieldset disabled={disabled} className="space-y-3 rounded-xl border p-4"><legend className="px-1 text-sm font-semibold">Equipe de Pessoas e Capacidade · {scope.name}</legend>
    <p className="text-xs text-muted-foreground">O vínculo é salvo junto com o usuário e limita a consulta no calendário, férias e capacidade deste setor.</p>
    <label className="block space-y-1 text-sm">Equipe exibida<select className="w-full rounded-md border bg-background p-2" aria-label="Regra da equipe" value={team?.mode || 'legacy'} onChange={e => e.target.value === 'legacy' ? onChange({ ...value, people_teams: Object.fromEntries(Object.entries(value.people_teams || {}).filter(([id]) => id !== scope.id)) }) : set({ mode: e.target.value })}>
      <option value="legacy">Manter vínculos atuais</option><option value="sector">Todo o setor</option><option value="shifts">Turnos e células selecionados</option><option value="assigned">Somente colaboradores selecionados</option>
    </select></label>
    {team?.mode === 'shifts' && <><div className="flex flex-wrap gap-4">{['1º Turno', '2º Turno', '3º Turno'].map(shift => <label key={shift} className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={team.shifts?.includes(shift) || false} onChange={e => toggle('shifts', shift, e.target.checked)} />{shift}</label>)}</div><p className="text-xs text-muted-foreground">Sem célula selecionada, considera todas as células autorizadas do setor.</p><div className="flex flex-wrap gap-3">{(query.data?.cells || []).map(c => <label key={c.id} className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={team.cell_ids?.includes(c.id) || false} onChange={e => toggle('cell_ids', c.id, e.target.checked)} />{c.name}</label>)}</div></>}
    {team && team.mode !== 'sector' && <><p className="text-xs text-muted-foreground">{team.mode === 'shifts' ? 'Inclua também colaboradores específicos, se necessário.' : 'Selecione os colaboradores sob responsabilidade deste usuário.'}</p><input className="w-full rounded-md border bg-background p-2 text-sm" aria-label="Buscar colaborador da equipe" placeholder="Buscar nome ou matrícula" value={search} onChange={e => setSearch(e.target.value)} /><div className="max-h-64 space-y-3 overflow-y-auto">{['1º Turno', '2º Turno', '3º Turno', 'Sem turno'].map(shift => { const rows = people.filter(p => (p.shift || 'Sem turno') === shift && `${p.name} ${p.registration || ''}`.toLocaleLowerCase('pt-BR').includes(search.toLocaleLowerCase('pt-BR'))); return rows.length ? <div key={shift}><p className="text-xs font-bold">{shift}</p>{rows.map(p => <label key={p.id} className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={team.employee_ids?.includes(p.id) || false} onChange={e => toggle('employee_ids', p.id, e.target.checked)} /><span>{p.name}<span className="block text-xs text-muted-foreground">{p.cell_name || 'Célula pendente'}</span></span></label>)}</div> : null; })}</div></>}
    {query.isLoading && <p role="status" className="text-xs">Carregando equipe cadastrada…</p>}
    {query.error && <p role="alert" className="text-xs text-destructive">Não foi possível carregar a equipe. {query.error.message}</p>}
  </fieldset>;
}
