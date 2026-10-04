import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { supabase } from '@/lib/supabaseClient';
import { useAuth } from '@/lib/AuthContext';
import { getWorkstations, getEffectiveProductionGoals } from '@/lib/cellsGoalsService';
import { assessPlanningLoad } from '@/lib/pcpPlanning';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import PcpV3PlanningTab from './PcpV3PlanningTab';

export default function PcpPlanningTab({ release, onDownloadOriginal }) {
  if (release?.enabled) return <PcpV3PlanningTab release={release} onDownloadOriginal={onDownloadOriginal} />;
  return <SessionPlanningTab />;
}
function SessionPlanningTab() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const sector = searchParams.get('sector');
  useEffect(() => { setTasks([]); setForm(old => ({ ...old, orderId: '', machineId: '', quantity: '', sequence: 1 })); }, [user?.id, user?.permission_version, sector]);
  const [date, setDate] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [tasks, setTasks] = useState([]);
  const [form, setForm] = useState({ orderId: '', machineId: '', shift: '1º Turno', priority: 5, sequence: 1, quantity: '', unit: 'pieces' });
  const { data, error, isPending } = useQuery({
    queryKey: ['pcp-planning', date, user?.id, user?.permission_version, searchParams.get('sector')],
    queryFn: async () => {
      const [stations, goals, result] = await Promise.all([
        getWorkstations(), getEffectiveProductionGoals(date),
        supabase.from('production_orders').select('id,order_code,priority,status', { count: 'exact' })
          .in('status', ['imported','released','in_production','blocked','partially_completed'])
          .order('priority').order('created_at').limit(100),
      ]);
      if (result.error) throw result.error;
      return { stations: stations.filter(s => s.active !== false), goals, orders: result.data || [], count: result.count };
    },
  });
  const load = assessPlanningLoad(tasks, data?.stations, data?.goals);
  const ordered = [...tasks].sort((a,b) => a.machineId.localeCompare(b.machineId) || a.shift.localeCompare(b.shift) || a.sequence - b.sequence || a.priority - b.priority);
  const addTask = e => {
    e.preventDefault();
    if (!form.orderId || !form.machineId || !(Number(form.quantity) > 0)) return;
    setTasks(old => [...old, { ...form, id: crypto.randomUUID(), date, quantity: Number(form.quantity), priority: Number(form.priority), sequence: Number(form.sequence) }]);
    setForm(old => ({ ...old, quantity: '', sequence: Number(old.sequence) + 1 }));
  };
  return <div className="space-y-4">
    <Card className="p-4 space-y-2"><h2 className="font-bold">Programação PCP — planejamento da sessão</h2>
      <p className="text-sm text-muted-foreground">Organize prioridade e sequência por máquina e turno. Esta simulação permanece nesta sessão; não libera ordens nem altera a coleta. Carga usa quantidades informadas e a capacidade nominal cadastrada por célula/turno, compartilhada entre as máquinas.</p>
      <p className="text-sm text-muted-foreground">Programação finita e horários de término dependem de tempos de ciclo, preparação, disponibilidade e calendário por máquina. Esses parâmetros ainda precisam de definição. Embalagem e expedição ficam no Promob.</p>
    </Card>
    {isPending ? <p>Consultando ordens e capacidade…</p> : error ? <p role="alert">Falha ao consultar a base de programação. Tente novamente.</p> : <>
      <form onSubmit={addTask} className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4 rounded-xl border p-4">
        <label className="text-xs">Data<Input aria-label="Data da programação" type="date" value={date} onChange={e => { setDate(e.target.value); setTasks([]); }} /></label>
        <label className="text-xs">Ordem<select required className="w-full rounded border bg-background p-2" value={form.orderId} onChange={e => setForm({ ...form, orderId:e.target.value })}><option value="">Selecione</option>{data.orders.map(o => <option key={o.id} value={o.id}>{o.order_code} · {o.status}</option>)}</select></label>
        <label className="text-xs">Máquina/Posto<select required className="w-full rounded border bg-background p-2" value={form.machineId} onChange={e => setForm({ ...form, machineId:e.target.value })}><option value="">Selecione</option>{data.stations.map(s => <option key={s.id} value={s.id}>{s.cell_name} · {s.name}</option>)}</select></label>
        <label className="text-xs">Turno<select className="w-full rounded border bg-background p-2" value={form.shift} onChange={e => setForm({...form,shift:e.target.value})}>{['1º Turno','2º Turno','3º Turno'].map(t => <option key={t}>{t}</option>)}</select></label>
        <label className="text-xs">Prioridade (1 primeiro)<Input type="number" min="1" max="10" required value={form.priority} onChange={e => setForm({...form,priority:e.target.value})} /></label>
        <label className="text-xs">Sequência na máquina<Input type="number" min="1" required value={form.sequence} onChange={e => setForm({...form,sequence:e.target.value})} /></label>
        <label className="text-xs">Quantidade planejada<Input type="number" min="0.001" step="any" required value={form.quantity} onChange={e => setForm({...form,quantity:e.target.value})} /></label>
        <label className="text-xs">Unidade<select className="w-full rounded border bg-background p-2" value={form.unit} onChange={e => setForm({...form,unit:e.target.value})}>{Object.entries({pieces:'Peças',meters:'Metros',sheets:'Chapas',covers:'Capas'}).map(([v,l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <Button type="submit">Adicionar ao planejamento</Button><p className="text-xs text-muted-foreground sm:col-span-2">Seleção das primeiras {data.orders.length} de {data.count ?? '—'} ordens autorizadas por prioridade; não representa fila completa.</p>
      </form>
      <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr>{['Máquina / turno','Ordem','Prioridade','Sequência','Carga','Ação'].map(t=><th key={t} className="p-2 text-left">{t}</th>)}</tr></thead><tbody>{ordered.map(t => <tr key={t.id} className="border-t"><td className="p-2">{data.stations.find(s=>s.id===t.machineId)?.name} · {t.shift}</td><td>{data.orders.find(o=>o.id===t.orderId)?.order_code}</td><td>{t.priority}</td><td>{t.sequence}</td><td>{t.quantity} {t.unit}</td><td><Button size="sm" variant="outline" onClick={()=>setTasks(old=>old.filter(x=>x.id!==t.id))}>Remover da simulação</Button></td></tr>)}</tbody></table></div>
      <div className="grid gap-3 sm:grid-cols-2">{load.map(l=><Card key={l.key} className="p-4"><h3 className="font-bold">{l.cell} · {l.shift} · {l.unit}</h3><p>Carga {l.quantity} / capacidade {l.capacity ?? 'indisponível'}</p><p>{l.utilization == null ? l.reason : `${l.utilization.toFixed(1)}% · excesso ${l.excess}`}</p><Button asChild variant="outline" size="sm"><Link to="/celulas-metas">Revisar capacidade</Link></Button></Card>)}</div>
    </>}
  </div>;
}
