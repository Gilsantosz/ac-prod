import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {cacheHotPathCandidate,assertHotPathSql,CACHE_CLEAR_SQL,HISTORICAL_CANDIDATE_SHA256,HOT_PATH_POLICY_SQL,HOT_PATH_READ_SQL,HOT_PATH_REVISION_SQL,HOT_PATH_CATALOG_SQL,HOT_PATH_SHA256,HOT_PATH_READ_BODY_MD5,HOT_PATH_REVISION_BODY_MD5,HOT_PATH_POLICY_COMPILED_MD5,HOT_PATH_CATALOG_BODY_MD5} from './build-cache-hot-path.mjs';
import {guardedCandidate} from './build-guarded-candidate.mjs';
import {stagingRelease} from './build-staging-release.mjs';

test('historical candidate is immutable; changes are limited to shared read fragments and safe cache eviction',async()=>{
 const historical=await readFile(new URL('./consultation-cache-workspace-candidate.sql',import.meta.url),'utf8');
 assert.equal(createHash('sha256').update(historical).digest('hex'),HISTORICAL_CANDIDATE_SHA256);
 const candidate=await cacheHotPathCandidate();let restored=candidate.sql;
 for(const [replacement,pattern]of[[HOT_PATH_POLICY_SQL,/CREATE POLICY consultation_cache_read_v3 ON private\.consultation_cache_entries_v3[\s\S]*?;/],[HOT_PATH_READ_SQL,/CREATE FUNCTION private\.consultation_cache_read_v3\([\s\S]*?\$f\$;/],[HOT_PATH_REVISION_SQL,/CREATE FUNCTION private\.consultation_cache_revision_v3\([\s\S]*?\$f\$;/],[HOT_PATH_CATALOG_SQL,/CREATE FUNCTION private\.consultation_cache_catalog_v3\([\s\S]*?\$f\$;/]]){
  const original=historical.match(pattern);assert.ok(original);assert.equal(restored.split(replacement).length,2);restored=restored.replace(replacement,original[0]);
 }
 assert.equal(restored.split(CACHE_CLEAR_SQL).length,4,'Authority, truncate and activation must all support pg-safeupdate');
 restored=restored.replaceAll(CACHE_CLEAR_SQL,'DELETE FROM private.consultation_cache_entries_v3;');
 assert.equal(restored,historical,'No other historical guard, helper, permission, trigger or metadata may change');
 assert.equal(candidate.hot_path_sha256,HOT_PATH_SHA256);assert.equal(createHash('sha256').update(candidate.sql).digest('hex'),candidate.candidate_sha256);
});

test('all four shared fragments are byte-identical in prototype, guarded candidate and complete installer',async()=>{
 const release=await stagingRelease();
 for(const sql of [(await cacheHotPathCandidate()).sql,await guardedCandidate(),release.install])assert.equal(assertHotPathSql(sql),HOT_PATH_SHA256);
 assert.equal(release.contract.hot_path_sha256,HOT_PATH_SHA256);assert.equal(release.contract.read_body_md5,HOT_PATH_READ_BODY_MD5);assert.equal(release.contract.revision_body_md5,HOT_PATH_REVISION_BODY_MD5);assert.equal(release.contract.policy_compiled_md5,HOT_PATH_POLICY_COMPILED_MD5);assert.equal(release.contract.catalog_body_md5,HOT_PATH_CATALOG_BODY_MD5);
});

test('hot-path certification rejects a changed security condition or a duplicate function',async()=>{
 const {sql}=await cacheHotPathCandidate();
 assert.throws(()=>assertHotPathSql(sql.replace('AND consultation_cache_entries_v3.scope=(SELECT private.consultation_cache_scope_v3())','AND true')),/policy differs/);
 assert.throws(()=>assertHotPathSql(sql+'\n'+HOT_PATH_READ_SQL),/exactly one/);
 assert.throws(()=>assertHotPathSql(sql.replace(HOT_PATH_READ_SQL,HOT_PATH_READ_SQL.replace("USING errcode='40001'","USING errcode='00000'"))),/read RPC differs/);
});
