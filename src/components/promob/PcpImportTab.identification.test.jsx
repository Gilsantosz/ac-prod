import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import * as XLSX from 'xlsx';
import PcpImportTab from './PcpImportTab';
import { pcpRowIdentity } from '@/lib/pcpImportIdentity.mjs';
import { loadPcpImages, loadPcpImageRows } from '@/lib/pcpImageService';
const mock=vi.hoisted(()=>({rpc:vi.fn(),existing:[],duplicateError:null,actor:0,batchRecord:null}));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:{id:`test-actor-${mock.actor}`}})}));
vi.mock('@/lib/pcpImportPersistence',()=>({pcpImportPersistence:{load:async()=>null,savePayload:async()=>{},saveCheckpoint:async()=>{},clear:async()=>{}}}));
vi.mock('@tanstack/react-query',()=>({useQueryClient:()=>({invalidateQueries:async()=>{}})}));
vi.mock('@/lib/pcpImportLock',()=>({withPcpImportLock:async(_,operation)=>operation()}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{
 from:table=>table==='production_pieces'?{select:()=>({in:async()=>({data:mock.existing,error:mock.duplicateError})})}:{insert:()=>({select:()=>({single:async()=>({data:{id:'test-batch'}})})}),select:()=>({eq:()=>({maybeSingle:async()=>({data:mock.batchRecord})})})},
 rpc:mock.rpc,auth:{getUser:async()=>({data:{user:{id:`test-actor-${mock.actor}`}}})},storage:{from:()=>({upload:async()=>({error:null})})},
}}));
vi.mock('@/lib/pcpImageService',()=>({loadPcpImages:vi.fn().mockResolvedValue([]),loadPcpImageRows:vi.fn().mockResolvedValue([]),savePcpImages:vi.fn(),PCP_IMAGE_BUCKET:'pcp-piece-images'}));
// O preparo do lote para a Capacidade vem depois da importação e tem teste próprio (pcpImportJob, capacityLots).
vi.mock('@/lib/capacityLots',()=>({prepareImportedLot:async()=>{}}));
vi.mock('sonner',()=>({toast:{success:vi.fn(),error:vi.fn(),warning:vi.fn()}}));
beforeEach(()=>{mock.actor++;mock.batchRecord=null;mock.existing=[];mock.duplicateError=null;loadPcpImages.mockResolvedValue([]);loadPcpImageRows.mockResolvedValue([]);mock.rpc.mockReset().mockImplementation(async (name,args)=>({data:name==='create_pcp_import_batch'?{id:'test-batch'}:{success:true,batch_id:args.p_batch_id,finalized:args.p_finalize,rows_imported:6,pieces_created:6},error:null}));});
afterEach(cleanup);
const cells=(name,i=1)=>Object.assign(Array(33).fill(''),{0:'PCP',1:'AMBIENTE',2:'CLIENTE',5:'560',6:'169',7:'18',11:name,12:String(i),13:'000123.USI',15:'000123A',16:'000123B',25:'15587',26:'CORTAR-BORDEAR-USINAR',28:'143364'});
const file=(name,content)=>({name,size:content.byteLength,arrayBuffer:async()=>content});
it.each(['csv','xlsx'])('o fluxo real de %s envia os seis produtos sem etiqueta com código N e sem Marcenaria injetada',async extension=>{
 const rows=['Paileo','regua paileo','painel','painel edi','regua painel','regua painel edi'].map((name,i)=>cells(name,i+1));
 let content;
 if(extension==='csv')content=new TextEncoder().encode(rows.map(row=>row.join(';')).join('\n')).buffer;
 else {const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),'PCP');content=XLSX.write(book,{type:'array',bookType:'xlsx'});}
 render(<PcpImportTab preselectedFile={file('fixture.'+extension,content)} clearPreselected={vi.fn()}/>);
 const button=await screen.findByRole('button',{name:/Importar 1 Arquivo.*6 Peças/});
 await waitFor(()=>expect(button).toBeEnabled());
 fireEvent.click(button);await waitFor(()=>expect(mock.rpc).toHaveBeenCalledTimes(2));
 expect(mock.rpc.mock.calls[0][0]).toBe('create_pcp_import_batch');
 const [name,payload]=mock.rpc.mock.calls[1];expect(name).toBe('commit_pcp_import');
 expect(payload.p_batch_id).toBe('test-batch');
 expect(payload.p_rows).toHaveLength(6);
 for(const row of payload.p_rows)expect(row).toMatchObject({machiningCode:'000123A',machiningSideA:'000123A',machiningSideB:'000123B',pieceCode:'000123.USI',physicalBarcode:'',manualJoinery:false,route:'CORTAR-BORDEAR-USINAR'});
 expect(new Set(payload.p_rows.map(row=>row.barcode)).size).toBe(6);
 await screen.findByText('Importado');
});
it('impede uma nova importação de uma peça já existente com a identificação manual antiga',async()=>{
 mock.existing=[{piece_uid:'MARCENARIA-15587-143364-000123-USI'}];
 render(<PcpImportTab preselectedFile={file('fixture.csv',new TextEncoder().encode(cells('PaiLeo').join(';')).buffer)} clearPreselected={vi.fn()}/>);
 fireEvent.click(await screen.findByText('Pedidos, peças e validação do plano'));
 await screen.findByText(/já cadastrado.*MARCENARIA/);
 expect(screen.getByRole('button',{name:/Importar 1 Arquivo.*0 Peças/})).toBeDisabled();
 expect(mock.rpc).not.toHaveBeenCalled();
});
it('exibe erro da consulta de códigos sem iniciar uma importação',async()=>{
 mock.duplicateError={message:'consulta indisponível'};
 render(<PcpImportTab preselectedFile={file('fixture.csv',new TextEncoder().encode(cells('PaiLeo').join(';')).buffer)} clearPreselected={vi.fn()}/>);
 await screen.findByText(/Não foi possível conferir peças já importadas: consulta indisponível/);
 expect(mock.rpc).not.toHaveBeenCalled();
});
it('adota parcial legado pelo mesmo batch e reapresenta o original desde a primeira linha sem novo header',async()=>{
 const batchId='00000000-0000-4000-8000-000000000123',row=cells('Painel edi'),code=pcpRowIdentity(row,1).traceabilityCode;
 mock.existing=[{piece_uid:code,pcp_import_batch_id:batchId}];
 mock.batchRecord={id:batchId,status:'parsed',raw_xml_storage_path:'original/legacy.csv',total_parts:1};
 render(<PcpImportTab preselectedFile={file('legacy.csv',new TextEncoder().encode(row.join(';')).buffer)}
  preselectedImport={{batchId,rawXmlStoragePath:'original/legacy.csv',accountId:`test-actor-${mock.actor}`,sectorId:'legacy',generation:undefined}}
  clearPreselected={vi.fn()}/>);
 const button=await screen.findByRole('button',{name:/Importar 1 Arquivo.*1 Peças/});
 await waitFor(()=>expect(button).toBeEnabled());
 fireEvent.click(button);
 await screen.findByText('Importado');
 expect(mock.rpc).toHaveBeenCalledTimes(1);
 expect(mock.rpc).toHaveBeenCalledWith('commit_pcp_import',expect.objectContaining({p_batch_id:batchId,p_finalize:true,p_rows:[expect.objectContaining({row_number:1})]}));
});
it('retomada conhecida não libera códigos pertencentes a outro lote',async()=>{
 const batchId='00000000-0000-4000-8000-000000000123',row=cells('Painel edi'),code=pcpRowIdentity(row,1).traceabilityCode;
 mock.existing=[{piece_uid:code,pcp_import_batch_id:'00000000-0000-4000-8000-000000000456'}];
 render(<PcpImportTab preselectedFile={file('legacy.csv',new TextEncoder().encode(row.join(';')).buffer)}
  preselectedImport={{batchId,rawXmlStoragePath:'original/legacy.csv',accountId:`test-actor-${mock.actor}`,sectorId:'legacy',generation:undefined}}
  clearPreselected={vi.fn()}/>);
 fireEvent.click(await screen.findByText('Pedidos, peças e validação do plano'));
 await screen.findByText(/já cadastrado/);
 expect(screen.getByRole('button',{name:/Importar 1 Arquivo.*0 Peças/})).toBeDisabled();
 expect(mock.rpc).not.toHaveBeenCalled();
});
