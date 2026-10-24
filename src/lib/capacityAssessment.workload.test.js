import {it,expect,afterAll} from 'vitest';
import {writeFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import ExcelJS from 'exceljs';
import {parsePcpFileBuffer} from './pcpFileParser';
import {matchPcpImages} from './pcpImageMatching.mjs';
import {createReportDefinition} from './reports/reportDefinition';
import {createReportPdfBuffer} from './reports/reportPdfRenderer';
import {createReportXlsxBuffer} from './reports/reportExcelRenderer';
import {createReportCsv} from './reports/reportCsvRenderer';
const out=(process.env.CAPACITY_ARTIFACT_DIR || await mkdtemp(join(tmpdir(),'leoflow-capacity-')))+'/';
afterAll(async()=>{if(!process.env.CAPACITY_ARTIFACT_DIR)await rm(out,{recursive:true,force:true});});
const lots=Array.from({length:26},(_,i)=>({lot:'SINTETICO-'+(i+1),pieces:i<10?2600:4000,missing:0}));
const base={id:'capacity-synthetic',title:'Simulação de capacidade — dados sintéticos',generatedAt:'2026-10-24T21:00:00Z',period:{from:'2026-10-01',to:'2026-10-31'},summary:[{key:'pieces',label:'Peças simuladas',value:90000,format:'integer'}]};
it('decodifica 26 lotes de 2600/4000 linhas somando 90 mil e associa as imagens sem perder peças',async()=>{
 let total=0;
 for(const [batch,l] of lots.entries()){
 const source=Array.from({length:l.pieces},(_,i)=>['PCP','AMBIENTE','CLIENTE SINTETICO','','','560','169','18','','','MDF','PECA','001','000123.USI','UID-'+batch+'-'+i,'LADO A','LADO B'].join(';')).join('\r\n');
 const rows=await parsePcpFileBuffer(new TextEncoder().encode(source).buffer,'csv');
 expect(rows).toHaveLength(l.pieces);expect(rows.at(-1)[14]).toBe('UID-'+batch+'-'+(l.pieces-1));total+=rows.length;
 const imageCount=Math.ceil(l.pieces*.516);
 const imageRows=rows.map((r,i)=>({imageFileName:'P'+(i%imageCount)+'.bmp'}));
 const images=Array.from({length:imageCount},(_,i)=>({name:'P'+i+'.bmp',size:58362}));
 const matching=matchPcpImages(imageRows,images);
 expect(matching.linkedPieces).toBe(l.pieces);expect(matching.missing).toEqual([]);expect(matching.conflicts).toEqual([]);
 }
 expect(total).toBe(90000);
},30000);
it('gera PDF e Excel consolidados dos 26 lotes e preserva o total mensal de 90 mil',async()=>{
 const report=createReportDefinition({...base,tables:[{id:'lots',primary:true,columns:[{key:'lot',label:'Lote',type:'text'},{key:'pieces',label:'Peças',type:'integer'},{key:'missing',label:'Faltantes sintéticos',type:'integer'}],rows:lots}]});
 const pdf=await createReportPdfBuffer(report,{includeCharts:false,logoDataUrl:null});
 expect(new TextDecoder().decode(new Uint8Array(pdf).slice(0,5))).toBe('%PDF-');
 const xlsx=await createReportXlsxBuffer(report,{logoDataUrl:null});
 const wb=new ExcelJS.Workbook();await wb.xlsx.load(xlsx);
 const sheet=wb.worksheets.find(s=>s.name==='DADOS');
 expect(sheet.rowCount).toBe(27);
 let n=0;sheet.eachRow((r,i)=>{if(i>1)n+=Number(r.getCell(2).value)});expect(n).toBe(90000);
 const csv=createReportCsv(report);expect(csv.split('\r\n').length).toBeGreaterThanOrEqual(26);await writeFile(out+'consolidado-sintetico-90000.csv',csv);
 await writeFile(out+'consolidado-sintetico-90000.pdf',new Uint8Array(pdf));
 await writeFile(out+'consolidado-sintetico-90000.xlsx',new Uint8Array(xlsx));
},30000);
it('exporta 90 mil peças em Excel íntegro e recusa PDF detalhado acima do limite seguro',async()=>{
 const rows=Array.from({length:90000},(_,i)=>({piece:'SINTETICO-'+(i+1),quantity:1}));
 const report=createReportDefinition({...base,tables:[{id:'pieces',primary:true,columns:[{key:'piece',label:'Peça',type:'text'},{key:'quantity',label:'Quantidade',type:'integer'}],rows}]});
 await expect(createReportPdfBuffer(report,{includeCharts:false,logoDataUrl:null})).rejects.toMatchObject({code:'REPORT_ROW_LIMIT_EXCEEDED'});
 const buffer=await createReportXlsxBuffer(report,{logoDataUrl:null});
 const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(buffer);const data=workbook.worksheets.find(s=>s.name==='DADOS');
 expect(data.rowCount).toBe(90001);expect(data.getCell('A90001').value).toBe('SINTETICO-90000');
 await writeFile(out+'detalhe-sintetico-90000.xlsx',new Uint8Array(buffer));
},90000);
