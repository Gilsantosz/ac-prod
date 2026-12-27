import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import QRCode from 'qrcode';

const gateway = new URL(process.env.LEOFLOW_WHATSAPP_URL);
if (gateway.protocol !== 'https:') throw new Error('HTTPS gateway required');
const credentials = JSON.parse(process.env.LEOFLOW_WHATSAPP_SECRET_FILE
  ? await readFile(process.env.LEOFLOW_WHATSAPP_SECRET_FILE, 'utf8')
  : execFileSync('/usr/bin/security', ['find-generic-password', '-w', '-s', 'LeoFlow/WhatsAppCloudflare/2026-11-16', '-a', 'WhatsApp-final-5386'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
const port = 11886;
const origin = `http://127.0.0.1:${port}`;
const nonce = randomBytes(24).toString('base64');
const page = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>LeoFlow · Conectar WhatsApp</title>
<style nonce="${nonce}">*{box-sizing:border-box}[hidden]{display:none!important}body{margin:0;background:#f3f6f4;color:#17291e;font:16px system-ui,sans-serif}main{max-width:680px;margin:40px auto;padding:30px;background:white;border:1px solid #d9e4dc;border-radius:20px}small{color:#42644d}h1{font-size:28px;margin:8px 0 18px}.status{padding:14px 16px;border-radius:12px;background:#edf7ef;font-weight:650}#qr{display:block;width:320px;max-width:100%;margin:18px auto}ol{line-height:1.8;padding-left:24px}button{padding:12px 16px;border-radius:10px;border:1px solid #b9d2bf;background:#e8f4eb;color:#12391e;font:inherit;cursor:pointer;margin:4px}button:disabled{opacity:.5;cursor:default}.secondary{background:#fff}#notice{line-height:1.6;font-size:14px}#deliveries{font-size:14px;line-height:1.7}footer{margin-top:22px;font-size:13px;color:#526659}@media(max-width:700px){main{margin:12px;padding:22px}}</style>
<main><small>LEOFLOW · WHATSAPP PRÓPRIO</small><h1>Conectar o número de teste</h1><p id="status" class="status">Consultando conexão…</p><img id="qr" alt="QR Code para conectar o WhatsApp ao LeoFlow" hidden><div id="steps"><ol><li>Abra o WhatsApp do número final <strong>5386</strong>.</li><li>Entre em <strong>Aparelhos conectados</strong> e toque em <strong>Conectar um aparelho</strong>.</li><li>Escaneie o QR Code desta tela.</li></ol></div><p id="notice">O serviço funciona na sua Cloudflare. Este painel serve apenas para conectar e conferir o teste.</p><div><button id="connect">Gerar QR Code</button><button id="test" disabled>Enviar teste para mim</button><button id="pause" class="secondary">Pausar conexão</button></div><p id="error" role="alert"></p><div id="deliveries"></div><footer>Sem rodapé de terceiros. Nesta etapa, os envios ficam restritos ao próprio número conectado.</footer></main>
<script nonce="${nonce}">
const labels={stopped:'Conexão pausada',recovering:'Recuperando a conexão salva…',connecting:'Conectando ao WhatsApp…',waiting_for_qr:'Escaneie o QR Code abaixo',connected:'WhatsApp conectado · final 5386',logged_out:'WhatsApp desconectado. Gere um novo QR Code.',closed:'Reconectando em instantes…',setup_error:'A conexão precisa de um ajuste técnico.',wrong_number:'Foi conectado outro número. Use o número final 5386.',update_required:'A biblioteca de conexão precisa ser atualizada.',restricted:'O WhatsApp restringiu temporariamente esta conexão.'};
let busy=false;let sent=false;
async function refresh(){try{const r=await fetch('/api/status',{cache:'no-store'});const s=await r.json();if(!r.ok)throw Error('Não foi possível consultar a conexão.');document.querySelector('#status').textContent=labels[s.state]||'Preparando conexão…';const qr=document.querySelector('#qr');qr.hidden=!s.qrImage;if(s.qrImage)qr.src=s.qrImage;else qr.removeAttribute('src');document.querySelector('#steps').hidden=s.state==='connected';document.querySelector('#test').disabled=busy||s.state!=='connected'||sent;document.querySelector('#connect').disabled=busy||['connecting','connected','waiting_for_qr'].includes(s.state);document.querySelector('#deliveries').textContent=(s.deliveries||[]).map(d=>({sending:'Enviando mensagem de teste…',sent:'Teste enviado pelo serviço. Confira o recebimento no celular.',unknown:'O resultado do envio está incerto. O sistema não repetirá esta mensagem automaticamente.'}[d.state]||d.state)).join(' ');}catch(e){document.querySelector('#error').textContent=e.message;}finally{setTimeout(refresh,3000);}}
async function action(path){busy=true;document.querySelector('#error').textContent='';try{const r=await fetch('/api/'+path,{method:'POST',headers:{'X-Leoflow-Panel':'1','Idempotency-Key':crypto.randomUUID()}});const s=await r.json();if(!r.ok)throw Error(s.error==='WHATSAPP_NOT_CONNECTED'?'Aguarde a conexão antes de enviar.':'Não foi possível concluir a ação. Código: '+(s.error||r.status));if(path==='test-self')sent=true;}catch(e){document.querySelector('#error').textContent=e.message;}finally{busy=false;}}
document.querySelector('#connect').onclick=()=>action('connect');document.querySelector('#test').onclick=()=>action('test-self');document.querySelector('#pause').onclick=()=>action('pause');refresh();
</script></html>`;

createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'`);
  if (request.headers.host !== `127.0.0.1:${port}` || request.headers.origin && request.headers.origin !== origin) { response.writeHead(403).end(); return; }
  if (request.method === 'GET' && request.url === '/') { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(page); return; }
  const action = request.url?.slice(5);
  const get = request.method === 'GET' && action === 'status';
  const post = request.method === 'POST' && ['connect', 'pause', 'test-self', 'test-reconnect'].includes(action) && request.headers.origin === origin && request.headers['x-leoflow-panel'] === '1';
  if (!request.url?.startsWith('/api/') || (!get && !post)) { response.writeHead(403).end(); return; }
  try {
    const upstream = await fetch(new URL('/'+action, gateway), { method: request.method, cache: 'no-store', headers: { 'Cache-Control': 'no-cache, no-store', Pragma: 'no-cache', Authorization: 'Bearer '+credentials.ADMIN_TOKEN, 'Idempotency-Key': String(request.headers['idempotency-key']||'') }, signal: AbortSignal.timeout(25_000) });
    const body = await upstream.json();
    if (body.qr) { body.qrImage = await QRCode.toDataURL(body.qr, { width: 340, margin: 3, errorCorrectionLevel: 'M' }); delete body.qr; }
    response.writeHead(upstream.status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(body));
  } catch { response.writeHead(503, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ error: 'GATEWAY_UNAVAILABLE' })); }
}).listen(port, '127.0.0.1', () => console.log('Painel local pronto: '+origin));
