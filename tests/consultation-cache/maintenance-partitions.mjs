import assert from 'node:assert/strict';

export const MAINTENANCE_CI_PARTS=Object.freeze(['base','truncate-a1','truncate-a2','truncate-b','truncate-c']);
export const MAINTENANCE_COMMON_CHECKS=Object.freeze([
 'captured34-role-flags-and-database-owner','original86-function-semantic-baseline',
 'candidate-installs-disabled','all4-dtos-2actors-before-maintenance',
 'business-content-identical-after-maintenance-and-truncate-rollbacks',
 'complete-cache-rollback-restores-exact-original-schema-and-business',
 'original86-function-guard-after-rollback','candidate-reapply-disabled-returns-canonical-dtos',
]);
export const MAINTENANCE_BASE_CHECKS=Object.freeze([...MAINTENANCE_COMMON_CHECKS,
 'ANALYZE public.production_pieces','VACUUM public.production_pieces',
 'ANALYZE private.consultation_cache_entries_v3','VACUUM private.consultation_cache_entries_v3',
 'REINDEX TABLE public.production_pieces','VACUUM FULL public.production_pieces',
 'REINDEX TABLE private.consultation_cache_entries_v3',
 'update-privilege-plus-RLS-off-cannot-poison-payload','unexpected-trigger-blocks-cache-and-owner-rearm',
]);
const ranges=Object.freeze({full:[0,21],base:[0,0],'truncate-a':[0,7],
 'truncate-a1':[0,3],'truncate-a2':[3,7],'truncate-b':[7,14],'truncate-c':[14,21]});

function partitionRange(part){
 assert.ok(Object.hasOwn(ranges,part),'Unknown maintenance proof partition');
 return ranges[part];
}

export function maintenancePartitionRelations(part,catalog){
 const [start,end]=partitionRange(part);
 assert.ok(Array.isArray(catalog),'Maintenance revision catalog is required');
 assert.equal(catalog.length,21,'Every captured and additional revision relation must be covered');
 assert.equal(new Set(catalog).size,21,'Maintenance revision catalog must not contain duplicates');
 assert.ok(catalog.every(name=>typeof name==='string'&&name.length>0),'Invalid maintenance revision relation');
 assert.deepEqual(catalog,[...catalog].sort(),'Maintenance revision catalog must retain its canonical order');
 return catalog.slice(start,end);
}

export function maintenancePartitionCheckCount(part){
 const [start,end]=partitionRange(part);
 return part==='full'?38:part==='base'?17:MAINTENANCE_COMMON_CHECKS.length+end-start;
}
