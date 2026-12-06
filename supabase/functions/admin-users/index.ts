import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';
import { canDelegatePagePermission } from '../_shared/pagePermissionDelegation.mjs';
import { normalizeReportPhone } from '../_shared/reportPhone.mjs';
import { requestSectorId } from '../_shared/sectorWorkspaceTransport.mjs';
import { createWorkspaceClient } from '../_shared/sectorWorkspace.ts';
import { classifyAdminAuthError, findAuthUserByEmail } from '../_shared/adminAuthErrors.mjs';
import { normalizeDefaultLandingPage } from '../_shared/defaultLandingPage.mjs';
import { canResetPassword } from '../_shared/passwordResetScope.mjs';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, 'Content-Type': 'application/json' },
});

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALLOWED_ROLES = new Set([
  'operator',
  'user',
  'viewer',
  'supervisor',
  'leader',
  'quality',
  'quality_manager',
  'manager',
  'admin',
]);
const ROLE_RANK: Record<string, number> = {
  viewer: 10,
  operator: 10,
  supervisor: 20,
  quality: 25,
  quality_manager: 25,
  manager: 30,
  admin: 40,
};

type CallerProfile = {
  id: string;
  role: string;
  active: boolean | null;
  permissions: Record<string, unknown> | null;
  managed_cells: string[] | null;
  cell: string | null;
};

function normalizeRole(value: unknown): string {
  const role = String(value || 'operator').trim().toLowerCase();
  if (role === 'quality') return 'quality_manager';
  if (role === 'leader') return 'supervisor';
  if (role === 'user') return 'operator';
  return role;
}

function authorityRank(caller: CallerProfile): number {
  const roleRank = ROLE_RANK[normalizeRole(caller.role)] || 0;
  if (caller.permissions?.manage_users === true) return Math.max(roleRank, 20);
  if (caller.permissions?.manage_operators === true) return Math.max(roleRank, 15);
  return roleRank;
}

function canManageTarget(caller: CallerProfile, targetRole: string): boolean {
  if (normalizeRole(caller.role) === 'admin') return true;
  return (ROLE_RANK[normalizeRole(targetRole)] || 0) < authorityRank(caller);
}

