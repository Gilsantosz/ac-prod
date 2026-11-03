import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
const state = vi.hoisted(()=>({rows:[],scope:{id:'lsm',cells:[]}}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{}}));
vi.mock('@/hooks/usePeopleCapacityResources',()=>({usePeopleCapacityResources:()=>({rows:state.rows,data:{state:'ready'},isLoading:false})}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>state.scope}));
import PeopleRecordEditor from './PeopleRecordEditor';

const model = {id:'model',cell_id:'cut',cell_name:'Corte',shift:'1º Turno',metric_unit:'pieces',model_type:'linear',rate_per_labor_hour:10,
  min_staff:1,valid_from:'2026-01-01',validation_status:'validated',calibration_source:'Estudo conferido',team_curve:[],required_skill_ids:[],revision:4};
function show(record=model){
  const command=vi.fn().mockResolvedValue({id:'model'});
  render(<PeopleRecordEditor entity="capacity_model" record={record} workspace={{command,data:{sector_id:'lsm',cells:state.scope.cells,permissions:{manage_schedules:true},config:{},capacity_models:[record]}}} onClose={vi.fn()} />);
  return command;
}
beforeEach(()=>{state.scope.cells=[{id:'cut',name:'Corte'},{id:'edge',name:'Bordo'}];state.rows=[{id:'machine-cut',name:'Seccionadora',cell_id:'cut',active:true},{id:'machine-edge',name:'Coladeira',cell_id:'edge',active:true}];});
describe('vínculo do modelo com recurso autorizado',()=>{
  it('envia a máquina escolhida pelo mesmo comando/revisão existente',async()=>{
    const command=show();const user=userEvent.setup();
    await user.selectOptions(await screen.findByLabelText('Máquina ou posto'),'machine-cut');
    expect(screen.queryByRole('option',{name:'Coladeira'})).not.toBeInTheDocument();
    await user.click(screen.getByRole('button',{name:/Salvar/}));
    await waitFor(()=>expect(command).toHaveBeenCalledWith(expect.objectContaining({entity:'capacity_model',expectedRevision:4,payload:expect.objectContaining({id:'model',machine_id:'machine-cut',cell_id:'cut'})})));
  });
  it('trocar a célula remove o recurso anterior; a opção compartilhada continua explícita',async()=>{
    show({...model,machine_id:'machine-cut'});const user=userEvent.setup();
    expect(await screen.findByLabelText('Máquina ou posto')).toHaveValue('machine-cut');
    await user.selectOptions(screen.getByLabelText('Célula *'),'edge');
    expect(screen.getByLabelText('Máquina ou posto')).toHaveValue('');
    expect(screen.queryByRole('option',{name:'Seccionadora'})).not.toBeInTheDocument();
    expect(screen.getByRole('option',{name:'Capacidade compartilhada da célula'})).toBeInTheDocument();
    expect(screen.getByRole('option',{name:'Coladeira'})).toBeInTheDocument();
  });
});
