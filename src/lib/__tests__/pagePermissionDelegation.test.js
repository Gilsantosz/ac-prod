import { describe, expect, it } from 'vitest';
import { canDelegatePagePermission } from '../../../supabase/functions/_shared/pagePermissionDelegation.mjs';

describe('delegação da permissão de consulta', () => {
  it.each([
    [{ view_traceability: true }, true],
    [{ view_traceability: false }, false],
    [{ view_order_consultation: false, view_traceability: true }, false],
    [{ view_order_consultation: true, view_traceability: false }, true],
    [{ view_order_consultation: 'true', view_traceability: true }, false],
    [{}, false],
    [null, false],
  ])('respeita a autorização explícita e a compatibilidade de %j', (permissions, expected) => {
    expect(canDelegatePagePermission(permissions, 'view_order_consultation')).toBe(expected);
  });

  it('não permite usar a compatibilidade para conceder outras autorizações', () => {
    expect(canDelegatePagePermission({ view_traceability: true }, 'manage_users')).toBe(false);
    expect(canDelegatePagePermission({ view_order_consultation: true }, 'view_traceability')).toBe(false);
  });
});
