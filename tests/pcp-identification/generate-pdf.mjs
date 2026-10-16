import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';
const out=path.resolve(process.argv[2] || '../../outputs/pdf-codigos-2026-10-16');
await fs.mkdir(out,{recursive:true});
const server=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom',optimizeDeps:{noDiscovery:true,include:[],entries:[]}});
try {
 const {buildOrderConsultationReport,createOrderConsultationPdf}=await server.ssrLoadModule('/src/lib/exportOrderConsultation.js');
 const {decorateConsultationPieces}=await server.ssrLoadModule('/src/lib/orderConsultationModel.mjs');
 const {jsPDF}=await import('jspdf');
 const {drawCode128Pdf,code128PrintGeometry}=await import('../../src/lib/barcodeGenerator.js');
 const logoDataUrl='data:image/png;base64,'+(await fs.readFile('src/assets/leo-madeiras-logo.png')).toString('base64');
 const base={is_active:true,quantity:1,route_steps:['cut','edge','cnc'],completed_steps:[],length:560,width:169,thickness:18,order_number:'143364',material:'MDF GIANDUIA TRAMA 2F 2750X1840X18MM',color:'COR CAVA GIANDUIA TRAMA',environment:'NILTON - DMHOSP',piece_name:'FR DE GAV SORRENTO LINEAR GIANDUA TRAMA'};
 const rows=[0,1,2].map(i=>({...base,id:String(i+1),traceability_code:`0990787${i+6}`,machining_code:`SOR03.00001954${i+1}`}));
 const source={sector:{id:'LSM',name:'LSM'},generatedAt:new Date('2026-10-16T04:00:00Z'),filters:{category:'sorrento'},snapshot:{found:true,sector_id:'LSM',as_of:new Date('2026-10-16T03:59:00Z'),target:{kind:'general_lot',code:'15587'},rows:decorateConsultationPieces(rows)}};
 for(const [name,rs] of [['modelo-sorrento',rows],['sem-etiqueta-e-codigos-longos',[...rows,{...base,id:'4',piece_name:'PAINEL EDI',traceability_code:'PCP-SEM-ETIQUETA-15587-143364-000123-10',machining_code:'000123.USI'},{...base,id:'5',traceability_code:'09950020-REP-R01',machining_code:'LONG-MACHINING-CODE-0000000000000123'}]],['multipagina',Array.from({length:30},(_,i)=>({...base,id:String(i+1),traceability_code:String(9900000+i),machining_code:'PRA01.000240608'}))]]) {
  const report=buildOrderConsultationReport({...source,filters:{},snapshot:{...source.snapshot,rows:decorateConsultationPieces(rs)}});
  const doc=await createOrderConsultationPdf(report,{logoDataUrl});
  await fs.writeFile(path.join(out,name+'.pdf'),Buffer.from(doc.output('arraybuffer')));
  await fs.writeFile(path.join(out,name+'.json'),JSON.stringify({rows:report.rows,pages:doc.getNumberOfPages()},null,2));
 }
 // Independent decoder matrix covers every printable ASCII data symbol/checksum range.
 const codes=['09907876','590821160100','PRA01.000240608','SOR03.000019541','09950020-REP-R01','00000000','1234567','aBz~{}|','X !"#$%&\'()*+,-./:;<=>?@[\\]^_`'];
 const matrix=new jsPDF({unit:'mm',format:'a4'});
 for(let i=0;i<codes.length;i++){
  if(i && i%10===0)matrix.addPage();
  const y=15+(i%10)*25;
  drawCode128Pdf(matrix,codes[i],{x:14,y,width:182,height:14});
  matrix.setFontSize(8);matrix.text(codes[i],14,y+19);
 }
 await fs.writeFile(path.join(out,'decoder-matrix.pdf'),Buffer.from(matrix.output('arraybuffer')));
 await fs.writeFile(path.join(out,'decoder-matrix.json'),JSON.stringify({codes,geometry:codes.map(code=>code128PrintGeometry(code))},null,2));
 console.log(JSON.stringify({output:out,codes:codes.length}));
} finally {await server.close();}
