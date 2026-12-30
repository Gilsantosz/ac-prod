import { plainCellName } from '@/lib/cellNames';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { INDUSTRIAL_FIELDS, industrialCell } from '@/lib/peopleIndustrialPlanning';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import VisualIcon from '@/components/ui/VisualIcon';
import '@/styles/people-reference-v3.css';

export default function PeopleIndustrialReferenceEditor({ category, row, onSave, onClose, busy }) {
  const cells=getWorkspaceContext()?.cells || [];
  const [form,setForm]=useState({...row,cell_id:industrialCell(row,cells)?.id || '',metric_unit:row.metric_unit || '',active:row.active!==false});
  const [error,setError]=useState('');
  const [saving,setSaving]=useState(false);
  const pending=busy||saving;
  const selectedCell=cells.find(cell=>cell.id===form.cell_id);
  const set=(key,value)=>setForm(current=>({...current,[key]:value}));
  const save=async(event)=>{
    event.preventDefault();
    if(pending) return;
    setError(''); setSaving(true);
    try {
      if(form.valid_from&&form.valid_until&&form.valid_until<form.valid_from) throw new Error('O último dia da vigência deve ser igual ou posterior ao início.');
      const patch={active:form.active};
      if(category!=='parameters') Object.assign(patch,{cell_id:form.cell_id,metric_unit:form.metric_unit,valid_from:form.valid_from || null,valid_until:form.valid_until || null});
      for(const [key,,type] of INDUSTRIAL_FIELDS[category] || []) {
        if(form[key]===undefined) continue;
        patch[key]=type==='text'?String(form[key]):form[key]===''?null:Number(form[key]);
        if(type!=='text'&&patch[key]!==null&&(!Number.isFinite(patch[key])||patch[key]<0)) throw new Error('Informe valores numéricos válidos e não negativos.');
      }
      if(category==='capacity') {
        patch.goal_distribution=form.goal_distribution || 'collective';
        patch.production_basis=form.production_basis || 'labor';
        if(patch.production_basis==='team') {
          patch.reference_team_size=Number(form.reference_team_size??(plainCellName(selectedCell?.name)==='Embalagem'?9:form.equipeideal));
          patch.team_rate_per_hour=form.team_rate_per_hour===''||form.team_rate_per_hour==null?null:Number(form.team_rate_per_hour);
        }
      }
      await onSave(patch);
    } catch(e){setError(e.message || 'Não foi possível salvar a referência.');}
    finally {setSaving(false);}
  };
  return <Dialog open onOpenChange={open=>!open&&!pending&&onClose()}><DialogContent className="leoflow-design-dialog people-reference-editor-v3 max-w-2xl max-h-[85vh] overflow-y-auto"><DialogHeader>
    <DialogTitle className="flex items-center gap-2"><VisualIcon kind={category} />Editar referência industrial</DialogTitle>
    <DialogDescription>A alteração fica versionada no LeoFlow. O arquivo importado permanece preservado. Metas e apontamentos produtivos continuam nos cadastros nativos.</DialogDescription>
  </DialogHeader><form onSubmit={save} className="space-y-4"><fieldset disabled={pending} className="people-form-grid">
    {category!=='parameters'&&<>
      <label>Célula vinculada<select aria-label="Célula vinculada" className="people-field" required value={form.cell_id} onChange={e=>set('cell_id',e.target.value)}><option value="">Selecione a célula do LeoFlow</option>{cells.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label>Unidade vinculada<select aria-label="Unidade vinculada" className="people-field" required value={form.metric_unit} onChange={e=>set('metric_unit',e.target.value)}><option value="">Escolha a unidade da referência</option>{[['pieces','Peças'],['sheets','Chapas'],['meters','Metros'],['covers','Capas']].map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
      {['valid_from','valid_until'].map((key,index)=><label key={key}>{index?'Último dia da vigência':'Vigente desde'}<input aria-label={index?'Último dia da vigência':'Vigente desde'} className="people-field" type="date" value={form[key]||''} onChange={e=>set(key,e.target.value)} /></label>)}
    </>}
    {category==='capacity'&&<>
      <label>Distribuição da meta<select aria-label="Distribuição da meta" className="people-field" value={form.goal_distribution||'collective'} onChange={e=>set('goal_distribution',e.target.value)}><option value="collective">Meta coletiva da célula</option><option value="equal">Dividir a meta igualmente entre os participantes</option></select></label>
      <label>Como a célula produz<select aria-label="Como a célula produz" className="people-field" value={form.production_basis || 'labor'} onChange={e=>set('production_basis',e.target.value)}><option value="labor">Taxa por hora de trabalho (pessoa-h)</option><option value="team">Produção conjunta da equipe</option></select></label>
      {form.production_basis==='team'&&<>
        <label>Equipe de referência<input aria-label="Equipe de referência do grupo" className="people-field" type="number" min="1" step="1" required value={form.reference_team_size??(plainCellName(selectedCell?.name)==='Embalagem'?9:form.equipeideal)??''} onChange={e=>set('reference_team_size',e.target.value)}/></label>
        <label>Produção por hora da equipe<input aria-label="Produção por hora da equipe" className="people-field" type="number" min="0" step="any" required value={form.team_rate_per_hour??''} onChange={e=>set('team_rate_per_hour',e.target.value)}/></label>
        <p className="text-xs text-muted-foreground sm:col-span-2">A taxa é da equipe inteira. O sistema não divide as peças entre os membros nem aumenta a capacidade automaticamente ao adicionar uma pessoa. A previsão diária usa o modelo por composição da equipe e as jornadas registradas.</p>
      </>}
    </>}
    {(INDUSTRIAL_FIELDS[category]||[]).filter(([key])=>!(category==='capacity'&&form.production_basis==='team'&&key==='produtividadepadraounidh')).map(([key,label,type])=><label key={key}>{label}<input aria-label={label} className="people-field" type={type==='text'?'text':'number'} step={type==='text'?undefined:'any'} min={type==='text'?undefined:0} value={form[key]??''} onChange={e=>set(key,e.target.value)} /></label>)}
    <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" checked={form.active} onChange={e=>set('active',e.target.checked)} />Participar do planejamento quando a base estiver ativa</label>
  </fieldset>{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}<div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={pending} onClick={onClose}>Cancelar</Button><Button type="submit" disabled={pending}>{pending?'Salvando…':'Salvar referência'}</Button></div></form></DialogContent></Dialog>;
}
