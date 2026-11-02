import { createHash } from 'node:crypto';
import { mkdir,writeFile,readFile } from 'node:fs/promises';
import { resolve,join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';
import {analyzeDiagram} from '../../src/lib/pcpDiagram.mjs';
import { parsePcpDelimitedText,pcpRowIdentity } from '../../src/lib/pcpImportIdentity.mjs';
import { prepareExternalCsv } from '../../src/lib/externalCsvProcessing.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const header='Lote;Pedido;Quantidade;Codigo de barras;Item;Descricao;Cliente\r\n';
const quote=value=>'"'+String(value).replaceAll('"','""')+'"';

const FIXTURE_GLYPHS = {"B": ["1111111111100000", "1111111111111100", "1111111111111100", "1110000000011110", "1110000000011110", "1110000000011110", "1110000000011110", "1110000000011110", "1111111111111100", "1111111111111000", "1111111111111100", "1111111111111110", "1110000000001111", "1110000000001111", "1110000000001111", "1110000000001111", "1110000000011111", "1111111111111110", "1111111111111110", "1111111111110000"], "1": ["0000000000111111", "0000000001111111", "0000000111111111", "0000111111111111", "0011111111111111", "1111111111111111", "1111110001111111", "1111100001111111", "0000000001111111", "0000000001111111", "0000000001111111", "0000000001111111", "0000000001111111", "0000000001111111", "0000000001111111", "0000000001111111", "0000000001111111", "0000000001111111", "0000000001111111", "0000000001111111"]};

function syntheticPcpRaster({heavy=false}={}){
  const width=640,height=480,raw=Buffer.alloc((width*4+1)*height);
  let state=0x9e3779b9;const noise=()=>{state^=state<<13;state^=state>>>17;state^=state<<5;return 200+((state>>>0)%56);};
  for(let y=0;y<height;y+=1)for(let x=0;x<width;x+=1){const at=y*(width*4+1)+1+x*4;
    const border=x>=100&&x<=540&&y>=80&&y<=400&&(x<105||x>535||y<85||y>395),red=x>=100&&x<=540&&y>=80&&y<90;
    raw[at]=red?220:border?20:heavy?noise():250;raw[at+1]=red?20:border?20:heavy?noise():250;raw[at+2]=red?20:border?20:heavy?noise():250;raw[at+3]=255;
  }
  for(const [glyph,left] of [['B',200],['1',218]])for(let y=0;y<20;y+=1)for(let x=0;x<16;x+=1)if(FIXTURE_GLYPHS[glyph][y][x]==='1'){const at=(40+y)*(width*4+1)+1+(left+x)*4;raw[at]=raw[at+1]=raw[at+2]=20;}
  return {width,height,raw};
}
export function syntheticPcpImage(options){
  const {width,height,raw}=syntheticPcpRaster(options);
  const crc=bytes=>{let value=0xffffffff;for(const byte of bytes){value^=byte;for(let bit=0;bit<8;bit+=1)value=(value>>>1)^((value&1)?0xedb88320:0);}return(value^0xffffffff)>>>0;};
  const chunk=(name,data)=>{const kind=Buffer.from(name),size=Buffer.alloc(4),checksum=Buffer.alloc(4);size.writeUInt32BE(data.length);checksum.writeUInt32BE(crc(Buffer.concat([kind,data])));return Buffer.concat([size,kind,data,checksum]);};
  const info=Buffer.alloc(13);info.writeUInt32BE(width,0);info.writeUInt32BE(height,4);info[8]=8;info[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',info),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}

export function syntheticPcpImageAnalysis(rows,options){
  const {width,height,raw}=syntheticPcpRaster(options),mask=new Uint8Array(width*height);
  for(let y=0;y<height;y+=1)for(let x=0;x<width;x+=1){const at=y*(width*4+1)+1+x*4;mask[y*width+x]=(raw[at]+raw[at+1]+raw[at+2])/3<128?1:0;}
  return analyzeDiagram({width,height,mask},rows);
}

export function makeSyntheticFiles({runTag,volume,version=1}){
  if(!/^[a-z0-9-]{6,40}$/.test(runTag||'')||![1000,3500,5000,10000,20000].includes(volume)||!Number.isInteger(version)||version<1)throw new Error('Use a versioned synthetic 1k/3.5k/5k/10k/20k fixture.');
  const stamp=sha(`${runTag}:${volume}:${version}`).slice(0,8),generalLotCode=`L${stamp}`,orderCode=`P${stamp}`,customer='ST';
  const prefix=BigInt('0x'+sha(stamp).slice(0,15)).toString().padStart(20,'0');
  const rows=Array.from({length:volume},(_,index)=>{
    const number=index+1,cols=Array(33).fill('');
    cols[0]='PCP';cols[1]='S';cols[2]=customer;cols[5]='600';cols[6]='400';cols[7]='18';cols[8]='M';cols[10]='MDF';
    cols[11]=index<10?'G60040018':`P${number}`;cols[12]=String(number);cols[13]=`IT${String(number).padStart(6,'0')}`;
    cols[14]=prefix+String(number).padStart(7,'0');cols[15]=index<10?'A-GROUP':`A${number}`;cols[16]=index<10?'B-GROUP':`B${number}`;cols[21]='BR';
    cols[23]=index===volume-1?'fixture-image.png':index===volume-2?'fixture-image-heavy.png':'';cols[24]=cols[14];cols[25]=generalLotCode;cols[26]='CORTAR-BORDEAR';cols[28]=orderCode;
    return cols;
  });
  const pcp=Buffer.from(rows.map(row=>row.map(quote).join('\t')).join('\r\n')+'\r\n');
  if(pcp.length>20*1024*1024)throw new Error('Synthetic PCP exceeds the current parser limit.');
  const decoded=parsePcpDelimitedText(pcp.toString());
  if(decoded.length!==volume)throw new Error('The real PCP decoder did not preserve every source row.');
  const normalized=decoded.map((cols,index)=>{
    const identity=pcpRowIdentity(cols,index+1);if(identity.errors.length||!identity.physicalBarcode)throw new Error('Synthetic PCP identity validation failed.');
    return {row_number:index+1,raw_cells:cols,generalLotCode,clientLotCode:orderCode,orderCode,customer,projectName:'S',environmentName:'S',moduleName:cols[15],
      pieceCode:identity.pieceCode,machiningCode:identity.machiningCode,machiningSideA:identity.machiningSideA,machiningSideB:identity.machiningSideB,machiningSource:'pcp:P/Q',
      imageFileName:index===volume-1?'fixture-image.png':index===volume-2?'fixture-image-heavy.png':'',noPhysicalBarcode:false,routedWithoutLabel:false,pieceName:cols[11],materialCode:'M',material:'MDF',color:'BR',thickness:'18',width:'600',height:'400',quantity:1,
      manualJoinery:false,manualJoineryReason:'',sourceGroup:'PCP',lineSequence:String(index+1),barcode:identity.traceabilityCode,physicalBarcode:identity.physicalBarcode,checkBarcode:cols[24],route:cols[26],sourceFormat:'tsv'};
  });
  const line=(index,quantity=1,{equivalent=false,unmatched=false}={})=>[generalLotCode,orderCode,quantity,equivalent?'':unmatched?`${prefix}9999999`:`0${prefix.slice(1)}${String(index+1).padStart(7,'0')}`,equivalent?'':unmatched?'UNMATCHED.000000':rows[index][13],equivalent?'G60040018':unmatched?'MISSING-SOURCE':rows[index][11],customer].join(';');
  const few=Math.max(1,Math.floor(volume*.01));
  const sources={
    few_missing:{text:header+Array.from({length:few},(_,i)=>line(volume-few+i)).join('\r\n')+'\r\n',expected:{source_rows:few,declared_missing_quantity:few,original_pieces:volume,external_completions:volume-few,open_replacements:few}},
    all_missing:{text:header+Array.from({length:volume},(_,i)=>line(i)).join('\r\n')+'\r\n',expected:{source_rows:volume,declared_missing_quantity:volume,original_pieces:volume,external_completions:0,open_replacements:volume}},
    equivalent_quantity:{text:header+line(0,3,{equivalent:true})+'\r\n',expected:{source_rows:1,declared_missing_quantity:3,equivalent_population:10,original_pieces:volume,external_completions:volume-3,open_replacements:3,unit_identity_proven:false}},
    zero_missing:{text:header,expected:{source_rows:0,declared_missing_quantity:0,original_pieces:volume,external_completions:volume,open_replacements:0,requires_explicit_official_declaration:true}},
    unmatched_source:{text:header+line(volume-1,1,{unmatched:true})+'\r\n',expected:{source_rows:1,declared_missing_quantity:1,original_pieces:volume,can_apply:false,external_completions:0,requires_review:true}},
  };
  const csvs={};
  for(const [name,source] of Object.entries(sources)){
    const bytes=Buffer.from(source.text);if(bytes.length>2*1024*1024)throw new Error('Synthetic official CSV exceeds 2 MiB.');
    const prepared=prepareExternalCsv(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
    if(prepared.validation.invalidCount||prepared.validation.rowCount>20000||prepared.validation.quantity>20000)throw new Error('Official parser rejected the synthetic CSV.');
    csvs[name]={fileName:`${name}.csv`,bytes,base64:bytes.toString('base64'),mapping:prepared.mapping,sha256:sha(bytes),expected:source.expected};
  }
  // These are rejection fixtures, never a zero-missing declaration.
  const invalid={empty:Buffer.alloc(0),truncated:Buffer.from(header+'"unclosed'),all_rejected:Buffer.from(header+[generalLotCode,orderCode,-1,'','','',''].join(';')+'\r\n')};
  return {runTag,version,volume,generalLotCode,orderCode,customer,pcp,normalized,csvs,invalid,oracle:{original_pieces:volume,replacement_pieces:0,operator_production_entries_delta:0,operator_stage_readings_delta:0,shipping_inferred:0,required_route:['cut','edge','separation','packaging'],equivalent_group_size:10}};
}

export async function writeSyntheticFiles({directory,runTag,volumes=[1000,5000,10000,20000],version=1}){
  const out=resolve(directory);if(!out.startsWith('/private/tmp/'))throw new Error('Synthetic benchmark bytes belong in /private/tmp.');
  await mkdir(out,{mode:0o700});const reports=[];
  for(const volume of volumes){
    const data=makeSyntheticFiles({runTag,volume,version}),folder=join(out,String(volume));await mkdir(folder,{mode:0o700});
    const originalFile=join(folder,'composition.tsv');await writeFile(originalFile,data.pcp,{mode:0o600,flag:'wx'});
    const images=[];for(const heavy of [false,true]){const bytes=syntheticPcpImage({heavy}),fileKey=heavy?'FIXTURE-IMAGE-HEAVY.PNG':'FIXTURE-IMAGE.PNG',file=join(folder,fileKey),analysis=syntheticPcpImageAnalysis(data.normalized.slice(heavy?-2:-1,heavy?-1:undefined),{heavy});if(analysis.status!=='detected')throw new Error('Real B1 analyzer did not recognize the fixture image.');await writeFile(file,bytes,{mode:0o600,flag:'wx'});images.push({fileKey,file,bytes:bytes.length,sha256:sha(bytes),width:640,height:480,analysis});}
    const image=await readFile(images[0].file),imageFile=images[0].file;
    const originalParts=[];for(let offset=0,part=0;offset<data.pcp.length;offset+=262144,part+=1)originalParts.push({part,base64:data.pcp.subarray(offset,offset+262144).toString('base64')});
    const rowsParts=[];for(let offset=0,part=0;offset<data.normalized.length;offset+=50,part+=1)rowsParts.push({part,firstRow:offset+1,lastRow:Math.min(offset+50,data.normalized.length),finalize:offset+50>=data.normalized.length,rows:data.normalized.slice(offset,offset+50)});
    const csv={};
    for(const [name,value] of Object.entries(data.csvs)){const file=join(folder,value.fileName);await writeFile(file,value.bytes,{mode:0o600,flag:'wx'});csv[name]={fileName:value.fileName,file,bytes:value.bytes.length,base64:value.base64,mapping:value.mapping,sha256:value.sha256,expected:value.expected};}
    for(const [name,bytes] of Object.entries(data.invalid))await writeFile(join(folder,`${name}.csv`),bytes,{mode:0o600,flag:'wx'});
    const context={runTag,version,volume:data.volume,generalLotCode:data.generalLotCode,orderCode:data.orderCode,customer:data.customer,originalFile,originalSha256:sha(data.pcp),originalBytes:data.pcp.length,originalParts,rowsParts,imageFile,imageBytes:image.length,imageSha256:sha(image),images,
      metadata:{order_code:data.orderCode,lot_code:data.generalLotCode,customer:data.customer,project_name:'S'},csv,oracle:data.oracle};
    const raw=JSON.stringify(context),contextFile=join(folder,'plan-context.json');await writeFile(contextFile,raw,{mode:0o600,flag:'wx'});
    reports.push({volume,version,general_lot_code:data.generalLotCode,original_file:originalFile,original_bytes:data.pcp.length,original_sha256:sha(data.pcp),normalized_rows:data.normalized.length,original_parts:originalParts.length,row_parts:rowsParts.length,image:{bytes:image.length,sha256:sha(image),width:640,height:480},images:images.map(({file,analysis,...value})=>({...value,analysis})),context_file:contextFile,context_sha256:sha(raw),
      csv:Object.fromEntries(Object.entries(csv).map(([name,value])=>[name,{bytes:value.bytes,sha256:value.sha256,expected:value.expected}])),oracle:data.oracle});
  }
  const report={format:'leoflow-synthetic-files-v1',run_tag:runTag,fixture_version:version,volumes:reports,production_writes:false,real_parsers_exercised:true,server_semantic_validation:false};
  await writeFile(join(out,'files-manifest.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600,flag:'wx'});return report;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{const {values}=parseArgs({options:{directory:{type:'string'},'run-tag':{type:'string'},version:{type:'string',default:'1'},volumes:{type:'string',default:'1000,5000,10000,20000'}}});
    const result=await writeSyntheticFiles({directory:values.directory,runTag:values['run-tag'],version:Number(values.version),volumes:values.volumes.split(',').map(Number)});
    console.log(JSON.stringify({run_tag:result.run_tag,volumes:result.volumes.map(value=>({volume:value.volume,pcp_bytes:value.original_bytes,official_csv_bytes:value.csv.all_missing.bytes,normalized_rows:value.normalized_rows})),real_parsers_exercised:true,server_semantic_validation:false,production_writes:false}));
  }catch(error){console.error(error.message);process.exitCode=1;}
}
