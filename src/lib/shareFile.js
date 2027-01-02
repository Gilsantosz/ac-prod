/** O aparelho aceita enviar estes arquivos direto para outro aplicativo? Um sim aqui ainda pode virar recusa no envio. */
export const canShareFiles = files => typeof navigator !== 'undefined' && typeof navigator.share === 'function' && Boolean(navigator.canShare?.({ files }));

/** O Samsung Internet recusa PDF com "Permission denied" mesmo com toque válido (visto na versão 31). */
export const isSamsungInternet = () => /SamsungBrowser\//.test(navigator.userAgent || '');
/** Abre esta mesma tela no Chrome do Android, que aceita enviar PDF. */
export const chromeLink = ({ host, pathname, search } = window.location) => `intent://${host}${pathname}${search}#Intent;scheme=https;package=com.android.chrome;end`;

// Desde o Chrome 156, além da página, o próprio Android confere se houve toque, e o aviso do toque vai por outro
// caminho. Esta folga dá tempo de ele chegar antes do envio; o toque vale 5 segundos.
const TAP_SETTLE_MS = 150;
const isAndroid = () => /Android/i.test(navigator.userAgent || '');
const browserName = () => {
  const [, name, version] = /(SamsungBrowser|EdgA|OPR|Firefox|Chrome|Version)\/(\d+)/.exec((navigator.userAgent || '').replace(/Chrome\/\d+(?=.*(?:SamsungBrowser|EdgA|OPR))/, '')) || [];
  return name ? `${{ SamsungBrowser: 'Samsung Internet', EdgA: 'Edge', OPR: 'Opera', Version: 'Safari' }[name] || name} ${version}` : '';
};

/**
 * Abre a lista de aplicativos do aparelho com os arquivos, sem baixar. `outcome`:
 * `shared`; `cancelled`, a pessoa fechou a lista; `expired`, o arquivo demorou e o navegador exige um novo toque;
 * `refused`, havia toque e mesmo assim o aparelho recusou (`detail` traz o motivo que ele deu); `unsupported`, não envia arquivos.
 * Só os arquivos e o título vão no envio: com texto junto, alguns aplicativos ignoram o arquivo. Use `text` apenas com
 * imagem, que o WhatsApp recebe como legenda.
 */
export async function shareFiles(files, title, text = '') {
  if (!canShareFiles(files)) return { outcome: 'unsupported' };
  if (isAndroid()) await new Promise(resolve => setTimeout(resolve, TAP_SETTLE_MS));
  if (navigator.userActivation?.isActive === false) return { outcome: 'expired' };
  try { await navigator.share({ files, title, ...(text && { text }) }); return { outcome: 'shared' }; }
  catch (error) {
    // O Chrome também usa AbortError quando o Android falha; só a desistência da pessoa fecha em silêncio.
    if (error?.name === 'AbortError' && !/failed|internal/i.test(error.message)) return { outcome: 'cancelled' };
    return { outcome: 'refused', detail: [`${error?.name || 'Erro'}${error?.message ? `: ${error.message}` : ''}`, browserName()].filter(Boolean).join(' · ') };
  }
}
