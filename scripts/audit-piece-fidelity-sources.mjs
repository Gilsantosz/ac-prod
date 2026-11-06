// Local read-only audit. Never execute machine programs or publish source bytes.
// node scripts/audit-piece-fidelity-sources.mjs source.csv images-folder machining-folder trace,trace
import { readFile, readdir } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { parsePcpDelimitedText } from '../src/lib/pcpImportIdentity.mjs';
import { analyzeReference } from '../src/lib/pieceReferenceFormats.mjs';
const [csvPath,imagesPath,machiningPath,tracesArgument]=process.argv.slice(2);
if (!csvPath || !imagesPath || !machiningPath || !tracesArgument) throw new Error('Informe CSV, pasta de imagens, pasta de usinagens e etiquetas separadas por vírgula.');
const wanted=tracesArgument.split(',');
if (wanted.some(code=>!/^\d{8}$/.test(code))) throw new Error('Etiquetas físicas precisam ter oito dígitos.');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function walk(path) {
 const entries=await readdir(path,{withFileTypes:true}),out=[];
 for(const entry of entries) {
  if(entry.isDirectory())out.push(...await walk(join(path,entry.name)));
  else if(entry.isFile())out.push(join(path,entry.name));
 }
 return out;
}
const csv=await readFile(csvPath),rows=parsePcpDelimitedText(csv.toString('utf8'));
const images=await walk(imagesPath),index=new Map();
for(const path of images){const name=basename(path).toUpperCase(),prior=index.get(name)||[];prior.push(path);index.set(name,prior);}
const zipReader=String.raw`
import sys,json,zipfile,base64,pathlib
root=pathlib.Path(sys.argv[1]); wanted={x.upper() for x in sys.argv[2:]}; result=[]
for archive in root.rglob('*'):
 if archive.suffix.lower()!='.zip' or not archive.is_file(): continue
 if archive.stat().st_size>512*1024*1024: raise ValueError('Archive exceeds size bound')
 with zipfile.ZipFile(archive) as z:
  if len(z.infolist())>10000: raise ValueError('Archive entry bound exceeded')
  for item in z.infolist():
   path=pathlib.PurePosixPath(item.filename.replace('\\','/'))
   if item.is_dir() or path.stem.upper() not in wanted: continue
   if item.flag_bits&1 or item.file_size>10*1024*1024 or item.file_size>max(1024,item.compress_size*100): raise ValueError('Unsafe encrypted or oversized entry')
   if path.is_absolute() or '..' in path.parts or ':' in item.filename: raise ValueError('Unsafe relative path')
   result.append({'name':path.name,'archive':archive.name,'data':base64.b64encode(z.read(item)).decode('ascii')})
print(json.dumps(result))
`;
const examples=[];
for (const [exampleIndex,trace] of wanted.entries()) {
 const matches=rows.filter(row=>row[14]===trace);
 if(matches.length!==1) {examples.push({example_index:exampleIndex,record_matches:matches.length,status:'ambiguous_or_missing'});continue;}
 const row=matches[0],dimensions=[5,6,7].map(i=>Number(row[i]));
 const reference=String(row[23]||'').replace(/\\/g,'/').split('/').at(-1).toUpperCase();
 const drawings=index.get(reference)||[];
 const example={example_index:exampleIndex,dimensions_mm:dimensions,drawing_matches:drawings.length,programs:[]};
 if(drawings.length===1){
  const bytes=await readFile(drawings[0]),result=await analyzeReference(bytes,{name:'drawing'+extname(drawings[0]),dimensions_mm:dimensions});
  example.drawing={sha256:sha(bytes),status:result.status,format:result.format,calibration:result.calibration,
   circular_marks:result.annotations.filter(a=>a.type==='circular_mark').map(({x,y,diameter,depth})=>({x,y,diameter,depth})),
   linear_marks:result.annotations.filter(a=>a.type==='linear_mark').map(({x,y,path,width,depth})=>({x,y,path,width,depth}))};
 }
 const programCodes=[row[15],row[16]].filter(Boolean);
 if(programCodes.length){
  const entries=JSON.parse(execFileSync('python3',['-c',zipReader,machiningPath,...programCodes],{maxBuffer:32*1024*1024,encoding:'utf8'}));
  for(const entry of entries){
   const bytes=Buffer.from(entry.data,'base64'),result=await analyzeReference(bytes,{name:'source'+extname(entry.name),dimensions_mm:dimensions});
   example.programs.push({sha256:sha(bytes),format:result.format,status:result.status,unit:result.unit,dimensions_mm:result.dimensions_mm,
    face_candidate:entry.name.toUpperCase().replace(/\.[^.]+$/,'').endsWith('B')?'B':'A',
    operations:result.operations.map(({type,x,y,diameter,width,depth,path,through})=>({type,x,y,diameter,width,depth,path,through})),
    unsupported:result.unsupported,warnings:result.warnings});
  }
 }
 examples.push(example);
}
console.log(JSON.stringify({source_sha256:sha(csv),records:rows.length,columns:[...new Set(rows.map(row=>row.length))],examples,
 limitations:['Output omits customer names, identifiers and original industrial filenames.','Native A/B and machine coordinate transforms remain unvalidated.','Raster localization uncertainty is not a manufacturing tolerance.','No supplied program was executed and no production records were changed.']},null,2));
