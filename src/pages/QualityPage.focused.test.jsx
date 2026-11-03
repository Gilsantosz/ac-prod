import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import QualityPage from './QualityPage';
const state = vi.hoisted(()=>({ metrics: vi.fn(), ncs:vi.fn() }));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:{id:'quality-read',role:'admin'}})}));
vi.mock('@/components/sectors/SectorWorkspace',()=>({useSectorWorkspace:()=>({context:{id:'lsm',generation:1,cells:[{id:'1',name:'Corte'}]}})}));
vi.mock('@/lib/qualityService',async (getOriginal)=>({...await getOriginal(),getQualityDashboardMetrics:state.metrics,getNonconformities:state.ncs}));
const metricRow={date:'2026-10-03',sampleSize:100,rejected:2,defects:1,p:.02,u:.01,pBar:.02,uBar:.01,ucl:.08,lcl:0,uclU:.04,lclU:0};
const nc={id:'nc-id',nc_code:'NC-100',defect_name:'Furo fora de medida',created_at:'2026-10-03T12:00:00Z',status:'open',cell_name:'Corte',severity:'critical',actions:[{id:'action',what:'Ajustar broca',created_at:'2026-10-03T12:05:00Z',status:'in_progress'}]};
function mount(tab) {
  return render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MemoryRouter initialEntries={[tab === 'spc' ? '/qualidade/controle-estatistico' : '/qualidade/nao-conformidades']}><QualityPage initialTab={tab} /></MemoryRouter></QueryClientProvider>);
}
beforeEach(()=>{
  state.metrics.mockReset().mockResolvedValue({pChartData:[metricRow],rawNCs:[nc],byCellData:[],sixMData:[],paretoData:[]});
  state.ncs.mockReset().mockResolvedValue({nonconformities:[nc],count:1});
});
describe('destinos dedicados de qualidade',()=>{
  it('parte das cartas, consulta inspeções e abre o plano da NC selecionada nas ações',async()=>{
    const user = userEvent.setup();
    mount('spc');
    expect(screen.getByRole('heading',{name:'Controle Estatístico',exact:true})).toBeVisible();
    await user.click(screen.getByRole('button',{name:'Inspeções',exact:true}));
    expect(screen.getByRole('heading',{name:'Inspeções por dia'})).toBeVisible();
    expect(await screen.findByText('98',{exact:true})).toBeVisible();
    await user.click(screen.getByRole('button',{name:'Ações',exact:true}));
    await user.click(await screen.findByRole('button',{name:'Abrir plano',exact:true}));
    expect(screen.getByRole('heading',{name:'Não Conformidades & 5W2H',exact:true})).toBeVisible();
    expect(await screen.findByRole('region',{name:'Plano de ação de NC-100'})).toBeVisible();
  });
  it('aplica severidade e posto na consulta da lista',async()=>{
    const user = userEvent.setup();
    mount('ncs');
    expect(await screen.findByText('NC-100')).toBeVisible();
    await user.selectOptions(screen.getByLabelText('Severidade da não conformidade'),'critical');
    await user.selectOptions(screen.getByLabelText('Célula da qualidade'), 'Corte');
    await waitFor(()=>expect(state.ncs).toHaveBeenLastCalledWith(expect.objectContaining({severity:'critical',cellName:'Corte'})));
  });
});
