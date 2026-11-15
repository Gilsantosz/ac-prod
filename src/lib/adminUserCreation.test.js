import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import * as authErrors from '../../supabase/functions/_shared/adminAuthErrors.mjs';
import * as landingPages from '../../supabase/functions/_shared/defaultLandingPage.mjs';
import * as delegation from '../../supabase/functions/_shared/pagePermissionDelegation.mjs';
import * as phone from '../../supabase/functions/_shared/reportPhone.mjs';

const source = readFileSync(resolve(process.cwd(), 'supabase/functions/admin-users/index.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const callerId = '00000000-0000-4000-8000-000000000001', accountId = '00000000-0000-4000-8000-000000000002';
function fixture({ createError = null, role = 'admin', callerPermissions = {}, linked = null, existing = null, ban = null, listError = null } = {}) {
  const caller = { id: callerId, role, active: true, permissions: callerPermissions, managed_cells: [] };
  const writes = [];
  const auth = {
    createUser: vi.fn(async () => ({ data: createError ? null : { user: { id: accountId } }, error: createError })),
    listUsers: vi.fn(async ({ page }) => ({ data: { users: page === 1 ? Array.from({ length: 100 }, (_, i) => ({ id: `other-${i}`, email: `other-${i}@fixture.invalid` })) : [{ id: accountId, email: 'embalagem@leoflow.net', banned_until: ban }] }, error: listError })),
    updateUserById: vi.fn(async () => ({ data: { user: { id: accountId } }, error: null })),
  };
  const admin = {
    auth: { getUser: async () => ({ data: { user: { id: callerId } } }), admin: auth },
    from: table => {
      let by, email, payload;
      const builder = {
        select: () => builder, eq: (_, value) => { by = value; return builder; }, ilike: (_, value) => { email = value; return builder; },
        maybeSingle: async () => ({ data: by === callerId ? caller : email ? existing : linked, error: null }),
        upsert: data => { payload = data; writes.push({ table, data }); return builder; },
        single: async () => ({ data: payload, error: null }),
        insert: data => { writes.push({ table, data }); return Promise.resolve({ error: null }); },
        then: resolve => resolve({ data: table === 'cells' ? [{ id: 'cut', name: 'Corte', active: true }] : [], error: null }),
      };
      return builder;
    },
  };
  let handler;
  vm.runInNewContext(compiled, {
    exports: {}, console: { error: vi.fn() }, Response,
    Deno: { env: { get: key => key === 'SUPABASE_URL' ? 'https://fixture.invalid' : 'synthetic-only' }, serve: value => { handler = value; } },
    require: id => {
      if (id.startsWith('https:')) return { createClient: () => admin };
      if (id.includes('adminAuthErrors')) return authErrors;
      if (id.includes('defaultLandingPage')) return landingPages;
      if (id.includes('pagePermissionDelegation')) return delegation;
      if (id.includes('reportPhone')) return phone;
      if (id.includes('sectorWorkspaceTransport')) return { requestSectorId: () => null };
      return { createWorkspaceClient: () => { throw new Error('Unexpected scoped edit'); } };
    },
  });
  const send = async (body = {}, token = true) => {
    const response = await handler(new Request('https://fixture.invalid/functions/v1/admin-users', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer synthetic' } : {}) },
      body: JSON.stringify({ action: 'create', email: 'embalagem@leoflow.net', password: 'synthetic-password', name: 'Embalagem', role: 'operator', managed_cells: ['Corte'], permissions: { view_order_consultation: true }, ...body }),
    }));
    return { status: response.status, body: await response.json() };
  };
  return { send, auth, writes };
}

describe('cadastro administrativo com erro real de autenticação', () => {
  it.each([{view_users:false,manage_users:true},{view_users:true,manage_users:false}])('does not let a manager bypass an unchecked Users permission (%j)', async callerPermissions => {
    const test=fixture({role:'manager',callerPermissions});
    expect((await test.send({permissions:{}})).status).toBe(403);
    expect(test.auth.createUser).not.toHaveBeenCalled();expect(test.writes).toHaveLength(0);
  });
  it.each([
    { code: 'weak_password', status: 422 },
    { name: 'AuthWeakPasswordError', status: 422 },
    { message: 'Password is known to be weak and easy to guess, please choose a different one.', status: 422 },
  ])('reports a refused password instead of a duplicate (%j)', async createError => {
    const test = fixture({ createError });
    const result = await test.send();
    expect(result.status).toBe(422);
    expect(result.body).toMatchObject({ success: false, code: 'weak_password' });
    expect(result.body.error).toContain('senha');
    expect(result.body.error).not.toContain('e-mail já');
    expect(test.auth.listUsers).not.toHaveBeenCalled();
    expect(test.auth.updateUserById).not.toHaveBeenCalled();
    expect(test.writes).toHaveLength(0);
  });

  it.each([{ code: 'validation_failed', status: 422 }, { status: 422, message: 'Unrelated validation error' }])('does not treat an arbitrary 422 as a duplicate (%j)', async createError => {
    const test = fixture({ createError });
    expect((await test.send()).status).toBe(422);
    expect(test.auth.listUsers).not.toHaveBeenCalled();
  });

  it('creates a valid account and retains selected scope and page permissions', async () => {
    const test = fixture();
    const result = await test.send();
    expect(result.status).toBe(201);
    expect(result.body.user).toMatchObject({ id: accountId, email: 'embalagem@leoflow.net', role: 'operator', managed_cells: ['Corte'], permissions: { view_order_consultation: true }, active: true });
    expect(result.body.user.access_scope.default_page).toBeNull();
    expect(test.writes.filter(write => write.table === 'profiles')).toHaveLength(1);
    expect(test.auth.listUsers).not.toHaveBeenCalled();
  });

  it.each(['/consulta-mobile', '/coleta', '/embalagem', '//example.test'])('stores only a permitted landing page for a delegated registration (%s)', async path => {
    const permissions = { view_order_consultation: true };
    const test = fixture({ role: 'manager', callerPermissions: { ...permissions, view_users: true, manage_users: true } });
    const result = await test.send({ permissions, access_scope: { default_page: path, machines: ['Outside'], people_teams: { invalid: {} } } });
    expect(result.status).toBe(201);
    expect(result.body.user.access_scope).toEqual({
      cells: ['Corte'], machines: [], default_page: path === '/consulta-mobile' ? path : null,
    });
  });

  it('finds a confirmed orphaned duplicate beyond the first page and completes only that account', async () => {
    const test = fixture({ createError: { code: 'email_exists', status: 422 } });
    expect((await test.send()).status).toBe(201);
    expect(test.auth.listUsers).toHaveBeenNthCalledWith(2, { page: 2, perPage: 100 });
    expect(test.auth.updateUserById.mock.calls[0][0]).toBe(accountId);
  });

  it.each([{ linked: { id: accountId } }, { ban: '9999-12-31T23:59:59Z' }, { ban: 'infinity' }])('does not overwrite a linked or blocked account (%j)', async options => {
    const test = fixture({ ...options, createError: { code: 'user_already_exists' } });
    expect((await test.send()).status).toBe(409);
    expect(test.auth.updateUserById).not.toHaveBeenCalled();
    expect(test.writes).toHaveLength(0);
  });

  it('reports an auth listing failure honestly and never updates an unconfirmed identity', async () => {
    const test = fixture({ createError: { code: 'email_exists' }, listError: { status: 500, message: 'Scan error banned_until' } });
    const result = await test.send();
    expect(result.status).toBe(503);
    expect(result.body.error).toContain('consultar a autenticação');
    expect(test.auth.updateUserById).not.toHaveBeenCalled();
  });

  it('preserves authentication, role hierarchy and administrator-only account reconciliation', async () => {
    const unauthorized = fixture();
    expect((await unauthorized.send({}, false)).status).toBe(401);
    expect(unauthorized.auth.createUser).not.toHaveBeenCalled();
    const manager = fixture({ role: 'manager', createError: { code: 'email_exists' } });
    expect((await manager.send({ role: 'admin' })).status).toBe(403);
    expect((await manager.send({ permissions: {} })).status).toBe(409);
    expect(manager.auth.listUsers).not.toHaveBeenCalled();
  });
});
