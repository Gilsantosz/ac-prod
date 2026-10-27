import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const mock = vi.hoisted(() => ({ context: null, user: null, generation: 0, closed: new Set(), preview: vi.fn(), confirm: vi.fn(), apply: vi.fn(), get: vi.fn(), stop: vi.fn(), refresh: vi.fn() }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: mock.user }) }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: mock.context }) }));
vi.mock('@/components/consultation/ExternalPackagingPanel', () => ({ default: () => null }));
vi.mock('@/lib/exportOrderConsultation', () => ({ exportOrderConsultationPdf: vi.fn() }));
vi.mock('@/lib/exportPieceLabels', () => ({ exportPieceLabels: vi.fn() }));
vi.mock('@/lib/consultationReplacementService', () => ({ canRequestConsultationReplacements: async () => false, requestConsultationReplacements: vi.fn(), MAX_CONSULTATION_REPLACEMENTS: 200 }));
vi.mock('@/lib/orderConsultationService', () => ({
  listOngoingConsultationLots: async () => ({ sector_id: mock.context.id, sector_generation: mock.context.generation, options: [1,2].filter(n => !mock.closed.has(id(n))).map(n => ({kind:'general_lot',id:id(n),code:'15944',context:`arquivo-${n}.csv`,created_at:'2026-10-27T12:00:00Z'})),has_more:false }),
  searchOrderConsultation: async () => ({options:[]}),
  loadOrderConsultation: async target => ({found:true,sector_id:mock.context.id,as_of:'2026-10-27T12:00:00Z',rows:[],target:{...target,code:'PEDIDO-1',completion_batches:[1,2].map(n=>({id:id(n),general_lot_code:'15944',file_name:`arquivo-${n}.csv`}))}}),
}));
vi.mock('@/lib/adminBatchCompletionService', async original => ({ ...await original(),
  previewAdminBatchCompletion: mock.preview, confirmAdminBatchCompletion: mock.confirm,
  applyAdminBatchCompletionChunk: mock.apply, getAdminBatchCompletion: mock.get,
  stopAdminBatchCompletion: mock.stop, refreshAfterAdminBatchCompletion: mock.refresh,
  assertAdminBatchCompletionScope: scope => {
    if (scope.generation !== mock.context?.generation || scope.sectorId !== mock.context?.id || mock.user?.role !== 'admin') throw new Error('O setor ou a conta mudou.');
  },
}));
import OrderConsultation from './OrderConsultation';
function job(batchId, state='preview') {
  return {job_id:id(700),batch_id:batchId,sector_id:mock.context.id,created_by:mock.user.id,source_kind:'admin_confirmation',
    batch:{id:batchId,general_lot_code:'15944',...(state==='completed'?{production_closed_at:'2026-10-27T12:30:00Z'}:{})},
    state,processed:state==='completed'?2:0,total:2,fingerprint:'server-fingerprint',confirmation_text:'ENCERRAR 15944',
    summary:{total_pieces:2,pending_steps:4,errors:[],can_apply:state==='preview',can_resume:state==='applying'}};
}
function mount(entry='/consulta-pedidos') {
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  const tree=()=> <QueryClientProvider client={client}><MemoryRouter initialEntries={[entry]}><OrderConsultation/></MemoryRouter></QueryClientProvider>;
  const view=render(tree());return {...view,redraw:()=>view.rerender(tree())};
}
beforeEach(()=>{
  vi.clearAllMocks();mock.generation++;mock.closed.clear();
  mock.user={id:id(900),role:'admin',active:true};
  mock.context={id:id(901),accountId:mock.user.id,generation:mock.generation,name:'LSM'};
  mock.preview.mockImplementation(async batchId=>job(batchId));
  mock.confirm.mockImplementation(async preview=>job(preview.batch.id,'applying'));
  mock.apply.mockImplementation(async current=>{mock.closed.add(current.batch.id);return job(current.batch.id,'completed');});
  mock.refresh.mockImplementation(async client=>{await client.invalidateQueries();return true;});
});
it('selects the exact import UUID, requires review and keeps the receipt after its card leaves the ongoing list',async()=>{
  mount();
  fireEvent.click((await screen.findAllByRole('button',{name:'Selecionar lote 15944 para baixa sem arquivo'}))[1]);
  const selection=screen.getByRole('region',{name:'Baixa do lote selecionado'});
  expect(selection).toHaveTextContent('arquivo-2.csv');
  expect(mock.preview).not.toHaveBeenCalled();expect(mock.confirm).not.toHaveBeenCalled();
  fireEvent.click(within(selection).getByRole('button',{name:'Dar baixa sem arquivo do lote 15944'}));
  const reason=await screen.findByLabelText('Motivo do encerramento');
  expect(mock.preview.mock.calls[0][0]).toBe(id(2));
  expect(mock.apply).not.toHaveBeenCalled();
  fireEvent.change(reason,{target:{value:'Lote já encerrado no Promob, sem arquivo disponível.'}});
  fireEvent.change(screen.getByLabelText('Digite ENCERRAR 15944'),{target:{value:'ENCERRAR 15944'}});
  fireEvent.click(screen.getByRole('button',{name:'Confirmar encerramento do lote'}));
  await screen.findByText(/Produção encerrada\. O lote/);
  expect(mock.confirm).toHaveBeenCalledOnce();expect(mock.apply).toHaveBeenCalledOnce();
  await waitFor(()=>expect(screen.getAllByRole('button',{name:'Selecionar lote 15944 para baixa sem arquivo',hidden:true})).toHaveLength(1));
  expect(screen.getByRole('dialog')).toBeVisible();
  expect(screen.getByRole('region',{name:'Baixa do lote selecionado',hidden:true})).toBeInTheDocument();
});
it.each(['manager','operator'])('does not offer the closure or query a preview for %s',async role=>{
  mock.user.role=role;mount();await screen.findAllByText('arquivo-1.csv');
  expect(screen.queryByRole('button',{name:/Selecionar lote.*baixa/})).not.toBeInTheDocument();
  expect(mock.preview).not.toHaveBeenCalled();
});
it('offers the related general lots from an order and states that the operation includes every order in that lot',async()=>{
  mount(`/consulta-pedidos?kind=order&id=${id(800)}`);
  const section=await screen.findByRole('region',{name:'Baixa sem arquivo dos lotes desta consulta'});
  fireEvent.click(within(section).getAllByRole('button',{name:/Selecionar lote/})[0]);
  expect(screen.getByRole('region',{name:'Baixa do lote selecionado'})).toHaveTextContent('incluindo todos os pedidos vinculados');
  expect(mock.preview).not.toHaveBeenCalled();expect(mock.confirm).not.toHaveBeenCalled();
});
it('removes the selected batch immediately on a sector change and ignores its late preview',async()=>{
  let release;mock.preview.mockReturnValue(new Promise(resolve=>{release=resolve;}));
  const view=mount();fireEvent.click((await screen.findAllByRole('button',{name:/Selecionar lote/}))[0]);
  fireEvent.click(screen.getByRole('button',{name:'Dar baixa sem arquivo do lote 15944'}));
  mock.context={...mock.context,id:id(902),generation:++mock.generation};view.redraw();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.queryByRole('region',{name:'Baixa do lote selecionado'})).not.toBeInTheDocument();
  release(job(id(1)));await waitFor(()=>expect(mock.confirm).not.toHaveBeenCalled());
  expect(mock.apply).not.toHaveBeenCalled();
});
