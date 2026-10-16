import { describe, it, expect } from 'vitest';
import { encodeCode128, getCode128Modules, generateCode128Svg, generateCode128DataUri, code128PrintGeometry } from '@/lib/barcodeGenerator';

describe('barcodeGenerator — Code 128 (Subset B / Subset C)', () => {
  it('encoda código de barras alfanumérico corretamente com comutação B/C e checksum', () => {
    const text = '09950020-REP-R01';
    const codes = encodeCode128(text);
    
    expect(codes).toBeInstanceOf(Array);
    expect(codes.length).toBeGreaterThan(5);
    expect(codes[0]).toBe(105); // Numeric prefix uses START C
    expect(codes[codes.length - 1]).toBe(106); // STOP
  });

  it('gera módulos binários sem erros para qualquer string', () => {
    const modules = getCode128Modules('26072640');
    expect(typeof modules).toBe('string');
    expect(modules.length).toBeGreaterThan(20);
  });

  it('gera SVG vetorial limpo com dimensões válidas', () => {
    const svg = generateCode128Svg('09950020-REP-R01', {
      height: 40,
      showText: true
    });
    
    expect(svg).toContain('<svg');
    expect(svg).toContain('09950020-REP-R01');
    expect(svg).toContain('fill="#000000"');
    expect(svg).toContain('</svg>');
  });

  it('gera Data URI para uso em imagens ou canvas', () => {
    const dataUri = generateCode128DataUri('940002');
    expect(dataUri).toMatch(/^data:image\/svg\+xml;/);
    expect(dataUri).toContain('940002');
  });

  it('escapa texto e atributos antes de inseri-los no SVG', () => {
    const svg = generateCode128Svg('</text><image onerror="alert(1)">', {
      fontFamily: 'mono" onload="alert(1)',
    });

    expect(svg).not.toContain('</text><image');
    expect(svg).not.toContain('onload="alert(1)');
    expect(svg).toContain('&lt;/text&gt;&lt;image onerror="alert(1)"&gt;');
    expect(svg).toContain('mono&quot; onload=&quot;alert(1)');
  });
});

it('rejeita códigos ausentes ou não representáveis sem inventar etiqueta', () => {
  for (const value of ['', null, 'código', '\u0001ABC']) expect(() => encodeCode128(value)).toThrow();
});
it('usa vetor conhecido com checksum e STOP único para preservar zeros', () => {
  expect(encodeCode128('09907876')).toEqual([105,9,90,78,76,8,106]);
  const geometry=code128PrintGeometry('590821160100');
  expect(geometry.modules.endsWith('2331112')).toBe(true);
  expect(geometry.moduleWidth).toBe(0.254);
  expect(geometry.quietZone).toBeGreaterThanOrEqual(2.54);
});
