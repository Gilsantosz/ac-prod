import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import { copyVerifiedBackup, MAX_DRIVE_BACKUP_BYTES } from '../../supabase/functions/_shared/driveRetention/verifiedBackup.mjs';
const oauthSource=ts.transpileModule(await readFile(new URL('../../supabase/functions/_shared/driveRetention/oauth.ts',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/^export /gm,'');
const source = oauthSource+'\n'+ts.transpileModule(await readFile(new URL('../../supabase/functions/sync-google-drive-archive/index.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText.replace(/^import .*?;\n/gm, '');
const bytes = new TextEncoder().encode('synthetic backup');
function setup({ role = 'admin', scope = 'LSM', corrupt = false, catalogError = false, fileVisible = true } = {}) {
  let handler; const actions = [], requests = [];
  const file = { id: 'backup-fixture', file_name: 'fixture.json', storage_path: 'fixture.json', status: 'available',
    file_size: bytes.length, external_storage_provider: 'google_drive', external_file_id: 'catalog-drive-id' };
  const admin = { rpc: async () => ({data:null}), from(table) {
    let update;
    const query = { select: () => query, eq: () => query, order: () => query, limit: () => query,
      update(value) { update = value; return query; }, insert: async () => ({ error: null }),
      maybeSingle: async () => ({ data: table === 'pcp_integration_settings' ? { id: 'setting', enabled: true, drive_folder_id: 'owned-folder-12345' } : fileVisible ? file : null }),
      then(resolve, reject) {
        const result = update ? { error: table === 'backup_files' && catalogError ? Error('catalog unavailable') : null } : { data: [file] };
        if (update) actions.push(table === 'backup_files' && update.external_sync_status === 'synced' ? 'catalog' : 'status');
        return Promise.resolve(result).then(resolve, reject);
      },
    }; return query;
  }, storage: { from: () => ({ download: async () => { actions.push('local-read'); return { data: new Blob([bytes]) }; },
    remove: async () => { actions.push('DELETE'); throw Error('DELETION_MUST_NOT_OCCUR'); },
  }) } };
  vm.runInNewContext(source, { copyVerifiedBackup, MAX_DRIVE_BACKUP_BYTES, crypto, TextEncoder, Uint8Array, Response, URL, URLSearchParams, AbortSignal,
    corsHeaders: {}, json: (body, status = 200) => new Response(JSON.stringify(body), { status }),
    requireAiUser: async () => ({ admin, user: { id: 'admin' }, profile: { role, active: true, workspace_id: scope } }),
    Deno: { env: { get: () => 'fake-credential' }, serve: value => { handler = value; } },
    fetch: async (url, options) => {
      requests.push(String(url));
      if (String(url).includes('oauth2.googleapis.com')) return Response.json({ access_token: 'TOKEN_MUST_NOT_LEAK' });
      if (String(url).includes('?alt=media')) { actions.push('readback'); return new Response(corrupt ? 'bad' : bytes); }
      if (options?.method === 'PATCH' || options?.method === 'POST') { actions.push('upload'); return Response.json({ id: 'catalog-drive-id', webViewLink: 'https://drive.google.com/file/d/catalog-drive-id/view' }); }
      return Response.json({ files: [] });
    },
  });
  return { actions, requests, call: body => handler(new Request('https://example.test', { method: 'POST', body: JSON.stringify(body) })) };
}
test('sync reads back bytes before saving catalog and retains local object', async () => {
  const h = setup(), r = await h.call({}); const body = await r.json();
  assert.equal(body.synced, 1); assert.deepEqual(h.actions.slice(0, 4), ['local-read', 'upload', 'readback', 'catalog']);
  assert.equal(h.actions.includes('DELETE'), false);
});
test('corrupt readback fails and cannot mark synced or delete local source', async () => {
  const h = setup({ corrupt: true }), body = await (await h.call({})).json();
  assert.equal(body.failed, 1); assert.equal(h.actions.includes('catalog'), false); assert.equal(h.actions.includes('DELETE'), false);
});
test('catalog persistence failure is returned, preserving local copy', async () => {
  const h = setup({ catalogError: true }), body = await (await h.call({})).json();
  assert.equal(body.failed, 1); assert.equal(h.actions.includes('DELETE'), false);
});
test('local deletion remains blocked before any network operation', async () => {
  const h = setup(); assert.equal((await h.call({ archiveLocal: true })).status, 422); assert.equal(h.requests.length, 0);
});
test('download uses only the sector catalog ID and returns private bytes', async () => {
  const h = setup(), response = await h.call({ operation: 'download', backupFileId: 'backup-fixture', fileId: 'untrusted-id' });
  assert.equal(response.status, 200); assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(await response.text(), new TextDecoder().decode(bytes)); assert.equal(h.requests.some(url => url.includes('untrusted-id')), false);
});
test('catalog miss or missing workspace denies download before OAuth', async () => {
  for (const options of [{ fileVisible: false }, { scope: null }, { role: 'manager' }]) {
    const h = setup(options), r = await h.call({ operation: 'download', backupFileId: 'other-sector-file' });
    assert.ok([403, 404].includes(r.status)); assert.equal(h.requests.length, 0);
  }
});
