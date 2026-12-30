/** O aparelho aceita enviar este arquivo direto para outro aplicativo? */
export const canShareFile = file => typeof navigator !== 'undefined' && typeof navigator.share === 'function' && Boolean(navigator.canShare?.({ files: [file] }));

// Desde o Chrome 156, além da página, o próprio Android confere se houve toque, e o aviso do toque vai por outro
// caminho. Esta folga dá tempo de ele chegar antes do envio; o toque vale 5 segundos.
const TAP_SETTLE_MS = 150;
const isAndroid = () => /Android/i.test(navigator.userAgent || '');
const browserName = () => {
  const [, name, version] = /(SamsungBrowser|EdgA|OPR|Firefox|Chrome|Version)\/(\d+)/.exec((navigator.userAgent || '').replace(/Chrome\/\d+(?=.*(?:SamsungBrowser|EdgA|OPR))/, '')) || [];
  return name ? `${{ SamsungBrowser: 'Samsung Internet', EdgA: 'Edge', OPR: 'Opera', Version: 'Safari' }[name] || name} ${version}` : '';
};

/**
 * Abre a lista de aplicativos do aparelho com o arquivo, sem baixar. `outcome`:
 * `shared`; `cancelled`, a pessoa fechou a lista; `expired`, o arquivo demorou e o navegador exige um novo toque;
 * `refused`, havia toque e mesmo assim o aparelho recusou (`detail` traz o motivo que ele deu); `unsupported`, não envia arquivos.
 * Só o arquivo e o título vão no envio: com texto junto, alguns aplicativos ignoram o arquivo.
 */
export async function shareFile(file, title) {
  if (!canShareFile(file)) return { outcome: 'unsupported' };
  if (isAndroid()) await new Promise(resolve => setTimeout(resolve, TAP_SETTLE_MS));
  if (navigator.userActivation?.isActive === false) return { outcome: 'expired' };
  try { await navigator.share({ files: [file], title }); return { outcome: 'shared' }; }
  catch (error) {
    // O Chrome também usa AbortError quando o Android falha; só a desistência da pessoa fecha em silêncio.
    if (error?.name === 'AbortError' && !/failed|internal/i.test(error.message)) return { outcome: 'cancelled' };
    return { outcome: 'refused', detail: [`${error?.name || 'Erro'}${error?.message ? `: ${error.message}` : ''}`, browserName()].filter(Boolean).join(' · ') };
  }
}
