import { usePeopleCapacityResources } from '@/hooks/usePeopleCapacityResources';
import { civilToday } from './peoplePresentation';
import { Label } from '@/components/ui/label';

export default function PeopleResourceSelector({ workspace, cellId, value = '', onChange }) {
  const from = workspace.data?.from || civilToday(), to = workspace.data?.to || from;
  const query = usePeopleCapacityResources({ enabled: !!cellId, from, to, user: workspace.user });
  const rows = query.rows.filter(row => row.cell_id === cellId && (row.active !== false || row.id === value));
  return <div className="space-y-1.5">
    <Label htmlFor="person-machine_id">Máquina ou posto</Label>
    <select id="person-machine_id" className="people-field" value={value || ''} disabled={!cellId || query.isLoading}
      onChange={event => onChange(event.target.value)}>
      <option value="">Capacidade compartilhada da célula</option>
      {value && !rows.some(row => row.id === value) && <option value={value} disabled>Recurso registrado · confirmar cadastro</option>}
      {rows.map(row => <option key={row.id} value={row.id} disabled={row.active === false}>{row.name}{row.active === false ? ' · inativo' : ''}</option>)}
    </select>
    <p className="text-xs text-muted-foreground">{query.error || query.data?.state === 'unavailable' ? 'Cadastro de recursos indisponível. Atualize antes de escolher uma máquina.' : query.isLoading ? 'Consultando máquinas autorizadas…' : 'Um recurso específico não recebe automaticamente a meta coletiva da célula.'}</p>
  </div>;
}
