import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import OperationalReportPreviewPage from './OperationalReportPreviewPage';

const state = vi.hoisted(() => ({ read: vi.fn(), user:{}, sector:{} }));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:state.user})}));
vi.mock('@/components/sectors/SectorWorkspace',()=>({useSectorWorkspace:()=>({context:state.sector})}));
vi.mock('@/lib/ai/operationalPreview',()=>({readOperationalPreview:state.read}));
vi.mock('@/lib/reports/reportExportService',()=>({exportOperationalReport:vi.fn()}));
const mount = () => render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MemoryRouter><OperationalReportPreviewPage /></MemoryRouter></QueryClientProvider>);
describe('consulta operacional por setor',()=>{
  beforeEach(()=>{
    state.user={id:'leitor',role:'admin',active:true};
    state.sector={id:'setor-a',generation:1,cells:[{name:'Corte',active:true},{name:'Bordo',active:true},{name:'Desativada',active:false}]};
    state.read.mockReset().mockResolvedValue({mode:'preview',title:'Relatório Operacional — Produção e Eficiência',generatedAt:'2026-10-01T12:00:00Z',options:{includeCharts:true,includeLots:true},context:{warnings:[],lots:[]},analysis:{kpis:{produced:0,records:0,lots:0},insights:[],recommendations:[],byCell:[]}});
  });
  it('abre sem gerar um documento e restringe a consulta e a solicitação ao recorte escolhido',async()=>{
    mount();
    expect(await screen.findByText('Prévia · sem registro no histórico')).toBeVisible();
    expect(screen.getByRole('button',{name:'Enviar',exact:true})).toBeDisabled();
    expect(state.read.mock.calls[0][0].cells).toEqual(['Corte','Bordo']);
    const params = new URL(screen.getByRole('link',{name:'Solicitar versão para envio'}).href).searchParams;
    expect(params.getAll('cell')).toEqual(['Corte','Bordo']);
    expect(params.get('source')).toBe('operational-preview');
    expect(params.get('sector')).toBe('setor-a');
    fireEvent.change(screen.getByLabelText('Data de referência do relatório'),{target:{value:'2026-10-31'}});
    fireEvent.change(screen.getByLabelText('Período do relatório operacional'),{target:{value:'7'}});
    fireEvent.change(screen.getByLabelText('Célula do relatório operacional'),{target:{value:'Bordo'}});
    await waitFor(()=>expect(state.read).toHaveBeenLastCalledWith({user:state.user,sectorId:'setor-a',cells:['Bordo'],startDate:'2026-10-25',endDate:'2026-10-31'}));
    expect(screen.getByRole('link',{name:'Solicitar versão para envio'})).toHaveAttribute('href','/ia-operacional?tab=request&source=operational-preview&sector=setor-a&from=2026-10-25&to=2026-10-31&cell=Bordo');
  });
  it('não consulta dados sem células autorizadas',()=>{
    state.sector={id:'setor-vazio',generation:2,cells:[]};
    mount();
    expect(screen.getByText('Nenhuma célula autorizada disponível neste setor.')).toBeVisible();
    expect(state.read).not.toHaveBeenCalled();
  });
  it('não inicia consulta de dados para um visitante sem permissão do Copilot',()=>{
    state.user=null;
    mount();
    expect(screen.getByRole('alert')).toHaveTextContent('Acesso restrito');
    expect(state.read).not.toHaveBeenCalled();
  });
});
