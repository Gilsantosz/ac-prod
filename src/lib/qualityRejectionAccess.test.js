import { describe, expect, it } from 'vitest';
import { canRejectPieces, rejectionErrorMessage, REJECTION_BLOCKED_HINT } from './qualityRejectionAccess';

describe('quem reprova peça na coleta', () => {
  it('segue a regra do banco: liderança e Qualidade reprovam, o operador não', () => {
    expect(canRejectPieces({ role: 'admin' })).toBe(true);
    expect(canRejectPieces({ role: 'supervisor' })).toBe(true);
    expect(canRejectPieces({ role: 'manager' })).toBe(true);
    expect(canRejectPieces({ role: 'operator' })).toBe(false);
    expect(canRejectPieces({ role: 'viewer' })).toBe(false);
    expect(canRejectPieces(null)).toBe(false);
  });

  it('aceita a permissão concedida ao operador', () => {
    expect(canRejectPieces({ role: 'operator', permissions: { manage_quality: true } })).toBe(true);
    expect(canRejectPieces({ role: 'operator', permissions: { approve_replacements: true } })).toBe(true);
    expect(canRejectPieces({ role: 'operator', permissions: { manage_replacements: true } })).toBe(true);
  });

  it('respeita a negação gravada no perfil, mesmo para a liderança', () => {
    expect(canRejectPieces({ role: 'supervisor', permissions: { manage_quality: false } })).toBe(false);
    expect(canRejectPieces({ role: 'supervisor', permissions: { view_quality: false, approve_replacements: true } })).toBe(false);
    expect(canRejectPieces({ role: 'operator', permissions: { manage_quality: false, manage_replacements: true } })).toBe(false);
    expect(canRejectPieces({ role: 'supervisor', active: false })).toBe(false);
  });

  it('traduz os códigos do banco', () => {
    expect(rejectionErrorMessage({ message: 'QUALITY_PERMISSION_REQUIRED' })).toBe(REJECTION_BLOCKED_HINT);
    expect(rejectionErrorMessage(new Error('QUALITY_CELL_MISMATCH'))).toMatch(/outra célula/);
    expect(rejectionErrorMessage({ message: 'tempo esgotado' })).toBe('Falha ao registrar reprovação: tempo esgotado');
  });
});
