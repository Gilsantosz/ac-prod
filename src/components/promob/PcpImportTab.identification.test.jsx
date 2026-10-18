import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import * as XLSX from 'xlsx';
import PcpImportTab from './PcpImportTab';
import { loadPcpImages, loadPcpImageRows } from '@/lib/pcpImageService';
import { invalidatePcpImportSessions } from '@/lib/pcpImportSession.mjs';
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:{id:'test-actor'}})}));
const mock=vi.hoisted(()=>({rpc:vi.fn(),existing:[],duplicateError:null}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{
 from:table=>table==='production_pieces'?{select:()=>({in:async()=>({data:mock.existing,error:mock.duplicateError})})}:{insert:()=>({select:()=>({single:async()=>({data:{id:'test-batch'}})})})},
 rpc:mock.rpc,auth:{getUser:async()=>({data:{user:{id:'test-actor'}}})},storage:{from:()=>({upload:async()=>({error:null})})},
}}));
vi.mock('@/lib/pcpImageService',()=>({loadPcpImages:vi.fn().mockResolvedValue([]),loadPcpImageRows:vi.fn().mockResolvedValue([]),savePcpImages:vi.fn(),PCP_IMAGE_BUCKET:'pcp-piece-images'}));
vi.mock('sonner',()=>({toast:{success:vi.fn(),error:vi.fn(),warning:vi.fn()}}));
beforeEach(()=>{invalidatePcpImportSessions(null);mock.existing=[];mock.duplicateError=null;loadPcpImages.mockResolvedValue([]);loadPcpImageRows.mockResolvedValue([]);mock.rpc.mockReset().mockImplementation(async name=>({data:name==='create_pcp_import_batch'?{id:'test-batch'}:{pieces_created:6},error:null}));});
afterEach(()=>{cleanup();invalidatePcpImportSessions(null);});
const cells=(name,i=1)=>Object.assign(Array(33).fill(''),{0:'PCP',1:'AMBIENTE',2:'CLIENTE',5:'560',6:'169',7:'18',11:name,12:String(i),13:'000123.USI',25:'15587',26:'CORTAR-BORDEAR-USINAR',28:'143364'});
const file=(name,content)=>({name,size:content.byteLength,arrayBuffer:async()=>content});
it.each(['csv','xlsx'])('o fluxo real de %s envia os seis produtos sem etiqueta com código N e sem Marcenaria injetada',async extension=>{
 const rows=['Paileo','regua paileo','painel','painel edi','regua painel','regua painel edi'].map((name,i)=>cells(name,i+1));
 let content;
 if(extension==='csv')content=new TextEncoder().encode(rows.map(row=>row.join(';')).join('\n')).buffer;
 else {const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),'PCP');content=XLSX.write(book,{type:'array',bookType:'xlsx'});}
 render(<PcpImportTab preselectedFile={file('fixture.'+extension,content)} clearPreselected={vi.fn()}/>);
 const button=await screen.findByRole('button',{name:/Importar 1 Arquivo.*6 Peças/});
 fireEvent.click(button);await waitFor(()=>expect(mock.rpc).toHaveBeenCalledTimes(2));
 await screen.findByText('Importação concluída');
 expect(mock.rpc.mock.calls[0][0]).toBe('create_pcp_import_batch');
 const [name,payload]=mock.rpc.mock.calls[1];expect(name).toBe('commit_pcp_import');
 expect(payload.p_batch_id).toBe('test-batch');
 expect(payload.p_rows).toHaveLength(6);
 for(const row of payload.p_rows)expect(row).toMatchObject({machiningCode:'000123.USI',pieceCode:'000123.USI',physicalBarcode:'',manualJoinery:false,route:'CORTAR-BORDEAR-USINAR'});
 expect(new Set(payload.p_rows.map(row=>row.barcode)).size).toBe(6);
});
it('impede uma nova importação de uma peça já existente com a identificação manual antiga',async()=>{
 mock.existing=[{piece_uid:'MARCENARIA-15587-143364-000123-USI'}];
 render(<PcpImportTab preselectedFile={file('fixture.csv',new TextEncoder().encode(cells('PaiLeo').join(';')).buffer)} clearPreselected={vi.fn()}/>);
 await screen.findByText(/já cadastrado.*MARCENARIA/);
 expect(mock.rpc).not.toHaveBeenCalled();
});
it('exibe erro da consulta de códigos sem iniciar uma importação',async()=>{
 mock.duplicateError={message:'consulta indisponível'};
 render(<PcpImportTab preselectedFile={file('fixture.csv',new TextEncoder().encode(cells('PaiLeo').join(';')).buffer)} clearPreselected={vi.fn()}/>);
 await screen.findByText(/Não foi possível conferir peças já importadas: consulta indisponível/);
 expect(mock.rpc).not.toHaveBeenCalled();
});
