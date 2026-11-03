import { MemoryRouter } from 'react-router-dom';
import { act, fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PeopleVacationAutoPlanner from './PeopleVacationAutoPlanner';
import { PeopleStatus } from './PeopleShared';
const render=node=>rtlRender(node,{wrapper:MemoryRouter});
const state = vi.hoisted(() => ({ data: null, goalsLoading:false }));
vi.mock('@/hooks/usePeopleDashboardSources', () => ({ usePeopleDashboardSources: () => ({ production: { state:'unavailable',complete:false } }) }));
vi.mock('@/hooks/usePeopleWorkspace', () => ({ usePeopleWorkspace: () => ({ data: state.data, goalsLoading:state.goalsLoading, scope: { id: 'LSM', generation: 1 }, user: { id: 'manager' }, refetch: vi.fn() }) }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 'LSM', name: 'LSM' }) }));

afterEach(()=>{vi.unstubAllGlobals();state.goalsLoading=false;});

describe('vacation generator review and period colors', () => {
  it('generates suggestions and explicit staffing impact without saving; invalidates them on a new revision', () => {
    state.data = { sector_id: 'LSM', config: { revision: 1 }, employees: ['Ana', 'Bruno'].map(id => ({ id, name: id, active: true, source_details: { cell_name: 'Corte', shift: '1º Turno' } })), vacations: [] };
    const onUse = vi.fn();
    const props = { filters: { from: '2026-11-01', to: '2026-11-06', cells: [], shifts: [] }, onUse };
    const { rerender } = render(<PeopleVacationAutoPlanner {...props} />);
    const details = screen.getByText('Gerador automático de férias').closest('details');
    details.open = true; fireEvent(details, new Event('toggle'));
    fireEvent.change(screen.getByLabelText('Dias por colaborador'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gerar melhores datas' }));
    expect(screen.getByRole('status')).toHaveTextContent('2 sugestões geradas');
    expect(screen.getByText('Impacto previsto por célula e turno')).toBeVisible();
    expect(onUse).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Revisar para salvar' })[0]);
    expect(onUse).toHaveBeenCalledWith(expect.objectContaining({ employee_id: 'Ana', start_date: '2026-11-01', end_date: '2026-11-03' }));
    state.data = { ...state.data, config: { revision: 2 } };
    rerender(<PeopleVacationAutoPlanner {...props} />);
    expect(screen.queryByText('2 sugestões geradas')).not.toBeInTheDocument();
  });
  it('waits for goal loading and invalidates suggestions when the goal context changes without a people revision',()=>{
    state.data={sector_id:'LSM',config:{revision:1},employees:[{id:'Ana',name:'Ana',active:true,source_details:{cell_name:'Corte',shift:'1º Turno'}}],vacations:[],goalContext:{goals:[],calendar:[]}};
    state.goalsLoading=true;
    const props={standalone:true,filters:{from:'2026-11-01',to:'2026-11-06',cells:[],shifts:[]},onUse:vi.fn()};
    const {rerender}=render(<PeopleVacationAutoPlanner {...props} />);
    fireEvent.change(screen.getByLabelText('Dias por colaborador'),{target:{value:'3'}});
    expect(screen.getByRole('button',{name:'Gerar melhores datas'})).toBeDisabled();
    state.goalsLoading=false;rerender(<PeopleVacationAutoPlanner {...props} />);
    fireEvent.click(screen.getByRole('button',{name:'Gerar melhores datas'}));
    expect(screen.getByText('1 sugestões geradas',{exact:true})).toBeVisible();
    state.data={...state.data,goalContext:{goals:[{id:'updated-goal',target:250,capacity:320}],calendar:[]}};
    rerender(<PeopleVacationAutoPlanner {...props} />);
    expect(screen.queryByText('1 sugestões geradas',{exact:true})).not.toBeInTheDocument();
    expect(props.onUse).not.toHaveBeenCalled();
  });
  it('cancels the local production worker without accepting a late result or saving a proposal',()=>{
    const instances=[];
    vi.stubGlobal('Worker',class { constructor(){instances.push(this);this.terminate=vi.fn();} postMessage(message){this.message=message;} });
    state.data={sector_id:'LSM',config:{revision:1},employees:[{id:'Ana',name:'Ana',active:true,source_details:{cell_name:'Corte',shift:'1º Turno'}}],vacations:[]};
    const onUse=vi.fn();
    render(<PeopleVacationAutoPlanner standalone filters={{from:'2026-11-01',to:'2026-11-06',cells:[],shifts:[]}} onUse={onUse} />);
    fireEvent.change(screen.getByLabelText('Dias por colaborador'),{target:{value:'3'}});
    fireEvent.click(screen.getByRole('button',{name:'Gerar melhores datas'}));
    expect(instances).toHaveLength(1);
    const current=instances[0];expect(current.message.params).toMatchObject({days:'3',from:'2026-11-01',to:'2026-11-06'});
    fireEvent.click(screen.getByRole('button',{name:'Cancelar geração'}));
    expect(current.terminate).toHaveBeenCalled();expect(screen.getByRole('alert')).toHaveTextContent('Nenhuma sugestão foi salva');
    current.onmessage({data:{requestId:current.message.requestId,result:{suggestions:[{name:'Late result'}]}}});
    expect(screen.queryByText('Late result')).not.toBeInTheDocument();expect(onUse).not.toHaveBeenCalled();
  });
  it.each([['goal_deficit','Exposição à meta'],['model_loss','Perda pelo modelo · meta/carga não comparável']])('identifies %s in the production review without saving', (basis,label)=>{
    let current;
    vi.stubGlobal('Worker',class {constructor(){current=this;this.terminate=vi.fn();}postMessage(message){this.message=message;}});
    state.data={sector_id:'LSM',config:{revision:1},employees:[{id:'Ana',name:'Ana',active:true,source_details:{cell_name:'Corte',shift:'1º Turno'}}],vacations:[]};
    const onUse=vi.fn();
    render(<PeopleVacationAutoPlanner standalone filters={{from:'2026-11-01',to:'2026-11-06',cells:[],shifts:[]}} onUse={onUse} />);
    fireEvent.change(screen.getByLabelText('Dias por colaborador'),{target:{value:'3'}});
    fireEvent.click(screen.getByRole('button',{name:'Gerar melhores datas'}));
    const suggestion={employee_id:'Ana',name:'Ana',start_date:'2026-11-01',end_date:'2026-11-03',days:3,impact:[{cell:'Corte'}],production_ranked:true,production_candidates:4,production_impact:{score_basis:basis,score:.05,rows:[],pending:[]}};
    act(()=>current.onmessage({data:{requestId:current.message.requestId,result:{suggestions:[suggestion],groups:[],skipped:[],before:1,after:0}}}));
    fireEvent.click(screen.getByText('Conferir modelos, amostra e impacto por recurso',{selector:'summary'}));
    expect(screen.getByText(label,{exact:true})).toBeVisible();
    expect(screen.getByRole('button',{name:'Revisar para salvar'})).toBeEnabled();
    expect(onUse).not.toHaveBeenCalled();
  });
  it('keeps an empty native date editable and prevents generation without a valid window',()=>{
    state.data={sector_id:'LSM',config:{revision:1},employees:[],vacations:[]};
    render(<PeopleVacationAutoPlanner standalone filters={{from:'2026-11-01',to:'2026-11-06',cells:[],shifts:[]}} onUse={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Início da janela'),{target:{value:''}});
    expect(screen.getByRole('alert')).toHaveTextContent('Defina uma janela válida');
    expect(screen.getByRole('button',{name:'Gerar melhores datas'})).toBeDisabled();
  });
  it('links missing production prerequisites to the authorized existing editors with the selected context',()=>{
    state.data={sector_id:'LSM',config:{revision:1},permissions:{manage_schedules:true},employees:[{id:'Ana',name:'Ana',active:true,source_details:{cell_name:'Corte',shift:'1º Turno'}}],vacations:[]};
    render(<PeopleVacationAutoPlanner standalone filters={{from:'2026-11-01',to:'2026-11-06',cells:['Corte'],shifts:['1º Turno']}} onUse={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Dias por colaborador'),{target:{value:'3'}});
    fireEvent.click(screen.getByRole('button',{name:'Gerar melhores datas'}));
    const target=new URL(screen.getByRole('link',{name:'Configurar jornadas'}).getAttribute('href'),'https://local.test');
    expect(target.pathname).toBe('/capacidade-pessoas');expect(target.searchParams.get('editor')).toBe('schedule');
    expect(target.searchParams.get('from')).toBe('2026-11-01');expect(target.searchParams.get('cell')).toBe('Corte');expect(target.searchParams.get('shift')).toBe('1º Turno');expect(target.searchParams.get('sector')).toBe('LSM');
    expect(screen.getByRole('link',{name:'Configurar modelos de capacidade'})).toHaveAttribute('href',expect.stringContaining('editor=capacity_model'));
  });
  it.each([
    ['in_progress', 'Em andamento', 'text-emerald-700'],
    ['completed', 'Concluída', 'text-blue-700'],
    ['cancelled', 'Cancelado', 'text-red-700'],
    ['scheduled', 'Agendado', 'text-amber-800'],
  ])('shows %s as written text with the requested color', (status, text, tone) => {
    render(<PeopleStatus status={status}>{text}</PeopleStatus>);
    expect(screen.getByText(text)).toHaveClass(tone);
  });
});
