const encoder=new TextEncoder(),decoder=new TextDecoder();
export const MAX_ARCHIVE_PART_BYTES=8*1024*1024;
export async function sha256(bytes){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');}
export async function gzip(bytes){return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());}
export async function gunzip(bytes,max=MAX_ARCHIVE_PART_BYTES){
 const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();let length=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>max)throw Error('ARCHIVE_PART_TOO_LARGE');chunks.push(value);}}catch(e){await reader.cancel();throw e;}
 return concat(chunks);
}
function concat(chunks){const bytes=new Uint8Array(chunks.reduce((n,c)=>n+c.length,0));let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}return bytes;}
function name(value){if(!/^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/.test(value)||value.split('/').some(p=>p==='..'||p==='.')||encoder.encode(value).length>99)throw Error('INVALID_ARCHIVE_ENTRY');return value;}
function header(path,size){const h=new Uint8Array(512);h.set(encoder.encode(name(path)));h.set(encoder.encode('0000644\0'),100);h.set(encoder.encode('0000000\0'),108);h.set(encoder.encode('0000000\0'),116);h.set(encoder.encode(size.toString(8).padStart(11,'0')+'\0'),124);h.set(encoder.encode('00000000000\0'),136);h.fill(32,148,156);h[156]=48;h.set(encoder.encode('ustar\0'),257);h.set(encoder.encode('00'),263);const sum=h.reduce((n,b)=>n+b,0);h.set(encoder.encode(sum.toString(8).padStart(6,'0')+'\0 '),148);return h;}
export async function makeArchivePart(entries){
 if(!entries.length||entries.length>100)throw Error('INVALID_ARCHIVE_PART_COUNT');const names=new Set();let size=1024;const chunks=[],index=[];
 for(const item of entries){const path=name(item.name);if(names.has(path)||path==='manifest.json')throw Error('DUPLICATE_ARCHIVE_ENTRY');names.add(path);if(!(item.bytes instanceof Uint8Array))throw Error('INVALID_ARCHIVE_BYTES');size+=512+Math.ceil(item.bytes.length/512)*512;if(size>MAX_ARCHIVE_PART_BYTES-65536)throw Error('ARCHIVE_PART_TOO_LARGE');chunks.push(header(path,item.bytes.length),item.bytes,new Uint8Array((512-item.bytes.length%512)%512));index.push({name:path,source:item.source,bytes:item.bytes.length,sha256:await sha256(item.bytes)});}
 const manifest=encoder.encode(JSON.stringify({version:1,entries:index}));if(manifest.length>32768)throw Error('ARCHIVE_INDEX_TOO_LARGE');chunks.push(header('manifest.json',manifest.length),manifest,new Uint8Array((512-manifest.length%512)%512),new Uint8Array(1024));const raw=concat(chunks),compressed=await gzip(raw);return {bytes:compressed,sha256:await sha256(compressed),entries:index};
}
export async function verifyArchivePart(bytes,expectedHash){
 if(await sha256(bytes)!==expectedHash)throw Error('ARCHIVE_HASH_MISMATCH');const raw=await gunzip(bytes),entries=new Map();let offset=0,terminated=false;
 while(offset+512<=raw.length){const h=raw.slice(offset,offset+512);offset+=512;if(h.every(b=>b===0)){terminated=true;break;}const stored=parseInt(decoder.decode(h.slice(148,154)).replace(/\0/g,''),8),check=h.slice();check.fill(32,148,156);if(check.reduce((n,b)=>n+b,0)!==stored)throw Error('ARCHIVE_HEADER_MISMATCH');const path=name(decoder.decode(h.slice(0,100)).split('\0')[0]);if(entries.has(path)||h[156]!==48)throw Error('INVALID_ARCHIVE_ENTRY');const size=parseInt(decoder.decode(h.slice(124,136)).split('\0')[0],8);if(!Number.isSafeInteger(size)||size<0||offset+size>raw.length)throw Error('ARCHIVE_TRUNCATED');entries.set(path,raw.slice(offset,offset+size));offset+=Math.ceil(size/512)*512;}
 if(!terminated||!entries.has('manifest.json'))throw Error('ARCHIVE_INDEX_MISSING');const manifest=JSON.parse(decoder.decode(entries.get('manifest.json')));if(manifest.version!==1||!Array.isArray(manifest.entries)||manifest.entries.length+1!==entries.size)throw Error('ARCHIVE_INDEX_MISMATCH');const verified=new Set();for(const item of manifest.entries){if(verified.has(item.name))throw Error('DUPLICATE_ARCHIVE_ENTRY');verified.add(item.name);const content=entries.get(item.name);if(!content||content.length!==item.bytes||await sha256(content)!==item.sha256)throw Error('ARCHIVE_ENTRY_MISMATCH');}return {manifest,entries};
}
export function calendarYear(value){const date=new Date(value);if(!Number.isFinite(+date))throw Error('INVALID_PRODUCTION_DATE');return Number(new Intl.DateTimeFormat('en',{timeZone:'America/Sao_Paulo',year:'numeric'}).format(date));}
export function closureYearForBatch(batch){if(batch.status!=='processed')return null;return calendarYear(batch.created_at)-1;}
export function assertDeletionReady({reportVerified,archiveVerified,sourcesUnchanged,openLots,pendingReplacements,legalHold,connectionVerified}){
 if(!connectionVerified)throw Error('DRIVE_CONNECTION_REQUIRED');if(!reportVerified)throw Error('ANNUAL_REPORT_NOT_VERIFIED');if(!archiveVerified)throw Error('ARCHIVE_NOT_VERIFIED');if(!sourcesUnchanged)throw Error('ARCHIVE_SOURCE_CHANGED');if(openLots||pendingReplacements||legalHold)throw Error('PRODUCTION_STILL_ACTIVE_OR_HELD');return true;
}
