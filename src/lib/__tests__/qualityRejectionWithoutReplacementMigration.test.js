import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const repoFile = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');
const NAME = '20261221100000_quality_rejection_without_replacement_v1.sql';
const BROKEN = "replacement_status = CASE WHEN v_requires_replacement THEN ''requested'' ELSE NULL END";
const FIXED = "replacement_status = CASE WHEN v_requires_replacement THEN ''requested'' ELSE replacement_status END";

describe('reprovação sem pedido de reposição (migração 20261221100000)', () => {
  const migration = repoFile(`supabase/migrations/${NAME}`);
  const rollback = repoFile(`supabase/rollbacks/${NAME}`);

  it('troca só o trecho esperado da função que está no banco e para se ela for diferente', () => {
    expect(migration).toContain("pg_get_functiondef('public.register_quality_rejection_impl(jsonb)'::regprocedure)");
    expect(migration).toContain(`v_old CONSTANT text := '${BROKEN}'`);
    expect(migration).toContain(`v_new CONSTANT text := '${FIXED}'`);
    expect(migration).toContain('QUALITY_REJECTION_IMPL_DRIFT');
    expect(migration).toContain('EXECUTE replace(v_def, v_old, v_new);');
    expect(migration).not.toMatch(/\b(GRANT|REVOKE|ALTER|DROP)\b/);
  });

  it('pode ser aplicada duas vezes e o rollback devolve o trecho anterior', () => {
    expect(migration).toContain('IF position(v_new IN v_def) > 0 AND position(v_old IN v_def) = 0 THEN');
    expect(rollback).toContain(`v_new CONSTANT text := '${FIXED}'`);
    expect(rollback).toContain(`v_old CONSTANT text := '${BROKEN}'`);
    expect(rollback).toContain('EXECUTE replace(v_def, v_new, v_old);');
  });

  it('a tela de Coleta continua pedindo reposição por padrão', () => {
    const service = repoFile('src/lib/collectionService.js');
    expect(service).toContain('requiresReplacement = true,');
    expect(service).toContain('requires_replacement: requiresReplacement,');
  });
});
