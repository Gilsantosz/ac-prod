export const SELF_TEST_TEXT = 'Teste do LeoFlow: conexão própria com o WhatsApp funcionando. Esta mensagem foi enviada sem rodapé de terceiros.';
export const RECONNECT_TEST_TEXT = 'Teste do LeoFlow: a conexão foi recuperada após reiniciar o serviço na nuvem. Envio sem rodapé de terceiros.';

export const validRequestId = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
export const phoneFromJid = (jid: string) => /^([0-9]+)(?::\d+)?@s\.whatsapp\.net$/.exec(jid)?.[1] ?? '';
export function samePhone(actual: string, expected: string): boolean {
  if (!/^\d{10,15}$/.test(expected) || !actual) return false;
  // WhatsApp may retain an old Brazilian mobile JID without the ninth digit.
  const canonical = (phone: string) => /^55\d{2}9\d{8}$/.test(phone) ? phone.slice(0, 4) + phone.slice(5) : phone;
  return canonical(actual) === canonical(expected);
}
export function retryPolicy(code: number | undefined, failures: number, expire?: number) {
  if (code === 401) return { state: 'logged_out', retryMs: null } as const;
  if (code === 405) return { state: 'update_required', retryMs: null } as const;
  if (code === 500) return { state: 'setup_error', retryMs: null } as const;
  if (code === 403) return { state: 'restricted', retryMs: expire && expire * 1000 > Date.now() ? expire * 1000 - Date.now() + 60_000 : null } as const;
  return { state: 'closed', retryMs: Math.min(900_000, 30_000 * 2 ** Math.min(failures, 5)) } as const;
}

export async function authorized(request: Request, token: string | undefined): Promise<boolean> {
  if (!token || token.length < 32) return false;
  const header = request.headers.get('authorization') ?? '';
  if (header.length > 512) return false;
  const encode = new TextEncoder();
  const [actual, expected] = await Promise.all([
    crypto.subtle.digest('SHA-256', encode.encode(header)),
    crypto.subtle.digest('SHA-256', encode.encode(`Bearer ${token}`)),
  ]);
  return crypto.subtle.timingSafeEqual(actual, expected);
}
