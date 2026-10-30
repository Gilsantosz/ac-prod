import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { durablePcpPlan,durableCsvPlan } from './leoflow-durable-plans.mjs';

const ref = path => ({ $value: path });
const step = (path,body={},extra={}) => ({path,body,expect:{status:200},...extra});
const actor = credential => ({credential,sectorId:'REPLACE_WITH_AUTHORIZED_SYNTHETIC_SECTOR_UUID',resources:[{kind:'general_lot',id:'REPLACE_WITH_SEEDED_BATCH_UUID'}]});

export function fixtureTemplate() {
  return {
    contractVersion:1,bindingRequired:true,fixtureId:'REPLACE_WITH_UNIQUE_FIXTURE_ID',schemaSha:'REPLACE_WITH_INSTALLED_40_HEX_COMMIT_SHA',
    target:{classification:'staging',projectRef:'replace-staging-ref',supabaseUrl:'https://replace-staging-ref.supabase.co',frontendUrl:'https://replace-staging-frontend.invalid'},
    accountsFile:'accounts.private.json',authSpacingMs:2100,periodMs:5000,producerPeriodMs:60000,readTimeoutMs:15000,maxInFlight:500,maxGeneratorDelayMs:1000,queueIntervalMs:5000,drainTimeoutMs:600000,
    readers:Array.from({length:200},(_,index)=>actor(`reader-${String(index+1).padStart(3,'0')}`)),observer:actor('canonical-observer'),
    openingPlan:{name:'open-initial-snapshot',steps:[step('/rest/v1/rpc/get_order_consultation_initial_v2',{p_kind:ref('resource.kind'),p_target_id:ref('resource.id'),p_limit:50,p_missing_limit:3},
      {capture:{revision:'revision'},expect:{status:200,assertions:[{path:'found',equals:true},{path:'revision',exists:true},{path:'initial_page.revision',sameAs:'revision'},{path:'initial_page.sector_id',sameAs:'sector_id'},{path:'initial_page.rows',maximumLength:50}]}})]},
    revisionPolling:{intervalMs:4000,jitterMs:200,plan:{name:'visible-resource-revision',steps:[
      step('/rest/v1/rpc/get_order_consultation_revision_v2',{p_kind:ref('resource.kind'),p_target_id:ref('resource.id')},{capture:{revision:'revision'},expect:{status:200,assertions:[{path:'found',equals:true},{path:'revision',exists:true}]}}),
    ]}},
    actions:[{name:'summary',steps:[
      step('/rest/v1/rpc/get_order_consultation_summary_v2',{p_kind:ref('resource.kind'),p_target_id:ref('resource.id')},{capture:{revision:'revision'},expect:{status:200,assertions:[{path:'revision',exists:true}]}}),
    ]},{name:'first-composition-page',steps:[
      step('/rest/v1/rpc/list_order_consultation_pieces_v2',{p_kind:ref('resource.kind'),p_target_id:ref('resource.id'),p_revision:ref('revision'),p_after:null,p_limit:50,p_filters:{},p_include_totals:false},{expect:{status:200,assertions:[{path:'revision',equals:ref('revision')},{path:'rows',maximumLength:50}]}}),
    ]},{name:'documented-and-physical-missing',steps:[
      step('/rest/v1/rpc/list_order_consultation_missing_v2',{p_batch_id:ref('resource.id'),p_revision:ref('revision'),p_after:null,p_limit:50,p_filters:{},p_include_totals:false},{expect:{status:200,assertions:[{path:'revision',equals:ref('revision')},{path:'rows',maximumLength:50}]}}),
    ]}],
    // These observer RPCs belong ONLY to the disposable benchmark fixture.
    // Their implementations must independently query the seeded canonical data.
    environmentProbe:{name:'staging-fixture-marker',steps:[step('/rest/v1/rpc/get_leoflow_load_environment_v1',{p_fixture_id:ref('fixtureId')})]},
    queue:{name:'canonical-queue',steps:[step('/rest/v1/rpc/get_leoflow_load_queue_v1',{p_fixture_id:ref('fixtureId')},{capture:{queued:'queued',processing:'processing',oldestAgeMs:'oldest_age_ms',serverNow:'server_now',receivingUnaccepted:'receiving_unaccepted',excludedFaultJobs:'excluded_fault_jobs'}})]},
    integrity:{
      before:{name:'canonical-before',steps:[step('/rest/v1/rpc/get_leoflow_load_integrity_v1',{p_fixture_id:ref('fixtureId')},{capture:{baseline:''},expect:{status:200,assertions:[{path:'production_entries',equals:0},{path:'operator_stage_readings',equals:0}]}})]},
      after:{name:'canonical-after',steps:[step('/rest/v1/rpc/get_leoflow_load_integrity_v1',{p_fixture_id:ref('fixtureId')},{expect:{status:200,assertions:[
        {path:'production_entries',sameAsBefore:'baseline.production_entries'},
        {path:'operator_stage_readings',sameAsBefore:'baseline.operator_stage_readings'},
        ...['duplicate_effects','unexpected_missing','unexpected_missing_identity','unexpected_replacements','unexpected_automatic_substitutes','cross_sector_ownership_mismatches','shipping_inferred','route_prefix_mismatches','original_hash_mismatches','official_source_hash_mismatches','equivalent_group_mismatches','original_identity_mismatches','image_association_mismatches','image_b1_mismatches','pcp_count_mismatches','unfinished_jobs'].map(path=>({path,equals:0})),
      ]}})]},
    },
    isolationChecks:[
      {credential:'reader-001',resource:{id:'REPLACE_WITH_OTHER_SECTOR_BATCH_UUID'},plan:{name:'reader-cannot-read-other-sector',steps:[{path:'/rest/v1/rpc/get_order_consultation_summary_v2',body:{p_kind:'general_lot',p_target_id:ref('resource.id')},expect:{status:200,assertions:[{path:'found',equals:false}]}}]}},
      {credential:'pcp-3',resource:{id:'REPLACE_WITH_OTHER_SECTOR_BATCH_UUID'},plan:{name:'writer-cannot-read-other-sector',steps:[{path:'/rest/v1/rpc/get_order_consultation_summary_v2',body:{p_kind:'general_lot',p_target_id:ref('resource.id')},expect:{status:200,assertions:[{path:'found',equals:false}]}}]}},
    ],
    producers:{
      pcp:{actors:Array.from({length:4},(_,i)=>actor(`pcp-${i+1}`)),plan:durablePcpPlan()},
      csv:{actors:Array.from({length:4},(_,i)=>actor(`csv-${i+1}`)),plan:durableCsvPlan()},
    },
  };
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.length!==3){console.error('Usage: node tests/load/leoflow-fixture-template.mjs /private/path/fixture.json');process.exitCode=1;}
  else await writeFile(process.argv[2],JSON.stringify(fixtureTemplate(),null,2)+'\n',{mode:0o600,flag:'wx'});
}
