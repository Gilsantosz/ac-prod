const value=path=>({$value:path});
const rpc=(name,body,extra={})=>({name,path:`/rest/v1/rpc/${name}`,body,expect:{status:200},...extra});
const terminal={path:'state',equals:'completed',terminalFailures:['failed','conflict','stopped'],intervalMs:2000,maxMs:890000};

/** Only transport adapters: the real existing PCP commit/reconciliation engines
 * make every industrial decision on the server. These plans do not write pieces. */
export function durablePcpPlan({includeImages=true}={}){
  return {name:'durable-pcp-file',timeoutMs:900000,steps:[
    {name:'archive-pcp-original',path:'/storage/v1/object/productive-backups/{{fixtureId}}/{{requestKey}}/composition.tsv',method:'POST',rawFile:value('resource.originalFile'),sha256:value('resource.originalSha256'),maxBytes:12*1024*1024,contentType:'text/tab-separated-values',expect:{status:200}},
    rpc('create_pcp_import_batch',{p_file:{file_name:'composition.tsv',general_lot_code:value('resource.generalLotCode'),file_size:value('resource.originalBytes'),source_format:'tsv',total_lines:value('resource.volume'),valid_lines:value('resource.volume'),raw_xml_storage_path:'{{fixtureId}}/{{requestKey}}/composition.tsv'}},{capture:{batchId:'id'}}),
    rpc('begin_pcp_file_job_v1',{p_batch_id:value('batchId'),p_file_hash:value('resource.originalSha256'),p_file_bytes:value('resource.originalBytes'),p_rows:value('resource.volume'),p_metadata:value('resource.metadata')},{capture:{jobId:'job_id'}}),
    {forEach:value('resource.originalParts'),as:'part',steps:[rpc('stage_pcp_file_job_part_v1',{p_job_id:value('jobId'),p_kind:'original',p_part:value('part.part'),p_base64:value('part.base64'),p_rows:null},{name:'stage-pcp-original-part',transferPart:true})]},
    {forEach:value('resource.rowsParts'),as:'part',steps:[rpc('stage_pcp_file_job_part_v1',{p_job_id:value('jobId'),p_kind:'rows',p_part:value('part.part'),p_base64:null,p_rows:value('part.rows')},{name:'stage-pcp-rows-part',transferPart:true})]},
    rpc('accept_pcp_file_job_v1',{p_job_id:value('jobId')},{receipt:true,expect:{status:200,assertions:[{path:'durable',equals:true}]}}),
    rpc('get_file_job_v1',{p_job_id:value('jobId')},{name:'observe-pcp-terminal',poll:terminal,expect:{status:200,assertions:[{path:'kind',equals:'pcp'},{path:'batch_id',equals:value('batchId')}]}}),
    ...(includeImages?[
      {name:'upload-pcp-image',path:'/storage/v1/object/pcp-piece-images/{{batchId}}/{{requestKey}}/fixture-image.png',method:'POST',rawFile:value('resource.imageFile'),sha256:value('resource.imageSha256'),maxBytes:12*1024*1024,contentType:'image/png',expect:{status:200}},
      {name:'associate-pcp-image',path:'/rest/v1/pcp_piece_images',method:'POST',body:{batch_id:value('batchId'),file_key:'fixture-image.png',original_name:'fixture-image.png',storage_path:'{{batchId}}/{{requestKey}}/fixture-image.png',content_type:'image/png',byte_size:value('resource.imageBytes'),sha256:value('resource.imageSha256'),uploaded_by:value('actorId')},expect:{status:201}},
    ]:[]),
  ]};
}

export function durableCsvPlan(variant='few_missing'){
  if(!['few_missing','all_missing','equivalent_quantity','zero_missing','unmatched_source'].includes(variant))throw new Error('Unknown official synthetic CSV scenario.');
  return {name:`durable-official-csv-${variant}`,timeoutMs:900000,steps:[
    rpc('queue_external_packaging_preview_v1',{p_batch_id:value('resource.id'),p_file_name:value(`resource.csv.${variant}.fileName`),p_file_base64:value(`resource.csv.${variant}.base64`),p_mapping:value(`resource.csv.${variant}.mapping`)},{capture:{previewJobId:'job_id'},receipt:true}),
    rpc('get_file_job_v1',{p_job_id:value('previewJobId')},{name:'observe-external-preview',poll:terminal,capture:{importId:'resource_id'},expect:{status:200,assertions:[{path:'kind',equals:'external_preview'}]}}),
    rpc('queue_external_packaging_v1',{p_import_id:value('importId'),p_confirmation:value('resource.generalLotCode')},{capture:{applyJobId:'job_id'},receipt:true,expect:{status:200,assertions:[{path:'kind',equals:'external'},{path:'durable',equals:true}]}}),
    rpc('get_file_job_v1',{p_job_id:value('applyJobId')},{name:'observe-external-terminal',poll:terminal,expect:{status:200,assertions:[{path:'kind',equals:'external'},{path:'batch_id',equals:value('resource.id')}]}}),
  ]};
}

// Fixture setup only: drain this synchronous canonical path completely before
// handing newly arriving production files to the durable executor. It is never
// a fallback from a failed durable job or an alternative industrial engine.
export function legacyPcpFixtureSeedPlan({resume=false}={}){
  const initial=durablePcpPlan({includeImages:false}).steps.slice(0,2);
  return {name:'canonical-pcp-fixture-setup',timeoutMs:900000,steps:[...(resume?[]:initial),
    {forEach:value('resource.rowsParts'),as:'part',steps:[rpc('commit_pcp_import',{
      p_batch_id:value('batchId'),p_order_code:value('resource.orderCode'),p_lot_code:value('resource.generalLotCode'),p_customer:value('resource.customer'),p_project_name:'S',
      p_mapping_profile:'pcp_promob_semicolon_v2',p_mapping_version:2,p_rows:value('part.rows'),p_finalize:value('part.finalize'),
    },{name:'canonical-pcp-fixture-commit',expect:{status:200,assertions:[{path:'success',equals:true},{path:'batch_id',equals:value('batchId')},{path:'rows_imported',minimum:value('part.lastRow')},{path:'finalized',equals:value('part.finalize')}]}})]},
    {name:'canonical-pcp-fixture-readback',path:'/rest/v1/promob_import_batches?id=eq.{{batchId}}&select=id,status,total_parts,raw_xml_storage_path',method:'GET',expect:{status:200,assertions:[{path:'0.id',equals:value('batchId')},{path:'0.status',equals:'processed'},{path:'0.total_parts',equals:value('resource.volume')}] }},
  ]};
}
