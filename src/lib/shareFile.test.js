import { afterEach, describe, expect, it, vi } from 'vitest';
import { canShareFile, shareFile } from './shareFile';

const file = new File(['x'], 'relatorio.pdf', { type: 'application/pdf' });
const device = (share, accepts = true) => Object.assign(navigator, { share, canShare: () => accepts });
const refuse = name => vi.fn().mockRejectedValue(Object.assign(new Error('falha técnica'), { name }));
afterEach(() => { delete navigator.share; delete navigator.canShare; });

describe('Envio de arquivo para outro aplicativo', () => {
  it('manda só o arquivo e o título', async () => {
    const share = vi.fn().mockResolvedValue(undefined); device(share);
    expect(await shareFile(file, 'Relatório')).toBe('shared');
    expect(share).toHaveBeenCalledExactlyOnceWith({ files: [file], title: 'Relatório' });
  });
  it('separa desistência, bloqueio, falta de suporte e falha', async () => {
    expect(canShareFile(file)).toBe(false); expect(await shareFile(file, '')).toBe('unsupported');
    device(vi.fn(), false); expect(await shareFile(file, '')).toBe('unsupported'); expect(navigator.share).not.toHaveBeenCalled();
    device(refuse('AbortError')); expect(await shareFile(file, '')).toBe('cancelled');
    for (const name of ['NotAllowedError', 'InvalidStateError']) { device(refuse(name)); expect(await shareFile(file, '')).toBe('blocked'); }
    device(refuse('DataError')); await expect(shareFile(file, '')).rejects.toThrow('Baixe o PDF e anexe');
  });
});
