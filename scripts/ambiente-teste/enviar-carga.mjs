// Envia a carga em partes ao banco de TESTE (receber-carga.sql) e imprime o sha256 para conferência.
// Uso: CARGA_CODIGO_ARQUIVO=<arquivo com o código> TESTE_CHAVE_PUBLICA=<sb_publishable_...> node scripts/ambiente-teste/enviar-carga.mjs <carga.sql>
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const url = 'https://smnsihksrhzbkhcbdjfu.supabase.co/rest/v1/rpc/carga_teste_receber';
const sql = await readFile(process.argv[2], 'utf8');
const code = (await readFile(process.env.CARGA_CODIGO_ARQUIVO, 'utf8')).trim();
const key = process.env.TESTE_CHAVE_PUBLICA;
const size = 400_000, parts = [];
for (let at = 0; at < sql.length;) {
  let end = Math.min(sql.length, at + size);
  if (end < sql.length && /[\uD800-\uDBFF]/.test(sql[end - 1])) end -= 1;
  parts.push(sql.slice(at, end)); at = end;
}
for (const [seq, part] of parts.entries()) {
  const response = await fetch(url, { method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_codigo: code, p_seq: seq, p_parte: part }), signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`Parte ${seq}: HTTP ${response.status} ${(await response.text()).slice(0, 200)}`);
}
console.log(JSON.stringify({ partes: parts.length, sha256: createHash('sha256').update(sql).digest('hex') }));
