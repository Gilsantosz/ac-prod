import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PieceConstructionDetails from './PieceConstructionDetails';
import { buildPieceConstruction } from '@/lib/pieceConstructionModel.mjs';
import { loadPieceConstruction } from '@/lib/pieceConstructionService';
vi.mock('@/lib/pieceConstructionService',()=>({loadPieceConstruction:vi.fn()}));
const sector={id:'sector',accountId:'account',generation:1};
const piece={id:'piece',piece_name:'PTA SORRENTO',order_number:'147459',pcp_import_batch_id:'batch',width:700,height:400,thickness:18};
const raw=Array(33).fill('');
Object.assign(raw,{1:'Cozinha',4:'1',5:'700',6:'400',7:'18',11:'PTA SORRENTO LINEAR',13:'SOR03.0001',28:'147459',31:'100'});
const row={batch_id:'batch',row_number:1,raw_cells:raw};
const show=(props={})=>render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><PieceConstructionDetails piece={piece} sector={sector} {...props}/></QueryClientProvider>);
beforeEach(()=>loadPieceConstruction.mockResolvedValue(buildPieceConstruction(piece,[row],row)));
describe('detalhes da composição no padrão da consulta',()=>{
  it('mostra o componente de 18 mm e a falta de duas capas sem declarar montagem concluída',async()=>{
    show();
    expect(await screen.findByText('Componente separado')).toBeVisible();
    expect(screen.getByText('6 + 18 + 6 = 30 mm')).toBeVisible();
    expect(screen.getByText('SOR03.0001')).toBeVisible();
    expect(screen.getByText(/exige duas capas de 6 mm/)).toBeVisible();
    expect(screen.getByText(/não comprova a conclusão física/)).toBeVisible();
    expect(screen.getByText(/Usinagem A: Não informada/)).toBeVisible();
  });
  it('não abre consulta para reposição nem produto sem família',()=>{
    const {unmount}=show({replacementOrderId:'replacement'}); expect(loadPieceConstruction).not.toHaveBeenCalled();unmount();
    show({piece:{...piece,piece_name:'TRAVESSA MARANELO'}});expect(screen.queryByLabelText('Conjunto montado e componentes separados')).not.toBeInTheDocument();
  });
  it('identifica origem insuficiente sem indicar componente ausente como encontrado',()=>{
    show({piece:{...piece,pcp_import_batch_id:null}});
    expect(screen.getByText(/Origem PCP insuficiente/)).toBeVisible();
    expect(loadPieceConstruction).not.toHaveBeenCalled();
  });
});
