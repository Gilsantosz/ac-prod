import { describe, expect, it } from 'vitest';
import { externalPackagingRetryDelay, isExternalPackagingTransientFailure } from './externalPackagingRetry.mjs';

describe('retomada de conciliação', () => {
  it('reconhece somente falhas temporárias de conexão ou tempo excedido', () => {
    expect(isExternalPackagingTransientFailure({ code: '57014' })).toBe(true);
    expect(isExternalPackagingTransientFailure({ code: '55P03' })).toBe(true);
    expect(isExternalPackagingTransientFailure(new Error('Failed to fetch'))).toBe(true);
    expect(isExternalPackagingTransientFailure({ code: '42501', message: 'Acesso negado' })).toBe(false);
    expect(isExternalPackagingTransientFailure({ code: '40001', message: 'A peça mudou após a prévia' })).toBe(false);
    expect(isExternalPackagingTransientFailure({ code: '42501', message: 'statement timeout' })).toBe(false);
    expect(isExternalPackagingTransientFailure({ code: '57014', message: 'canceling statement due to user request' })).toBe(false);
    expect(isExternalPackagingTransientFailure({ status: 429 })).toBe(true);
    expect(isExternalPackagingTransientFailure({ status: 503 })).toBe(true);
    expect(isExternalPackagingTransientFailure({ status: 400 })).toBe(false);
  });

  it('uses exponential jitter and preserves server Retry-After in seconds or HTTP date', () => {
    expect(externalPackagingRetryDelay(1, null, { random: () => 0 })).toBe(250);
    expect(externalPackagingRetryDelay(2, null, { random: () => 1 })).toBe(1500);
    expect(externalPackagingRetryDelay(20, null, { random: () => 0.5 })).toBe(8000);
    expect(externalPackagingRetryDelay(1, { retryAfter: '3' }, { random: () => 0.5 })).toBe(3000);
    expect(externalPackagingRetryDelay(1, { headers: new Headers({ 'Retry-After': 'Thu, 29 Oct 2026 12:00:05 GMT' }) },
      { random: () => 0.5, now: () => Date.parse('2026-10-29T12:00:00Z') })).toBe(5000);
    expect(externalPackagingRetryDelay(1, { retryAfter: 'invalid' }, { random: () => 0.5 })).toBe(500);
  });
});
