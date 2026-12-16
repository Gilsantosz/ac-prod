// Ensaio de fábrica: 17 postos coletando + 40 usuários consultando. NUNCA aponta para a produção.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';

const runtime = readFileSync(new URL('../../../src/lib/runtimeEnvironment.js', import.meta.url), 'utf8');
const testKey = () => runtime.match(/TEST_PUBLISHABLE_KEY = \[([\s\S]*?)\]/)[1].match(/'([^']+)'/g).map(x => x.slice(1, -1)).join('_');

const ALVOS = {
  teste: { api: 'https://smnsihksrhzbkhcbdjfu.supabase.co', site: 'https://teste.leoflow.net', key: testKey, turno: '1º Turno' },
  // Supabase local no Docker deste Mac, só com estrutura e cadastros: serve para ver os postos ao vivo de dia.
  local: { api: 'http://127.0.0.1:18100', site: 'http://127.0.0.1:4181', key: () => process.env.FABRICA_CHAVE_PUBLICA, turno: '1º Turno' },
  // Cópia isolada no servidor da Hostinger, acessada só por túnel SSH neste Mac.
  copia: { api: 'http://127.0.0.1:18000', site: 'http://127.0.0.1:4180', key: () => process.env.FABRICA_CHAVE_PUBLICA, turno: '3º Turno', horario: ['22:30', '06:00'] },
};
const PRODUCAO = /srv2241651|uozuzdfvnufsjsonswag|^https?:\/\/(www\.)?leoflow\.net/i;

export const alvo = process.env.FABRICA_ALVO || 'teste';
const escolhido = ALVOS[alvo];
if (!escolhido) throw new Error(`Alvo desconhecido: ${alvo}`);
export const API = escolhido.api, SITE = escolhido.site, KEY = escolhido.key(), TURNO = escolhido.turno;
// Os indicadores do posto só contam leituras dentro do horário do colaborador: o ensaio precisa caber nele.
export const HORARIO = escolhido.horario ? { shift_start_time: escolhido.horario[0], shift_end_time: escolhido.horario[1] } : {};
if (PRODUCAO.test(API) || PRODUCAO.test(SITE)) throw new Error('Este ensaio não roda contra a produção.');
if (!KEY) throw new Error('Chave pública do alvo ausente.');

const pasta = `${homedir()}/.leoflow`;
export const arquivoAcessos = `${pasta}/fabrica-${alvo}.json`; // senhas sintéticas: fora do repositório, 0600
export const acessos = () => existsSync(arquivoAcessos) ? JSON.parse(readFileSync(arquivoAcessos, 'utf8')) : { contas: {}, operadores: {} };
export function salvarAcessos(dados) { mkdirSync(pasta, { recursive: true, mode: 0o700 }); writeFileSync(arquivoAcessos, JSON.stringify(dados, null, 1), { mode: 0o600 }); }
export const novaSenha = () => `Lf-${randomBytes(12).toString('base64url')}`;
export function adminDoAlvo() {
  const texto = readFileSync(process.env.FABRICA_ADMIN || `${pasta}/acesso-ambiente-de-teste.txt`, 'utf8');
  return { email: texto.match(/Login:\s*(\S+)/)[1], senha: texto.match(/Senha:\s*(\S+)/)[1] };
}

const posto = (id, celula, maquina, etapa, criar = false) => ({ id, celula, maquina, etapa, criar });
export const POSTOS = [
  posto('corte1', 'Corte', 'Biesse 1', 'cut'), posto('corte2', 'Corte', 'Biesse 2', 'cut'), posto('corte3', 'Corte', 'Biesse 3', 'cut'),
  posto('corte4', 'Corte', 'Biesse 4 — Leroy', 'cut'), posto('corte5', 'Corte', 'Nanxing', 'cut'), posto('corte6', 'Corte', 'Nesting', 'cut'),
  posto('bordo1', 'Bordo', 'Homag 1', 'edge'), posto('bordo2', 'Bordo', 'Homag 2', 'edge'), posto('bordo3', 'Bordo', 'Nanxing', 'edge'),
  posto('bordo4', 'Bordo', 'SCM', 'edge'), posto('bordo5', 'Bordo', 'Stefani', 'edge'), posto('bordo6', 'Bordo', 'Biesse 5', 'edge'),
  posto('furacao1', 'Furação', 'Nanshing', 'drill'), posto('furacao2', 'Furação', 'Furadeira 2', 'drill', true),
  posto('especial1', 'Usi Especial', 'Usinagem Especial 1', 'usi_especial', true), posto('especial2', 'Usi Especial', 'Usinagem Especial 2', 'usi_especial', true),
  posto('marcenaria1', 'Marcenaria', 'Bancada Marcenaria', 'joinery', true),
];
export const CONSULTAS = Array.from({ length: 40 }, (_, i) => ({ id: `consulta${String(i + 1).padStart(2, '0')}`, papel: i < 8 ? 'manager' : i < 20 ? 'supervisor' : 'operator' }));

const origem = readFileSync(new URL('../../../src/config/appRoutes.js', import.meta.url), 'utf8');
export const permissoesPadrao = new Function(`${origem.slice(origem.indexOf('export const getDefaultPermissions')).replace('export const getDefaultPermissions =', 'return').split(/\n};\n/)[0]}\n}`)();

export async function entrar(email, senha) {
  for (let tentativa = 0; ; tentativa += 1) {
    const r = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: senha }) });
    if (r.status === 429 && tentativa < 12) { await new Promise(ok => setTimeout(ok, 15_000)); continue; }
    const j = await r.json();
    if (!j.access_token) throw new Error(`Login ${email}: ${r.status} ${JSON.stringify(j).slice(0, 160)}`);
    return j;
  }
}
export function cliente(token, setor) {
  const base = { apikey: KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(setor ? { 'x-client-info': `acprod-workspace/1/${setor}` } : {}) };
  const chamar = async (method, caminho, corpo, extra = {}) => {
    const r = await fetch(API + caminho, { method, headers: { ...base, ...extra }, body: corpo === undefined ? undefined : JSON.stringify(corpo), signal: AbortSignal.timeout(60_000) });
    const texto = await r.text(); let dados; try { dados = JSON.parse(texto); } catch { dados = texto; }
    if (!r.ok) throw Object.assign(new Error(`${method} ${caminho.slice(0, 90)} -> ${r.status} ${texto.slice(0, 400)}`), { status: r.status, dados });
    return dados;
  };
  const volta = { Prefer: 'return=representation' };
  return { get: p => chamar('GET', `/rest/v1/${p}`), rpc: (n, a = {}) => chamar('POST', `/rest/v1/rpc/${n}`, a), criar: (p, b) => chamar('POST', `/rest/v1/${p}`, b, volta), gravar: (p, b) => chamar('POST', `/rest/v1/${p}`, b, { Prefer: 'return=minimal' }), fn: (n, b) => chamar('POST', `/functions/v1/${n}`, b) };
}
