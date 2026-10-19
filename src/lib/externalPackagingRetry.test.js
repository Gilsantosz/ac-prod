import { describe, expect, it } from 'vitest';
import { isExternalPackagingTransientFailure } from './externalPackagingRetry.mjs';

describe('retomada de conciliação', () => {
  it('reconhece somente falhas temporárias de conexão ou tempo excedido', () => {
    expect(isExternalPackagingTransientFailure({ code: '57014' })).toBe(true);
    expect(isExternalPackagingTransientFailure({ code: '55P03' })).toBe(true);
    expect(isExternalPackagingTransientFailure(new Error('Failed to fetch'))).toBe(true);
    expect(isExternalPackagingTransientFailure({ code: '42501', message: 'Acesso negado' })).toBe(false);
    expect(isExternalPackagingTransientFailure({ code: '40001', message: 'A peça mudou após a prévia' })).toBe(false);
  });
});
