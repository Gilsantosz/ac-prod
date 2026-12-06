// Validates the Promob API address before the decrypted Vault token is sent to it.
// The address is stored in promob_integrations (writable by managers), so the
// server must refuse anything that is not a public HTTPS host.

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home', '.corp', '.intranet'];

const isIpLiteral = (host) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':') || /^\d+$/.test(host) || /^0x/i.test(host);

/**
 * @param {string} raw stored api_url
 * @param {string} allowedHostsEnv required comma-separated allow-list (PROMOB_API_ALLOWED_HOSTS)
 * @returns {URL}
 */
export function validatePromobApiUrl(raw, allowedHostsEnv = '') {
  let url;
  try { url = new URL(String(raw || '').trim()); }
  catch { throw new Error('PROMOB_URL_INVALID'); }
  if (url.protocol !== 'https:') throw new Error('PROMOB_URL_HTTPS_REQUIRED');
  if (url.username || url.password) throw new Error('PROMOB_URL_INVALID');
  if (url.port && url.port !== '443') throw new Error('PROMOB_URL_PORT_NOT_ALLOWED');
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host || !host.includes('.') || isIpLiteral(host)) throw new Error('PROMOB_URL_HOST_NOT_ALLOWED');
  if (host === 'localhost' || BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw new Error('PROMOB_URL_HOST_NOT_ALLOWED');
  }
  // Sem lista configurada no servidor, nenhum host recebe o token (fecha por padrão).
  const allowed = String(allowedHostsEnv || '').split(',').map((value) => value.trim().toLowerCase()).filter(Boolean);
  if (allowed.length === 0) throw new Error('PROMOB_ALLOWED_HOSTS_NOT_CONFIGURED');
  if (!allowed.some((entry) => host === entry || host.endsWith(`.${entry}`))) {
    throw new Error('PROMOB_URL_HOST_NOT_ALLOWED');
  }
  return url;
}

/** True for loopback, private, link-local, CGNAT, multicast and reserved addresses. */
export function isPrivateAddress(address) {
  const value = String(address || '').toLowerCase().replace(/^\[|\]$/g, '');
  const v4 = value.startsWith('::ffff:') ? value.slice(7) : value;
  const parts = v4.split('.').map(Number);
  if (parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)) {
    const [a, b] = parts;
    return a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 192 && b === 0)
      || (a === 198 && (b === 18 || b === 19));
  }
  return value === '::' || value === '::1' || /^f[cd]/.test(value) || /^fe[89ab]/.test(value) || /^ff/.test(value);
}
