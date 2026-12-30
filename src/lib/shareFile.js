/** O aparelho aceita enviar este arquivo direto para outro aplicativo? */
export const canShareFile = file => typeof navigator !== 'undefined' && typeof navigator.share === 'function' && Boolean(navigator.canShare?.({ files: [file] }));

/**
 * Abre a lista de aplicativos do aparelho com o arquivo, sem baixar. Resultado:
 * `shared`; `cancelled`, a pessoa fechou a lista; `blocked`, o navegador exige um novo toque (o arquivo
 * demorou a ficar pronto) ou ainda está com outro envio aberto; `unsupported`, não envia arquivos.
 * Só o arquivo e o título vão no envio: com texto junto, alguns aplicativos ignoram o arquivo.
 */
export async function shareFile(file, title) {
  if (!canShareFile(file)) return 'unsupported';
  try { await navigator.share({ files: [file], title }); return 'shared'; }
  catch (error) {
    if (error?.name === 'AbortError') return 'cancelled';
    if (error?.name === 'NotAllowedError' || error?.name === 'InvalidStateError') return 'blocked';
    throw new Error('O aparelho não conseguiu abrir o envio. Baixe o PDF e anexe na conversa.', { cause: error });
  }
}
