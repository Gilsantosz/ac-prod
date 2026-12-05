import { describe, expect, it } from 'vitest';
import {
  getProductionScanCodeError,
  isGeneratedScanCode,
  normalizeProductionScanCode,
  parseProductionScanCode,
  PRODUCTION_SCAN_LENGTH,
} from '@/lib/productionScanCode';

describe('productionScanCode', () => {
  it('preserva zero à esquerda e aceita exatamente 8 dígitos', () => {
    const parsed = parseProductionScanCode('09906655');

    expect(PRODUCTION_SCAN_LENGTH).toBe(8);
    expect(parsed.valid).toBe(true);
    expect(parsed.value).toBe('09906655');
    expect(normalizeProductionScanCode('09906655')).toBe('09906655');
  });

  it.each(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'])(
    'aceita qualquer numeração iniciada por %s quando contém 8 dígitos',
    (firstDigit) => {
      const code = `${firstDigit}1234567`;
      expect(normalizeProductionScanCode(code)).toBe(code);
    },
  );

  it('ignora prefixos, sufixos e caracteres de controle enviados pelo coletor', () => {
    const parsed = parseProductionScanCode('\u0002ABC-09906655\u001d\u0003');

    expect(parsed.valid).toBe(true);
    expect(parsed.value).toBe('09906655');
    expect(parsed.hasUnsupportedCharacters).toBe(true);
    expect(getProductionScanCodeError('\u0002ABC-09906655\u001d\u0003')).toBeNull();
  });

  it('não aceita leitura incompleta', () => {
    const parsed = parseProductionScanCode('0995000');

    expect(parsed.valid).toBe(false);
    expect(parsed.remaining).toBe(1);
    expect(getProductionScanCodeError('0995000')).toMatch(/1 dígito/);
  });

  it('não trunca silenciosamente numeração maior que 8 dígitos', () => {
    const parsed = parseProductionScanCode('099500011');

    expect(parsed.valid).toBe(false);
    expect(parsed.overflow).toBe(true);
    expect(normalizeProductionScanCode('099500011')).toBe('');
    expect(getProductionScanCodeError('099500011')).toMatch(/excedeu o limite/);
  });

  it('não aceita texto sem oito dígitos', () => {
    const parsed = parseProductionScanCode('ABC');

    expect(parsed.valid).toBe(false);
    expect(getProductionScanCodeError('ABC')).toMatch(/exatamente 8 dígitos/);
  });

  describe('código gerado pelo PCP para peça sem etiqueta física', () => {
    const joinery = 'MARCENARIA-16033-147418-TAMP18-00002704';

    it('aceita o código MARCENARIA- inteiro, sem cortar em 8 dígitos', () => {
      const parsed = parseProductionScanCode(joinery);

      expect(parsed.kind).toBe('generated');
      expect(parsed.valid).toBe(true);
      expect(parsed.overflow).toBe(false);
      expect(normalizeProductionScanCode(joinery)).toBe(joinery);
      expect(getProductionScanCodeError(joinery)).toBeNull();
      expect(isGeneratedScanCode(joinery)).toBe(true);
    });

    it.each([
      'MARCENARIA-15921-146370-GALZ01-00011762',
      'MARCENARIA-14001-780002-830000000001823',
      'MARCENARIA-15937-146539-TRE-00000001611',
      'PCP-SEM-ETIQUETA-15921-146381-REGL-534-1620',
      'PCP-SEM-ETIQUETA-15921-146408-PLEOEDIT-000673-1751',
    ])('aceita %s', (code) => {
      expect(normalizeProductionScanCode(code)).toBe(code);
    });

    it('normaliza minúsculas, Enter e caracteres de controle do leitor', () => {
      expect(normalizeProductionScanCode(`\u0002 ${joinery.toLowerCase()}\r\n`)).toBe(joinery);
    });

    it('mantém a leitura parcial no campo sem registrar', () => {
      for (const partial of ['M', 'MARCEN', 'MARCENARIA-', 'MARCENARIA-16033-147418', 'PCP-SEM']) {
        const parsed = parseProductionScanCode(partial);
        expect(parsed.kind).toBe('generated');
        expect(parsed.valid).toBe(false);
        expect(parsed.overflow).toBe(false);
        expect(parsed.value).toBe(partial);
      }
      expect(getProductionScanCodeError('MARCENARIA-16033-147418')).toMatch(/incompleto/);
    });

    it('recusa caracteres fora do formato e códigos longos demais', () => {
      expect(normalizeProductionScanCode('MARCENARIA-16033-147418-TAMP/18-00002704')).toBe('');
      expect(normalizeProductionScanCode('MARCENARIA--16033-147418-TAMP18')).toBe('');
      const long = `MARCENARIA-16033-147418-${'A'.repeat(60)}`;
      expect(parseProductionScanCode(long).overflow).toBe(true);
      expect(normalizeProductionScanCode(long)).toBe('');
    });

    it('não abre a porta para outros textos: prefixo desconhecido segue a regra de 8 dígitos', () => {
      expect(normalizeProductionScanCode('MOVEL-16033-147418-TAMP18-00002704')).toBe('');
      expect(normalizeProductionScanCode('MX09906655')).toBe('09906655');
      expect(parseProductionScanCode('LOTE-16033').kind).toBe('digits');
    });
  });
});
