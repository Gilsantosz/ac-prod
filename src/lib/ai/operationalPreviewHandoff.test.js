import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateOperationalReport } from './aiReportService';
import { readOperationalPreview } from './operationalPreview';
import { validatePreviewCriteria } from './operationalPreviewScope';

const state=vi.hoisted(()=>({sector:null,read:vi.fn(),insert:vi.fn(),invoke:vi.fn(),audit:vi.fn()}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({ getWorkspaceContext:()=>state.sector }));
vi.mock('./aiContextService',async original=>({...await original(),fetchAiContext:state.read}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{from:()=>({insert:state.insert}),functions:{invoke:state.invoke}}}));
vi.mock('./aiAuditService',()=>({isAiSchemaUnavailable:()=>false,recordAiEvent:state.audit,recordAiRequest:state.audit}));
const user={id:'admin-1',active:true,role:'admin',name:'Gestão sintética'};
const filters={startDate:'2026-10-01',endDate:'2026-10-30',cells:['Corte','Bordo']};
const origin={sectorId:'lsm'};
const context=produced=>({filters,generatedAt:'2026-10-30T21:00:00Z',entries:[{id:'r1',date:'2026-10-05',cell:'Corte',lot_code:'ATUAL',produced,target:20},{id:'r2',date:'2026-10-18',cell:'Bordo',lot_id:'ativo',produced:1,target:2}],lots:[{id:'ativo',lot_code:'ATUAL'},{id:'antigo',lot_code:'FORA-DO-PERIODO'}],occurrences:[],qualityNonconformities:[],qualityActions:[],sources:[],warnings:[],goals:[]});
beforeEach(()=>{
  state.sector={id:'lsm',active:true,generation:2,accountId:user.id,cells:[{name:'Corte',active:true},{name:'Bordo',active:true},{name:'Inativa',active:false}]};
  state.audit.mockReset();state.invoke.mockReset();state.read.mockReset();state.insert.mockReset().mockImplementation(()=>({select:()=>({maybeSingle:async()=>({data:{id:'job-sintetico'},error:null})})}));
});
describe('passagem autorizada da prévia para uma nova geração',()=>{
  it('mantém duas células e apenas o lote com atividade, reconsulta a janela e só registra após gerar explicitamente',async()=>{
    state.read.mockResolvedValueOnce(context(9)).mockResolvedValueOnce(context(12));
    const preview=await readOperationalPreview({user,sectorId:origin.sectorId,...filters});
    expect(preview.analysis.kpis).toMatchObject({lots:1,produced:10});
    expect(state.insert).not.toHaveBeenCalled();
    const generated=await generateOperationalReport({user,filters,previewOrigin:origin,reportType:'production_summary',format:'pdf'});
    expect(state.read.mock.calls[1]).toEqual([{...filters,allHistory:false},user]);
    expect(generated.analysis.kpis).toMatchObject({lots:1,produced:13});
    expect(generated.context.lots.map(row=>row.lot_code)).toEqual(['ATUAL']);
    expect(state.insert).toHaveBeenCalledWith(expect.objectContaining({filters,options:{lotScope:'activity_in_period'},snapshot:expect.objectContaining({counts:{entries:2,occurrences:0,lots:1}})}));
    expect(state.invoke).not.toHaveBeenCalled();
  });
  it('preserva a seleção de lotes do fluxo padrão',async()=>{
    state.read.mockResolvedValue(context(9));
    const generated=await generateOperationalReport({user,filters,reportType:'production_summary',format:'pdf'});
    expect(generated.context.lots.map(lot=>lot.id)).toEqual(['ativo','antigo']);
    expect(generated.options.lotScope).toBeUndefined();
  });
  it.each([
    ['setor divergente',{sectorId:'cs'},filters],
    ['célula externa',origin,{...filters,cells:['Corte','Outra célula']}],
    ['célula inativa',origin,{...filters,cells:['Inativa']}],
    ['vazio não significa tudo',origin,{...filters,cells:[]}],
    ['período amplo',origin,{...filters,startDate:'2001-01-01'}],
    ['data que não existe',origin,{...filters,startDate:'2026-02-30'}],
  ])('bloqueia parâmetros adulterados (%s) no destino e no serviço',async(_label,previewOrigin,changed)=>{
    expect(()=>validatePreviewCriteria({user,sector:state.sector,sectorId:previewOrigin.sectorId,...changed})).toThrow();
    await expect(generateOperationalReport({user,filters:changed,previewOrigin,format:'pdf'})).rejects.toThrow();
    expect(state.read).not.toHaveBeenCalled();expect(state.insert).not.toHaveBeenCalled();
  });
  it('recusa uma conta diferente e um perfil sem permissão, mesmo com datas e células válidas',async()=>{
    for (const viewer of [{...user,id:'outra-conta'},{...user,role:'operator',permissions:{ai_operations:false}}]) {
      await expect(generateOperationalReport({user:viewer,filters,previewOrigin:origin,format:'pdf'})).rejects.toThrow('acesso mudou');
    }
    expect(state.read).not.toHaveBeenCalled();expect(state.insert).not.toHaveBeenCalled();
  });
  it('não registra quando a autorização ou o setor muda durante a leitura',async()=>{
    state.read.mockImplementation(async()=>{state.sector={...state.sector,generation:3};return context(10);});
    await expect(generateOperationalReport({user,filters,previewOrigin:origin,format:'pdf'})).rejects.toThrow('mudou durante a geração');
    expect(state.insert).not.toHaveBeenCalled();expect(state.invoke).not.toHaveBeenCalled();
  });
});
