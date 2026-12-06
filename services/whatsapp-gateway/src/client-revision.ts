// Revisão do cliente WhatsApp Web anunciada no handshake. O WhatsApp recusa revisões antigas com
// 405 "Client outdated": em 28/11/2026 a revisão fixa 1043857760 deixou de ser aceita e a conexão
// caiu sem gerar QR Code. A revisão vigente vem do sw.js público do WhatsApp Web (o mesmo valor que o
// cliente oficial usa); a revisão fixa abaixo vale só quando essa consulta falha.
// Conferida em 06/12/2026: a 1057611741 gerou QR Code e a 1043857760 recebeu 405.
export const FALLBACK_CLIENT_REVISION = 1057611741;
const SOURCE = 'https://web.whatsapp.com/sw.js';

export function parseClientRevision(source: string): number | null {
  const match = /\\?"client_revision\\?":\s*(\d{9,11})(?!\d)/.exec(source);
  return match ? Number(match[1]) : null;
}

export async function currentClientRevision(fetcher: typeof fetch = fetch): Promise<{ revision: number; source: 'live' | 'fallback' }> {
  try {
    const response = await fetcher(SOURCE, {
      headers: { 'sec-fetch-site': 'none', 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' },
      redirect: 'error', signal: AbortSignal.timeout(5_000),
    });
    const revision = response.ok ? parseClientRevision(await response.text()) : null;
    // Nunca volta a uma revisão anterior à conferida: uma resposta estranha não pode reabrir o 405.
    if (revision !== null && revision >= FALLBACK_CLIENT_REVISION) return { revision, source: 'live' };
  } catch {
    // Rede, tempo esgotado ou redirecionamento: segue com a revisão conferida.
  }
  return { revision: FALLBACK_CLIENT_REVISION, source: 'fallback' };
}
