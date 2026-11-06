import { Inflate } from 'fflate';

export const REFERENCE_ARCHIVE_LIMITS = Object.freeze({ files:20000,archiveFiles:2000,totalBytes:256*1024*1024,fileBytes:20*1024*1024,archiveBytes:256*1024*1024 });
const unsafe = /\.(exe|dll|com|bat|cmd|sh|ps1|vbs|msi|app|jar)$/i;
const pathKey = value => value.normalize('NFC').toUpperCase();
export function referenceRelativePath(value) {
 const path=String(value || '').replace(/\\/g,'/');
 if (!path || path.length>1024 || /^[a-z]:|^\//i.test(path) || /[\x00-\x1f\x7f:]/.test(path) || path.split('/').some(p=>!p || p==='.' || p==='..')) throw new Error('Caminho relativo inválido ou inseguro.');
 return path;
}
let crcTable;
function crc32(bytes) {
 crcTable ||= Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
 let crc=0xffffffff;
 for(const byte of bytes)crc=crcTable[(crc^byte)&255]^(crc>>>8);
 return (crc^0xffffffff)>>>0;
}
function parseDirectory(bytes,limits) {
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 const u16=offset=>view.getUint16(offset,true),u32=offset=>view.getUint32(offset,true);
 if (bytes.length<22 || ![0x04034b50,0x06054b50].includes(u32(0))) throw new Error('ZIP inválido ou executável com arquivo embutido.');
 let end=-1;
 for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(u32(i)===0x06054b50 && i+22+u16(i+20)===bytes.length){end=i;break;}
 if(end<0)throw new Error('Diretório ZIP ausente.');
 const count=u16(end+10),size=u32(end+12),start=u32(end+16);
 if(u16(end)!==0x4b50 || u16(end+4)!==0 || u16(end+6)!==0 || u16(end+8)!==count || count===0xffff || size===0xffffffff || start===0xffffffff)throw new Error('ZIP64 ou arquivo dividido não suportado.');
 if(start+size!==end || count>limits.archiveFiles*4)throw new Error('Diretório ZIP inválido ou excede o limite de entradas.');
 const entries=[];let offset=start,total=0;
 const utf8=new TextDecoder('utf-8',{fatal:true});
 for(let i=0;i<count;i++){
  if(offset+46>end || u32(offset)!==0x02014b50)throw new Error('Entrada central ZIP incompleta.');
  const flags=u16(offset+8),method=u16(offset+10),compressed=u32(offset+20),size=u32(offset+24),nameLength=u16(offset+28),extraLength=u16(offset+30),commentLength=u16(offset+32),local=u32(offset+42);
  if(flags&0x41)throw new Error('ZIP criptografado não suportado.');
  if(u16(offset+6)>=45 || ![0,8].includes(method) || compressed===0xffffffff || size===0xffffffff || local===0xffffffff)throw new Error('Compressão ZIP ou ZIP64 não suportado.');
  if(offset+46+nameLength+extraLength+commentLength>end)throw new Error('Nome ZIP incompleto.');
  const nameBytes=bytes.subarray(offset+46,offset+46+nameLength);
  let rawName;
  try {rawName=utf8.decode(nameBytes);} catch {throw new Error('Nome ZIP não UTF-8; reexporte preservando os caminhos.');}
  offset+=46+nameLength+extraLength+commentLength;
  if(rawName.endsWith('/'))continue;
  const name=referenceRelativePath(rawName);
  if(size>limits.fileBytes || compressed>limits.archiveBytes || size>Math.max(1024,compressed*100))throw new Error('Entrada ZIP excede 20 MB ou a razão de expansão permitida.');
  total+=size;
  if(total>limits.totalBytes || entries.length>=limits.archiveFiles)throw new Error(`ZIP excede ${limits.archiveFiles} arquivos ou 256 MB descompactados.`);
  if(local+30>start || u32(local)!==0x04034b50)throw new Error('Cabeçalho local ZIP inválido.');
  const localNameLength=u16(local+26),localExtraLength=u16(local+28),dataStart=local+30+localNameLength+localExtraLength;
  if(u16(local+4)>=45 || u16(local+8)!==method || u16(local+6)!==flags || dataStart+compressed>start)throw new Error('Cabeçalho local ZIP diverge do índice ou exige ZIP64.');
  if(utf8.decode(bytes.subarray(local+30,local+30+localNameLength))!==rawName)throw new Error('Nome ZIP local diverge do índice.');
  entries.push({name,size,compressed,method,crc:u32(offset-nameLength-extraLength-commentLength-46+16),dataStart});
 }
 if(offset!==start+size)throw new Error('Tamanho do diretório ZIP divergente.');
 return entries;
}

async function inflateEntry(bytes,entry,limits) {
 const compressed=bytes.subarray(entry.dataStart,entry.dataStart+entry.compressed);
 if(entry.method===0){if(compressed.length!==entry.size)throw new Error('Comprimento ZIP sem compressão divergente.');return compressed.slice();}
 let total=0;const chunks=[];
 const stream=new Inflate(chunk=>{total+=chunk.length;if(total>limits.fileBytes || total>entry.size)throw new Error('Expansão ZIP real excede o tamanho declarado.');chunks.push(chunk);});
 for(let i=0;i<compressed.length;i+=1024)stream.push(compressed.subarray(i,i+1024),i+1024>=compressed.length);
 if(!compressed.length)stream.push(new Uint8Array(),true);
 if(total!==entry.size)throw new Error('Tamanho ZIP descompactado divergente.');
 const output=new Uint8Array(total);let at=0;for(const chunk of chunks){output.set(chunk,at);at+=chunk.length;}
 return output;
}
function sourceFile(bytes,name,relativePath) {
 const buffer=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
 const file=new File([buffer],name,{type:'application/octet-stream',lastModified:0});
 Object.defineProperty(file,'relativePath',{value:relativePath});
 try {Object.defineProperty(file,'webkitRelativePath',{value:relativePath});}catch {/* relativePath is the portable fallback. */}
 return file;
}

/** Expands bytes only, preserves paths, never extracts to disk or executes files. */
export async function expandReferenceSelection(files,options={}) {
 const limits={...REFERENCE_ARCHIVE_LIMITS};
 for(const key of Object.keys(limits))if(options.limits?.[key]!==undefined)limits[key]=Math.min(limits[key],Math.max(0,options.limits[key]));
 const accepted=[],rejected=[],groups=new Map();let total=0,identified=0,archives=0;
 const inputs=Array.from(files || []);
 if(inputs.length>limits.files)return {accepted:[],rejected:[{name:'Seleção',relativePath:'',reason:`Seleção excede ${limits.files} arquivos.`}],stats:{identified:inputs.length,accepted:0,rejected:inputs.length,archives:0,bytes:0}};
 const reject=(name,relativePath,reason)=>rejected.push({name,relativePath,reason});
 const append=(file,path)=>{
  identified++;
  if(unsafe.test(file.name)){reject(file.name,path,'Executável não é uma referência CAD/CNC.');return;}
  if(/\.zip$/i.test(file.name)){reject(file.name,path,'ZIP aninhado não expandido.');return;}
  if(!file.size || file.size>limits.fileBytes){reject(file.name,path,'Arquivo vazio ou maior que 20 MB.');return;}
  if(identified>limits.files || total+file.size>limits.totalBytes){reject(file.name,path,`Seleção excede ${limits.files} arquivos ou 256 MB.`);return;}
  total+=file.size;
  const key=pathKey(path),items=groups.get(key)||[];items.push({file,path});groups.set(key,items);
 };
 for(const file of inputs){
  let path;
  try {path=referenceRelativePath(file.webkitRelativePath || file.relativePath || file.name);}catch(error){reject(file.name,'',error.message);continue;}
  if(!/\.zip$/i.test(file.name)){append(file,path);continue;}
  archives++;
  try {
   if(!file.size || file.size>limits.archiveBytes)throw new Error('ZIP vazio ou maior que 256 MB.');
   const bytes=new Uint8Array(await file.arrayBuffer()),entries=parseDirectory(bytes,limits),expanded=[];
   if(identified+entries.length>limits.files || total+entries.reduce((sum,entry)=>sum+entry.size,0)>limits.totalBytes)throw new Error(`Seleção excede ${limits.files} arquivos ou 256 MB descompactados.`);
   const prefix=path.slice(0,-4);
   for(const entry of entries){
    if(unsafe.test(entry.name) || /\.zip$/i.test(entry.name)){expanded.push({rejected:true,name:entry.name,reason:'Executável ou ZIP aninhado não é expandido.'});continue;}
    const content=await inflateEntry(bytes,entry,limits);
    if(crc32(content)!==entry.crc)throw new Error('CRC ZIP divergente; arquivo corrompido.');
    const relativePath=referenceRelativePath(prefix+'/'+entry.name);
    expanded.push({file:sourceFile(content,entry.name.split('/').at(-1),relativePath),path:relativePath});
    if(expanded.length%16===0)await new Promise(resolve=>setTimeout(resolve,0));
   }
   for(const entry of expanded)if(entry.rejected){identified++;reject(entry.name,prefix+'/'+entry.name,entry.reason);}else append(entry.file,entry.path);
  }catch(error){reject(file.name,path,error.message);}
 }
 for(const items of groups.values()){
  if(items.length>1)for(const item of items)reject(item.file.name,item.path,'Caminho duplicado ou ambíguo na seleção.');
  else accepted.push(items[0].file);
 }
 return {accepted,rejected,stats:{identified:Math.max(identified,accepted.length+rejected.length),accepted:accepted.length,rejected:rejected.length,archives,bytes:accepted.reduce((sum,file)=>sum+file.size,0)}};
}
