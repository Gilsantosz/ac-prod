import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const repoFile = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');
const NAME = '20261221101000_collection_team_logout_audit_scope_v1.sql';

describe('sair de uma sessão de equipe (migração 20261221101000)', () => {
  const migration = repoFile(`supabase/migrations/${NAME}`);
  const rollback = repoFile(`supabase/rollbacks/${NAME}`);
  const runtime = repoFile('src/lib/sectorWorkspaceRuntime.mjs');

  it('a tela continua mandando a saída da sessão sem o setor selecionado', () => {
    // É por isso que o banco precisa gravar a auditoria do fim da equipe sem depender do setor do pedido.
    expect(runtime).toMatch(/CONTROL_RPCS = new Set\(\[[^\]]*'logout_operator_session'/s);
    expect(repoFile('src/lib/operatorSessionService.js')).toContain("supabase.rpc('logout_operator_session'");
  });

  it('a auditoria do fim da equipe herda o setor da equipe quando o pedido chega sem setor', () => {
    expect(migration).toContain('IF private.ws_requested_sector() IS NULL THEN');
    expect(migration).toContain("o.relation_name='collection_work_teams' AND o.resource_id=v_team.id::text");
    expect(migration).toContain("o.relation_name='operator_sessions' AND o.resource_id=NEW.id::text");
    expect(migration).toContain("VALUES('system_audit_logs',v_audit_id::text,v_sector,'lineage') ON CONFLICT DO NOTHING;");
  });

  it('uma auditoria recusada não desfaz o fim da equipe', () => {
    expect(migration).toContain('EXCEPTION WHEN insufficient_privilege THEN');
    expect(migration).toContain("RAISE LOG 'collection_team_audit_skipped");
    expect(migration).not.toMatch(/WHEN others/i);
  });

  it('só troca a definição conhecida e mantém dono, permissões e gatilho', () => {
    expect(migration).toContain("md5(source) <> '3105346df758e416b5835ee09f55338e'");
    expect(migration).toContain('COLLECTION_TEAM_SYNC_DRIFT');
    expect(migration).toContain("SECURITY DEFINER\nSET search_path TO 'pg_catalog'");
    expect(`${migration}\n${rollback}`).not.toMatch(/\b(GRANT|REVOKE|DROP|CREATE TRIGGER|ALTER)\b/);
    expect(rollback).toContain('FROM sector_workspace.collection_work_teams t WHERE t.operator_session_id=NEW.id;');
    expect(rollback).not.toContain('collection_team_audit_skipped');
  });
});
