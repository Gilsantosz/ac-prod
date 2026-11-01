import assert from 'node:assert/strict';

export const COLD_WAITER_CHECK_IDS=Object.freeze([
 'cold-publisher-nine-waiters',
 'nine-post-publication-lookups-without-target-lock',
 'parent-owned-lock-remains-exclusive',
 'different-request-miss-reacquires-exclusive-lock',
 'aborted-publisher-follower-reacquires-exclusive-lock',
 'waiter-lock-timeout-propagates-without-residue',
 'waiter-cancellation-propagates-without-residue',
 'lookup-marker-error-is-not-swallowed',
 'canonical-marker-error-is-not-swallowed',
 'waiting-page-revision-change-rejects-stale-token',
 'permission-denials-match-canonical',
 'admission-bounds-and-business-data-preserved',
]);

export const SCOPE_REUSE_WINDOW_CHECK_IDS=Object.freeze([
 'profile-change-after-initial-scope',
 'permission-change-after-initial-scope',
 'resource-revision-change-after-initial-scope',
 'permission-change-during-target-wait',
 'page-revision-change-during-target-wait',
]);

export function assertColdWaitersProof(result){
 assert.equal(result.phase,'PASS','Cold waiter native proof must pass');
 assert.ok(Array.isArray(result.checks),'Cold waiter semantic checks are required');
 assert.equal(result.checks.length,COLD_WAITER_CHECK_IDS.length,'All cold waiter checks are required exactly once');
 assert.deepEqual(result.checks.map(check=>check.id).sort(),[...COLD_WAITER_CHECK_IDS].sort(),'Cold waiter checks were omitted or duplicated');
 for(const check of result.checks)assert.equal(check.passed,true,'Cold waiter check failed: '+check.id);
 assert.equal(result.cold_waiters?.count,9,'Nine independent native waiter connections are required');
 assert.equal(result.cold_waiters?.post_publication_without_target_lock,9,'All nine lookups must be observed without the target mutex');
 assert.equal(result.cold_waiters?.entry_count,1,'The shared request must publish exactly one cache entry');
 assert.ok(Array.isArray(result.scope_reuse_window_checks),'Scope baseline reuse needs focused race evidence');
 assert.deepEqual(result.scope_reuse_window_checks.map(check=>check.id).sort(),[...SCOPE_REUSE_WINDOW_CHECK_IDS].sort(),'All five scope race windows are required exactly once');
 for(const check of result.scope_reuse_window_checks)assert.equal(check.passed,true,'Scope race failed: '+check.id);
 return true;
}
