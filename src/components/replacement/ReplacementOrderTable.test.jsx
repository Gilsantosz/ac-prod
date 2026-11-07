import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import ReplacementOrderTable, { replacementOpenTime } from './ReplacementOrderTable';
vi.mock('./ReplacementPieceDetailDialog',()=>({default:({order,open,onOpenChange,onPrint,onApprove})=>open?<div role="dialog" aria-label="Detalhes da peça"><section aria-label="Detalhes da peça de reposição">{order.reason}</section><button onClick={()=>onPrint(order)}>Imprimir etiqueta</button>{onApprove&&<button onClick={()=>onApprove(order)}>Aprovar reposição</button>}<button onClick={()=>onOpenChange(false)}>Fechar</button></div>:null}));
const order={id:'r1',replacement_code:'REP-REAL',status:'requested',priority:'high',created_at:'2026-10-15T12:00:00Z',general_lot_code:'15921',order_number:'146390',reason:'Peça não embalada na lista externa',original_piece:{traceability_code:'10093116',piece_code:'ITEM-N-FUN01',machining_side_a:'FUN01023A',machining_side_b:'FUN01023B',piece_name:'FUNDO',length:986.5,width:2500,thickness:6,material:'MDF',color:'Branco'}};
function setup(permissions={}){const props={orders:[order],selectedIds:[],onToggleSelect:vi.fn(),onPrint:vi.fn(),onApprove:vi.fn(),onRelease:vi.fn(),onReport:vi.fn(),onHistory:vi.fn(),onComplete:vi.fn(),onCancel:vi.fn(),userPermissions:permissions};render(<MemoryRouter><ReplacementOrderTable {...props}/></MemoryRouter>);return props;}
describe('fila compacta de reposição',()=>{
 it('mostra dados reais e abre os detalhes sem executar aprovação',async()=>{const props=setup({approve_replacements:true});expect(screen.getByText('15921')).toBeInTheDocument();expect(screen.getByText('146390')).toBeInTheDocument();expect(screen.getByText('10093116')).toBeInTheDocument();expect(screen.getByText(/Usinagem: A: FUN01023A · B: FUN01023B/)).toBeInTheDocument();expect(screen.queryByText(/Usinagem:.*ITEM-N-FUN01/)).toBeNull();expect(screen.queryByRole('region',{name:'Detalhes da peça de reposição'})).toBeNull();await userEvent.click(screen.getByRole('button',{name:'Analisar'}));expect(screen.getByRole('region',{name:'Detalhes da peça de reposição'})).toBeInTheDocument();expect(props.onApprove).not.toHaveBeenCalled();await userEvent.click(screen.getByRole('button',{name:'Imprimir etiqueta'}));expect(props.onPrint).toHaveBeenCalledWith(order);await userEvent.click(screen.getByRole('button',{name:'Analisar'}));expect(screen.getByRole('dialog',{name:'Detalhes da peça'})).toBeInTheDocument();await userEvent.click(screen.getByRole('button',{name:'Aprovar reposição'}));expect(props.onApprove).toHaveBeenCalledWith(order);});
 it('seleciona somente a linha escolhida e mantém ações operacionais no menu',async()=>{const props=setup();await userEvent.click(screen.getByRole('checkbox'));expect(props.onToggleSelect).toHaveBeenCalledWith('r1');await userEvent.click(screen.getByRole('button',{name:'Mais ações de REP-REAL'}));expect(screen.queryByRole('menuitem',{name:'Aprovar reposição'})).toBeNull();await userEvent.click(screen.getByRole('menuitem',{name:'Imprimir etiqueta'}));expect(props.onPrint).toHaveBeenCalledWith(order);});
 it('calcula tempo aberto e usa a data de conclusão para registros encerrados',()=>{expect(replacementOpenTime(order,Date.parse('2026-10-17T16:00:00Z'))).toEqual({text:'2 d 4 h',delayed:true});expect(replacementOpenTime({...order,status:'completed',completed_at:'2026-10-15T14:00:00Z'})).toEqual({text:'2 h',delayed:false});});
 it('só expõe liberação direta para a ordem aprovada e usuário autorizado',async()=>{
  const approved={...order,status:'approved'};const onRelease=vi.fn();const props={orders:[approved],selectedIds:[],onToggleSelect:vi.fn(),onRelease,userPermissions:{}};
  const {rerender}=render(<MemoryRouter><ReplacementOrderTable {...props}/></MemoryRouter>);
  expect(screen.queryByRole('button',{name:'Liberar para produção',exact:true})).not.toBeInTheDocument();
  rerender(<MemoryRouter><ReplacementOrderTable {...props} userPermissions={{manage_replacements:true}}/></MemoryRouter>);
  await userEvent.click(screen.getByRole('button',{name:'Liberar para produção',exact:true}));
  expect(onRelease).toHaveBeenCalledWith(approved);
  expect(screen.getByRole('button',{name:'Detalhes de REP-REAL'})).toBeInTheDocument();
 });
});