function requestedPermissionEscalations(
  caller: CallerProfile,
  requested: Record<string, unknown>,
): string[] {
  if (normalizeRole(caller.role) === 'admin') return [];
  return Object.entries(requested)
    .filter(([, enabled]) => enabled === true)
    .map(([key]) => key)
    .filter((key) => !canDelegatePagePermission(caller.permissions, key));
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ success: false, error: 'Método não permitido.' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ success: false, error: 'Serviço administrativo indisponível.' }, 503);
  }

  try {
    const authorization = request.headers.get('Authorization') || '';
    const token = authorization.replace(/^Bearer\s+/i, '');
    if (!token) return json({ success: false, error: 'Autenticação necessária.' }, 401);

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userResult, error: userError } = await admin.auth.getUser(token);
    if (userError || !userResult.user) {
      return json({ success: false, error: 'Sessão inválida ou expirada.' }, 401);
    }

    const { data: caller } = await admin
      .from('profiles')
      .select('id, role, active, permissions, managed_cells, cell')
      .eq('id', userResult.user.id)
      .maybeSingle() as { data: CallerProfile | null };

    const callerRole = normalizeRole(caller?.role);
    const profilePageDenied = ['view_users', 'manage_users'].some(key =>
      Object.prototype.hasOwnProperty.call(caller?.permissions || {}, key) && caller?.permissions?.[key] !== true);
    const isAuthorized = Boolean(
      caller
      && caller.active !== false
      && (
        callerRole === 'admin'
        || (!profilePageDenied && (
          ['manager', 'supervisor'].includes(callerRole)
          || caller.permissions?.manage_users === true
          || caller.permissions?.manage_operators === true
        ))
      )
    );

    if (!caller || !isAuthorized) {
      return json({ success: false, error: 'Permissão insuficiente para alterar senhas ou gerenciar colaboradores.' }, 403);
    }

    const body = await request.json();

    if (body?.action === 'update_profile') {
      if (callerRole !== 'admin') return json({ success: false, error: 'Somente administradores podem editar o cadastro do colaborador.' }, 403);
      const sector = requestSectorId(request);
      if (!sector) return json({ success: false, error: 'Selecione o setor para editar o colaborador.' }, 422);
      const userId = String(body.userId || '').trim();
      if (!/^[0-9a-f-]{36}$/i.test(userId) || !body.payload || Array.isArray(body.payload) || typeof body.payload !== 'object') return json({ success: false, error: 'Cadastro inválido.' }, 422);
      const payload = { ...body.payload };
      if (!Object.prototype.hasOwnProperty.call(payload, 'report_phone')) return json({ success: false, error: 'Informe o celular ou deixe o campo vazio para removê-lo.' }, 422);
      try { payload.report_phone = normalizeReportPhone(payload.report_phone) || null; }
      catch { return json({ success: false, error: 'Informe um celular válido com DDD.' }, 422); }
      if (payload.access_scope && Object.hasOwn(payload.access_scope, 'default_page') && payload.role && payload.permissions) {
        payload.access_scope.default_page = normalizeDefaultLandingPage(
          payload.access_scope.default_page, normalizeRole(payload.role), payload.permissions,
        );
      }
      // postgrest-js prefixes global x-client-info. The shared transport writes
      // the canonical marker after SDK processing and validates the caller's sector.
      const scopedAdmin = createWorkspaceClient(request, supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data: profile, error: editError } = await scopedAdmin.rpc('admin_edit_profile_contact_v1', { p_actor: caller.id, p_sector: sector, p_target: userId, p_payload: payload });
      if (editError) {
        const duplicate = editError.code === '23505' || editError.message?.includes('REPORT_PHONE_ALREADY_REGISTERED');
        return json({ success: false, error: duplicate ? 'Este celular já está cadastrado como contato de relatórios (Relatórios → Destinatários). Exclua aquele contato ou informe outro número para este usuário.' : 'Não foi possível salvar o cadastro. Confira o setor e os dados informados.' }, duplicate ? 409 : 422);
      }
      return json({ success: true, user: profile });
    }

    if (body?.action === 'reset_password' || body?.action === 'update_password') {
      const userId = String(body.userId || body.id || '').trim();
      const newPassword = String(body.password || body.newPassword || '');
      if (!userId) return json({ success: false, error: 'ID do usuário não fornecido.' }, 422);
      if (newPassword.length < 8) return json({ success: false, error: 'A senha deve ter pelo menos 8 caracteres.' }, 422);

      if (!/^[0-9a-f-]{36}$/i.test(userId)) return json({ success: false, error: 'ID do usuário inválido.' }, 422);

      const { data: targetProfile, error: targetError } = await admin
        .from('profiles')
        .select('id, email, name, role, permissions, managed_cells, cell, active')
        .eq('id', userId)
        .maybeSingle();
      if (targetError) throw targetError;

      if (callerRole !== 'admin') {
        // Escopo decidido só no servidor: setor (sector_profiles), células e
        // autoridade efetiva do alvo (papel + permissões delegadas).
        let requestedSector: string | null = null;
        try { requestedSector = requestSectorId(request); }
        catch { return json({ success: false, error: 'Setor inválido.' }, 422); }
        const { data: memberships, error: membershipError } = targetProfile
          ? await admin.from('sector_profiles').select('sector_id, profile_id').in('profile_id', [caller.id, userId])
          : { data: [], error: null };
        if (membershipError) throw membershipError;
        const sectorsOf = (profileId: string) => (memberships || [])
          .filter((row) => row.profile_id === profileId)
          .map((row) => String(row.sector_id).toLowerCase());
        const decision = canResetPassword({
          caller,
          target: targetProfile,
          callerSectors: sectorsOf(caller.id),
          targetSectors: sectorsOf(userId),
          requestedSector,
        });
        if (!decision.allowed) {
          const message = decision.reason === 'TARGET_WITHOUT_PROFILE'
            ? 'Somente administradores podem alterar contas sem perfil válido.'
            : decision.reason === 'OUTSIDE_SECTOR' || decision.reason === 'OUTSIDE_CELL_SCOPE'
              ? 'Esta conta está fora do seu setor ou das suas células.'
              : 'Você não pode redefinir a senha de uma conta com nível igual ou superior ao seu.';
          return json({ success: false, error: message, code: decision.reason }, 403);
        }
      }

      const { data: updated, error: updateError } = await admin.auth.admin.updateUserById(userId, {
        password: newPassword,
      });
      if (updateError) throw updateError;

      await admin.from('system_audit_logs').insert({
        user_id: caller.id,
        user_role: caller.role,
        action: 'reset_password',
        entity: 'profile',
        entity_id: userId,
        entity_label: targetProfile?.email || userId,
        page: 'Usuários',
        route: '/usuarios',
        method: 'EDGE_FUNCTION',
        new_value: { password_reset: true },
        success: true,
      });

      return json({ success: true, user: updated.user }, 200);
    }

    if (body?.action !== 'create') {
      return json({ success: false, error: 'Ação administrativa inválida.' }, 422);
    }

    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const name = String(body.name || '').trim();
    const requestedRole = String(body.role || 'operator').trim().toLowerCase();
    const role = normalizeRole(requestedRole);
    const cell = String(body.cell || '').trim();
    const managedCells = Array.from(new Set(
      (Array.isArray(body.managed_cells) ? body.managed_cells : [])
        .map((value: unknown) => String(value || '').trim())
        .filter(Boolean),
    ));
    const accessScope = body.access_scope && typeof body.access_scope === 'object' && !Array.isArray(body.access_scope)
      ? body.access_scope
      : {};
    const permissions = body.permissions && typeof body.permissions === 'object' && !Array.isArray(body.permissions)
      ? body.permissions
      : {};

    if (!EMAIL_PATTERN.test(email)) return json({ success: false, error: 'Informe um e-mail válido.' }, 422);
    if (password.length < 8) return json({ success: false, error: 'A senha deve ter pelo menos 8 caracteres.' }, 422);
    if (!name) return json({ success: false, error: 'Informe o nome do colaborador.' }, 422);
    if (!ALLOWED_ROLES.has(requestedRole) && !ALLOWED_ROLES.has(role)) {
      return json({ success: false, error: 'Papel de acesso inválido.' }, 422);
    }
    if (!canManageTarget(caller, role)) {
      return json({ success: false, error: 'Você não pode criar uma conta com nível igual ou superior ao seu.' }, 403);
    }
    if (role === 'operator' && managedCells.length === 0) {
      return json({ success: false, error: 'Selecione pelo menos uma célula autorizada para o operador.' }, 422);
    }

    const permissionEscalations = requestedPermissionEscalations(caller, permissions);
    if (permissionEscalations.length > 0) {
      return json({
        success: false,
        error: 'Não é permitido conceder permissões que o próprio responsável não possui.',
        invalid_permissions: permissionEscalations,
      }, 403);
    }

    let canonicalManagedCells: string[] = [];
    if (managedCells.length > 0) {
      const { data: allCells, error: cellsError } = await admin
        .from('cells')
        .select('id, name, active');
      if (cellsError) throw cellsError;

      const activeCells = (allCells || []).filter((candidate) => candidate.active !== false);
      const activeCellLookup = new Map<string, string>();
      for (const candidate of activeCells) {
        if (candidate.id) activeCellLookup.set(String(candidate.id).toLowerCase().trim(), String(candidate.name || '').trim());
        if (candidate.name) {
          const rawName = String(candidate.name).trim();
          activeCellLookup.set(rawName.toLowerCase(), rawName);
          activeCellLookup.set(rawName.toLowerCase().replace(/\s+/g, ' '), rawName);
        }
      }

      const invalidCells: string[] = [];
      const resolvedCells: string[] = [];
      for (const rawCell of managedCells) {
        const normalizedKey = String(rawCell || '').toLowerCase().trim().replace(/\s+/g, ' ');
        if (activeCellLookup.has(normalizedKey)) {
          resolvedCells.push(activeCellLookup.get(normalizedKey)!);
        } else {
          invalidCells.push(String(rawCell));
        }
      }

      if (invalidCells.length > 0) {
        return json({
          success: false,
          error: `Uma ou mais células selecionadas (${invalidCells.join(', ')}) não existem ou estão inativas.`,
        }, 422);
      }

      canonicalManagedCells = Array.from(new Set(resolvedCells));
    }

    const callerCells = Array.from(new Set(
      (Array.isArray(caller.managed_cells) && caller.managed_cells.length > 0
        ? caller.managed_cells
        : caller.cell ? [caller.cell] : [])
        .map((value) => String(value || '').toLowerCase().trim().replace(/\s+/g, ' '))
        .filter(Boolean),
    ));
    if (callerRole !== 'admin' && callerCells.length > 0) {
      const outsideCallerScope = canonicalManagedCells.filter((cellName) => {
        const normalizedCell = String(cellName).toLowerCase().trim().replace(/\s+/g, ' ');
        return !callerCells.includes(normalizedCell);
      });
      if (outsideCallerScope.length > 0) {
        return json({ success: false, error: 'Uma ou mais células estão fora do seu escopo de gestão.' }, 403);
      }
    }

    const { data: existingProfile, error: existingProfileError } = await admin
      .from('profiles')
      .select('id')
      .ilike('email', email.replace(/[\\%_]/g, '\\$&'))
      .maybeSingle();
    if (existingProfileError) throw existingProfileError;
    if (existingProfile) {
      return json({ success: false, error: 'Este e-mail já está cadastrado no sistema.' }, 409);
    }

    let reportPhone: string | null;
    try { reportPhone=normalizeReportPhone(body.report_phone ?? body.report_settings?.report_phone) || null; }
    catch { return json({success:false,error:'Informe um celular válido com DDD.'},422); }
    if (reportPhone) {
      const {data:existingPhone,error:phoneLookupError}=await admin.from('profiles').select('id').eq('report_phone',reportPhone).maybeSingle();
      if (phoneLookupError) throw phoneLookupError;
      if (existingPhone) return json({success:false,error:'Este celular já pertence a outro usuário. Confira o cadastro existente.'},409);
    }
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { name },
    });

    let authUser = created?.user || null;
    if (createError) {
      const failure = classifyAdminAuthError(createError);
      if (!failure.duplicate) return json({ success: false, error: failure.message, code: failure.code }, failure.status);
      if (callerRole !== 'admin') return json({ success: false, error: 'A conta de autenticação já existe. Um administrador deve conferir e concluir o cadastro.' }, 409);

      let existingAuth;
      try { existingAuth = await findAuthUserByEmail(admin.auth.admin, email); }
      catch {
        return json({ success: false, error: 'Não foi possível consultar a autenticação para concluir o cadastro. Tente novamente em instantes.' }, 503);
      }

      if (!existingAuth) {
        return json({
          success: false,
          error: 'Não foi possível confirmar a conta de autenticação. Tente cadastrar novamente em instantes.',
        }, 503);
      }

      const { data: linkedProfile, error: linkedError } = await admin.from('profiles').select('id').eq('id', existingAuth.id).maybeSingle();
      if (linkedError) throw linkedError;
      if (linkedProfile) return json({ success: false, error: 'Este e-mail já está cadastrado no sistema. Atualize a lista de usuários.' }, 409);
      if (existingAuth.banned_until === 'infinity' || (existingAuth.banned_until && new Date(existingAuth.banned_until).getTime() > Date.now())) return json({ success: false, error: 'Esta conta está bloqueada. Revise o cadastro existente antes de criar outro.' }, 409);

      const { data: updated, error: updateError } = await admin.auth.admin.updateUserById(existingAuth.id, {
        password,
        email_confirm: true,
        user_metadata: { name },
      });
      if (updateError) {
        const failure = classifyAdminAuthError(updateError);
        return json({ success: false, error: failure.message, code: failure.code }, failure.status);
      }
      authUser = updated.user;
    }

    if (!authUser?.id) throw new Error('A conta de autenticação não foi criada.');

    const reportDeliveryEnabled = Boolean(body.report_delivery_enabled ?? body.report_settings?.report_delivery_enabled);
    const receivesDailyReport = Boolean(body.receives_daily_report ?? body.report_settings?.receives_daily_report);
    const defaultPage = normalizeDefaultLandingPage(accessScope.default_page, role, permissions);

    const { data: profile, error: profileError } = await admin
      .from('profiles')
      .upsert({
        id: authUser.id,
        email,
        name,
        role,
        cell: canonicalManagedCells[0] || cell,
        managed_cells: canonicalManagedCells,
        access_scope: callerRole === 'admin'
          ? { ...accessScope, cells: canonicalManagedCells, default_page: defaultPage }
          : { cells: canonicalManagedCells, machines: [], default_page: defaultPage },
        permissions,
        active: true,
        report_delivery_enabled: reportDeliveryEnabled,
        report_phone: reportPhone,
        receives_daily_report: receivesDailyReport,
      }, { onConflict: 'id' })
      .select('id, email, name, role, cell, managed_cells, access_scope, permissions, active, report_phone, report_delivery_enabled, receives_daily_report')
      .single();
    if (profileError) throw profileError;

    await admin.from('system_audit_logs').insert({
      user_id: caller.id,
      user_role: caller.role,
      action: 'create',
      entity: 'profile',
      entity_id: profile.id,
      entity_label: profile.email,
      page: 'Usuários',
      route: '/usuarios',
      method: 'EDGE_FUNCTION',
      new_value: {
        email: profile.email,
        name: profile.name,
        role: profile.role,
        cell: profile.cell,
        managed_cells: profile.managed_cells,
      },
      success: true,
    });

    return json({ success: true, user: profile }, 201);
  } catch (error) {
    console.error('[admin-users] Falha administrativa:', error instanceof Error ? error.message : error);
    return json({
      success: false,
      error: error instanceof Error ? error.message : 'Falha ao cadastrar usuário.',
    }, 500);
  }
});
