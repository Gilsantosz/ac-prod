// Serve neste Mac o site apontado para a cópia da Hostinger (alvo "copia") ou para o Supabase local (FABRICA_ALVO=local: porta 18100, pasta site-local). Só o ensaio usa.
// VITE_SUPABASE_URL=http://127.0.0.1:18000 VITE_SUPABASE_ANON_KEY=<chave pública> npx vite build --outDir ~/.leoflow/site-copia --emptyOutDir
// node servir-copia.mjs
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { extname, join, normalize } from 'node:path';

const local = process.env.FABRICA_ALVO === 'local', raiz = `${homedir()}/.leoflow/site-${local ? 'local' : 'copia'}`, api = `127.0.0.1:${local ? 18100 : 18000}`, porta = local ? 4181 : 4180;
const tipos = { '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' };
// A política da página só conhece os bancos oficiais: libera o endereço da cópia nesta entrega local.
const pagina = readFileSync(join(raiz, 'index.html'), 'utf8').replace("connect-src 'self'", `connect-src 'self' http://${api} ws://${api}`).replace("img-src 'self'", `img-src 'self' http://${api}`);
createServer((req, res) => {
  const caminho = join(raiz, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname))), arquivo = caminho.startsWith(raiz) && existsSync(caminho) && statSync(caminho).isFile() && !caminho.endsWith('index.html');
  if (!arquivo) { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(pagina); }
  res.setHeader('content-type', tipos[extname(caminho)] || 'application/octet-stream'); return createReadStream(caminho).pipe(res);
}).listen(porta, '127.0.0.1', () => console.log(`Site da cópia: http://127.0.0.1:${porta}`));
