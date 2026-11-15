// Reproducible visual evidence. Source ink is preserved pixel-for-pixel in SVG;
// blue polygons are projected from the actual mesh, never an invented illustration.
// node scripts/validate-piece-drawing.mjs output-directory [source-audit.json]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { decodeMonoBmp } from '../src/lib/pcpDiagram.mjs';
import { reconstructDrawing } from '../src/lib/pieceDrawingHoles.mjs';
import { pieceToPixel } from '../src/lib/pieceDrawingContour.mjs';
import { sampleProfileSegments } from '../src/lib/pieceProfilePath.mjs';
import { buildPieceTechnicalGeometry } from '../src/lib/pieceTechnicalGeometry.js';
import { projectMeshToDrawing } from '../src/lib/pieceDrawingProjection.mjs';
import { assignDrawingPoints, compareRasterToTechnical } from '../src/lib/pieceRasterEvidence.mjs';
import { cases, rasterCase, reference } from '../tests/fixtures/piece-reconstruction/cases.mjs';

const output = process.argv[2]; if (!output) throw new Error('Informe a pasta de evidências.');
await mkdir(output,{recursive:true});
const audit = process.argv[3] ? JSON.parse(await readFile(process.argv[3],'utf8')) : null;
const esc = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
const n = value => value == null ? 'pendente' : Number(value).toFixed(3);
function inkPath(image) {
  const path=[];
  for(let y=0;y<image.height;y++) for(let x=0;x<image.width;x++) if(image.mask[y*image.width+x]) {
    const start=x;while(x+1<image.width&&image.mask[y*image.width+x+1])x++;
    path.push(`M${start} ${y}h${x-start+1}v1h-${x-start+1}Z`);
  }
  return path.join('');
}
const distanceToSegment = (p,a,b) => {
  const dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy||1)));
  return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);
};
const pathDistance = (p,path) => Math.min(...path.map((a,i)=>distanceToSegment(p,a,path[(i+1)%path.length])));
const sampled = path => path.flatMap((p,i)=>Array.from({length:20},(_,j)=>p.map((v,k)=>v+(path[(i+1)%path.length][k]-v)*j/20)));
const contourError = (a,b) => Math.max(...sampled(a).map(p=>pathDistance(p,b)),...sampled(b).map(p=>pathDistance(p,a)));
const real = [
 {name:'10139376',title:'Lateral 10139376',dimensions:[350,152,15],file:'GAV00329397A.bmp',row:1610,outline:[[0,0],[350,0],[350,152],[0,152]]},
 {name:'10138495',title:'Fundo 10138495',dimensions:[2180,620,6],file:'FUN00096107A.bmp',row:729,outline:[[0,0],[2180,0],[2180,620],[0,620]]},
];
const reports=[];
const jobs=[...real,...cases];
const cix=audit?.examples?.[0]?.programs?.find(p=>p.format==='biesse-cix-cid3-literals'&&p.face_candidate==='A');
if(cix) {
  const operations=cix.operations.map((op,i)=>({...op,id:`cix-A-${i+1}`,face:'A',
    ...(op.type==='hole'?{x:op.x,y:152-op.y}:{path:op.path.map(([x,y])=>[x,152-y]),end_style:'square'}),
    source:{hash:cix.sha256,name:'GAV00329397A.cix',revision:'local-audit',native_parameters:op},state:'pending',confirmed:{}}));
  const draft={schema_version:1,state:'pending',validation:{validated:false},source_dimensions:[350,152,15],
    native_document:{schema_version:1,source_dimensions:[350,152,15],operations:operations.map((op,i)=>({...op,...cix.operations[i],id:op.id}))},
    frame:{units:'mm',confirmed:false,source:'Candidato CIX espelhado em Y; ainda não homologado.',drawing_transform:{source_origin:'top-left',rotation_degrees:0,mirror_x:false,mirror_y:false}},operations};
  await writeFile(join(output,'lateral-cix-draft.json'),JSON.stringify(draft,null,2)+'\n');
  jobs.push({...real[0],name:'lateral-ensaio-cix',fixture:'10139376',title:'Lateral — ensaio CIX, orientação candidata',bench:true,
    reference:reference(operations.map(op=>({...op,through:op.through??false,state:'validated',
      source:{...op.source,test_only:true,note:'Ensaio local: origem superior esquerda, rasgo cego e extremidades fora da peça. Não é validação de produção.'},
      confirmed:{face:true,position:true,path:true,diameter:true,width:true,depth:true,through:true,end_style:true,overrun:true}})))});
}
for(const item of jobs) {
  let image,hash;
  if(item.file) {const bytes=await readFile(`tests/fixtures/piece-reconstruction/${item.fixture||item.name}.bmp`);hash=createHash('sha256').update(bytes).digest('hex');image=decodeMonoBmp(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));}
  else {image=rasterCase(item);hash=createHash('sha256').update(image.mask).digest('hex');}
  const drawing=reconstructDrawing(image,null,item.dimensions,{source:{name:item.file||`${item.name}.synthetic`,hash,revision:'fixture-1',row_number:item.row}});
  const piece={length:item.dimensions[0],width:item.dimensions[1],thickness:item.dimensions[2],drawing_reconstruction:drawing};
  const document=item.reference||reference([]),built=buildPieceTechnicalGeometry(piece,document);
  const mesh={attributes:Object.fromEntries(Object.entries(built.geometry.attributes).map(([key,value])=>[key,{array:value.array,itemSize:value.itemSize}]))};
  const actual=sampleProfileSegments(drawing.profile.segments,.05)||drawing.profile.path;
  const matches=assignDrawingPoints(drawing.holes,item.circles?.map(p=>p.slice(0,2))
    || (item.bench?document.operations.filter(op=>op.type==='hole').map(op=>[op.x,op.y]):[]));
  const comparisons=item.name==='10139376'&&audit?audit.examples[0].programs.filter(p=>p.face_candidate==='A').map(program=>({
    format:program.format,sha256:program.sha256,operations:program.operations,
    ...compareRasterToTechnical({...drawing,annotations:drawing.holes.map(h=>({...h,type:'circular_mark'}))},program)})):[];
  const report={name:item.name,title:item.title||item.name,source_hash:hash,source_file:item.file||'synthetic raster',source_row:item.row,
    dimensions_mm:item.dimensions,image_pixels:[image.width,image.height],calibration:drawing.calibration,
    deviation:{contour_vs_dimensional_reference_mm:contourError(actual,item.outline),
      contour_reference:item.file?'Retângulo nominal PCP; não estabelece raio ou tolerância do desenho.':'Contorno independente usado para rasterizar a fixture.',
      centers_vs_known_reference_mm:matches,maximum_center_residual_mm:matches.length?Math.max(...matches.map(m=>m.residual_mm)):null},
    applied_operations:built.appliedOperationIds,confirmed_test_operations:document.operations,
    pending_operations:drawing.annotations,source_program_comparisons:comparisons,geometry_issues:built.issues,
    automatic_real_piece_only:!!item.file&&!item.bench,local_dimensional_bench_only:!!item.bench,visual_precision_is_not_manufacturing_tolerance:true};
  reports.push(report);
  const markers=drawing.annotations.map(mark=>{
    const [x,y]=pieceToPixel([mark.x,mark.y],drawing.calibration);
    return mark.path?`<polyline points="${mark.path.map(p=>pieceToPixel(p,drawing.calibration).join(',')).join(' ')}"/>`:`<path d="M${x-4} ${y}h8M${x} ${y-4}v8"/>`;
  }).join('');
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${image.width} ${image.height}" width="${image.width}" height="${image.height}"><title>${esc(report.title)} — projeção da malha sobre os pixels da fonte</title><rect width="100%" height="100%" fill="white"/><path d="${inkPath(image)}" fill="#111827"/><path d="${projectMeshToDrawing(mesh,drawing.calibration)}" fill="#0284c7" opacity=".27"/><g fill="none" stroke="#d97706" stroke-width="1.5">${markers}</g></svg>`;
  await writeFile(join(output,`${item.name}.svg`),svg);
  await writeFile(join(output,`${item.name}.json`),JSON.stringify(report,null,2)+'\n');
  built.geometry.dispose();
}
await writeFile(join(output,'results.json'),JSON.stringify(reports,null,2)+'\n');
const rows=reports.map(r=>`<article id="${r.name}"><h2>${esc(r.title)} <small>${r.dimensions_mm.join(' × ')} mm</small></h2><img src="${r.name}.svg" alt="Original com projeção ortográfica da malha"/><p><b>Na malha:</b> ${esc(r.applied_operations.join(', '))}.</p><p><b>Desvio do contorno:</b> ${n(r.deviation.contour_vs_dimensional_reference_mm)} mm. <b>Desvio dos centros:</b> ${n(r.deviation.maximum_center_residual_mm)} mm.</p><p><b>Fonte:</b> ${r.image_pixels.join(' × ')} px; ${r.calibration.mm_per_pixel.map(n).join(' / ')} mm/px; localização visual ±${n(r.calibration.uncertainty.localization_mm)} mm.</p><details><summary>Operações e parâmetros pendentes (${r.pending_operations.length})</summary><ul>${r.pending_operations.map(p=>`<li>${esc(p.id)}: centro ${n(p.x)} / ${n(p.y)} mm; faltam ${esc(p.pending_parameters.join(', '))}.</li>`).join('')}</ul></details><p><a href="${r.name}.json">Medições, regiões e revisão em JSON</a></p></article>`).join('');
await writeFile(join(output,'index.html'),`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>LeoFlow — validação da reconstrução</title><style>body{margin:0;padding:32px;background:#eff3f7;color:#172c3b;font:16px/1.5 system-ui}main{max-width:1500px;margin:auto}h1{font-size:30px}small{font-size:14px;color:#506878}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,540px),1fr));gap:24px}article{border:1px solid #cad7df;border-radius:16px;padding:24px;background:white;overflow:hidden}h2{font-size:22px}img{width:100%;max-height:540px;object-fit:contain}p{margin:12px 0;font-size:14px}summary,a{cursor:pointer;color:#005882}</style><main><h1>Reconstrução 3D — evidências dimensionais</h1><p>Preto: pixels da fonte. Azul: projeção da malha real. Laranja: marcas detectadas. Na leitura automática dos BMPs reais só o contorno está aplicado. O ensaio CIX separado usa premissas locais de teste, sem validação de produção. Operações das fixtures têm medidas e seção conhecidas; as detecções do raster continuam identificadas para comparar a posição.</p><p>Os desvios medem correspondência visual. A espessura dos traços e a resolução não permitem usá-los como tolerância de fabricação. As seis marcas da lateral têm comparação separada com os programas CIX e KDT no JSON.</p><section>${rows}</section></main></html>`);
console.log(JSON.stringify(reports.map(r=>({name:r.name,applied:r.applied_operations,contour_error_mm:r.deviation.contour_vs_dimensional_reference_mm,centers_max_mm:r.deviation.maximum_center_residual_mm,pending:r.pending_operations.length,uncertainty_mm:r.calibration.uncertainty.localization_mm})),null,2));
