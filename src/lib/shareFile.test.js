import { afterEach, describe, expect, it, vi } from 'vitest';
import { canShareFiles, chromeLink, isSamsungInternet, shareFiles } from './shareFile';

const file = new File(['x'], 'relatorio.pdf', { type: 'application/pdf' });
const device = (share, { accepts = true, active = true } = {}) => { Object.assign(navigator, { share, canShare: () => accepts, userActivation: { isActive: active } }); return share; };
const refuse = (name, message = '') => vi.fn().mockRejectedValue(Object.assign(new Error(message), { name }));
const agent = value => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(value);
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko)';
afterEach(() => { delete navigator.share; delete navigator.canShare; delete navigator.userActivation; vi.restoreAllMocks(); vi.useRealTimers(); });

it('reconhece o Samsung Internet e abre a mesma tela no Chrome', () => {
  expect(isSamsungInternet()).toBe(false);
  agent(`${ANDROID} SamsungBrowser/31.0 Chrome/146.0.0.0 Mobile Safari/537.36`); expect(isSamsungInternet()).toBe(true);
  expect(chromeLink({ host: 'leoflow.net', pathname: '/carregamento', search: '?lote=b1' })).toBe('intent://leoflow.net/carregamento?lote=b1#Intent;scheme=https;package=com.android.chrome;end');
});

describe('Envio de arquivo para outro aplicativo', () => {
  it('manda só o arquivo e o título, sem espera fora do Android', async () => {
    const share = device(vi.fn().mockResolvedValue(undefined)), sending = shareFiles([file], 'Relatório');
    expect(share).toHaveBeenCalledExactlyOnceWith({ files: [file], title: 'Relatório' });
    expect(await sending).toEqual({ outcome: 'shared' });
  });
  it('com imagem, manda a legenda junto', async () => {
    const share = device(vi.fn().mockResolvedValue(undefined)); await shareFiles([file], 'Passagem de turno', 'Legenda');
    expect(share).toHaveBeenCalledExactlyOnceWith({ files: [file], title: 'Passagem de turno', text: 'Legenda' });
  });
  it('no Android dá uma folga para o aparelho registrar o toque', async () => {
    vi.useFakeTimers(); agent(`${ANDROID} Chrome/159.0.0.0 Mobile Safari/537.36`);
    const share = device(vi.fn().mockResolvedValue(undefined)), sending = shareFiles([file], 'Relatório');
    await vi.advanceTimersByTimeAsync(100); expect(share).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100); expect(await sending).toEqual({ outcome: 'shared' });
  });
  it('não gasta a chamada quando o toque já venceu ou o navegador não envia arquivos', async () => {
    expect(canShareFiles([file])).toBe(false); expect(await shareFiles([file], '')).toEqual({ outcome: 'unsupported' });
    expect(await (device(vi.fn(), { accepts: false }), shareFiles([file], ''))).toEqual({ outcome: 'unsupported' });
    const share = device(vi.fn(), { active: false });
    expect(await shareFiles([file], '')).toEqual({ outcome: 'expired' }); expect(share).not.toHaveBeenCalled();
  });
  it('separa a desistência da recusa e guarda o motivo com o navegador', async () => {
    device(refuse('AbortError', 'Share canceled')); expect(await shareFiles([file], '')).toEqual({ outcome: 'cancelled' });
    device(refuse('AbortError', 'Share failed')); expect((await shareFiles([file], '')).outcome).toBe('refused');
    for (const [suffix, name] of [['Chrome/159.0.0.0 Mobile Safari/537.36', 'Chrome 159'], ['SamsungBrowser/30.0 Chrome/147.0.0.0 Mobile Safari/537.36', 'Samsung Internet 30'], ['Chrome/159.0.0.0 Mobile Safari/537.36 EdgA/159.0.0.0', 'Edge 159']]) {
      agent(`${ANDROID} ${suffix}`); device(refuse('NotAllowedError', 'Permission denied'));
      expect(await shareFiles([file], '')).toEqual({ outcome: 'refused', detail: `NotAllowedError: Permission denied · ${name}` });
    }
  });
});
