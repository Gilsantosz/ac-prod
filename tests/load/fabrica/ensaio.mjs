// Ensaio: 17 postos em navegadores reais coletando + 40 usuários consultando, com mural ao vivo em http://127.0.0.1:4190
// node ensaio.mjs --minutos 15 --ciclo 8 --consultas 40
// --janelas abre cada posto numa janela real do sistema; --gradual começa com um e acrescenta outro só enquanto o banco responde bem.
// --pausa 40: segundos que cada usuário de consulta fica em cada página (padrão 10, uso bem mais intenso que o real).
// --so-consultas --porta 4191 soma os usuários de consulta a um ensaio de postos que já está rodando.
import { createServer } from 'node:http';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { chromium } from 'playwright';
import { API, KEY, POSTOS, CONSULTAS, acessos, alvo, entrar } from './config.mjs';
import { abrirJanela, abrirPosto, ler } from './posto.mjs';

const arg = (n, p) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? p : Number(process.argv[i + 1]); };
const MINUTOS = arg('minutos', 15), CICLO = arg('ciclo', 8) * 1000, QTD = arg('consultas', 40), PORTA = arg('porta', 4190), PAUSA = arg('pausa', 10) * 1000, JANELAS = process.argv.includes('--janelas'), GRADUAL = process.argv.includes('--gradual'), SO_CONSULTAS = process.argv.includes('--so-consultas'), BASE = `${homedir()}/.leoflow`;
const dormir = ms => new Promise(ok => setTimeout(ok, ms)), sorteio = (a, b) => a + Math.random() * (b - a), pct = (v, p) => v.length ? [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * p))] : 0;
const PASSO = { CORTAR: 'cut', BORDEAR: 'edge', FURAR: 'drill', USINAGEM: 'cnc', CANAL: 'canal', MARANELLO: 'maranello', 'USI ESPECIAL': 'usi_especial', MARCENARIA: 'joinery' }, ORDEM = ['cut', 'edge', 'drill', 'cnc', 'canal', 'maranello', 'usi_especial', 'joinery'];

// Progresso entre ensaios: peça já lida numa etapa não volta para a fila.
const arquivoFeitas = `${BASE}/fabrica-feitas-${alvo}.json`, feitas = existsSync(arquivoFeitas) ? JSON.parse(readFileSync(arquivoFeitas)) : {};
const iLotes = process.argv.indexOf('--lotes'), LOTES = iLotes < 0 ? null : process.argv[iLotes + 1].split(',');
const pecas = JSON.parse(readFileSync(`${BASE}/lotes-completos/plano.json`)).filter(p => !LOTES || LOTES.includes(p.lote)).map(p => ({ ...p, passos: ORDEM.filter(o => p.rota.split('-').some(r => PASSO[r] === o)) }));
const filas = Object.fromEntries(['cut', 'edge', 'drill', 'usi_especial', 'joinery'].map(e => [e, []]));
const enfileirar = p => { const proximo = p.passos[feitas[p.codigo] || 0]; if (filas[proximo]) filas[proximo].push(p); }; // etapa sem posto neste ensaio: a peça espera lá
const grupos = [pecas.filter(p => p.passos.includes('usi_especial')), pecas.filter(p => p.passos.includes('joinery')), pecas.filter(p => !p.passos.includes('usi_especial') && !p.passos.includes('joinery'))];
for (let i = 0; grupos.some(g => g.length); i += 1) { const m = i % 15, g = grupos[m % 4 === 1 ? 0 : m === 2 || m === 10 ? 1 : 2], p = (g.length ? g : grupos.find(x => x.length)).shift(); enfileirar(p); }

const inicio = Date.now(), fim = () => inicioCarga && Date.now() > inicioCarga + MINUTOS * 60_000; let inicioCarga = 0, parar = false;
const leituras = [], anomalias = [], consultas = { ok: 0, falhas: new Map(), ms: [], porRota: new Map() };
const postos = (SO_CONSULTAS ? [] : POSTOS).map(p => ({ ...p, equipe: `${p.id}.a + ${p.id}.b`, lidas: 0, ultima: 'Abrindo o posto…', estado: 'espera', quadro: 0, tela: null, falhas: new Map() }));
const anotar = (p, f) => p.falhas.set(f, (p.falhas.get(f) || 0) + 1);

createServer((req, res) => {
  if (req.url === '/') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(readFileSync(new URL('./mural.html', import.meta.url))); }
  if (req.url.startsWith('/tela/')) { const p = postos.find(x => x.id === req.url.slice(6).split('?')[0]); if (!p?.tela) { res.statusCode = 404; return res.end(); } res.setHeader('content-type', 'image/jpeg'); return res.end(p.tela); }
  if (req.url !== '/estado') { res.statusCode = 404; return res.end(); }
  const ultimas = leituras.filter(l => l.t > Date.now() - 60_000), seg = inicioCarga ? Math.max(0, Math.round((inicioCarga + MINUTOS * 60_000 - Date.now()) / 1000)) : null;
  res.setHeader('content-type', 'application/json');
  return res.end(JSON.stringify({ resumo: [[leituras.length, 'leituras'], [ultimas.length, 'por minuto'], [`${(pct(ultimas.map(l => l.ms), 0.5) / 1000).toFixed(1)} s`, 'tempo típico'], [`${(pct(ultimas.map(l => l.ms), 0.95) / 1000).toFixed(1)} s`, '95% até'], [anomalias.length, 'anomalias'], [consultas.ok, `consultas (${QTD} usuários)`], [seg === null ? 'abrindo' : `${Math.floor(seg / 60)}:${String(seg % 60).padStart(2, '0')}`, 'restante']], postos: postos.map(p => ({ id: p.id, celula: p.celula, maquina: p.maquina, equipe: p.equipe, lidas: p.lidas, ultima: p.ultima, estado: p.estado, quadro: p.quadro, fila: filas[p.etapa].length })) }));
}).listen(PORTA, '127.0.0.1');
console.log(`Mural ao vivo: http://127.0.0.1:${PORTA}`);

async function transmitir(p, aberto) {
  const cdp = await aberto.contexto.newCDPSession(aberto.pagina);
  cdp.on('Page.screencastFrame', f => { p.tela = Buffer.from(f.data, 'base64'); p.quadro += 1; cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 55, maxWidth: 960, maxHeight: 600, everyNthFrame: 3 });
}
async function operar(p, aberto) {
  while (!inicioCarga) await dormir(200);
  await dormir(sorteio(0, CICLO)); let anterior = null, n = 0;
  while (!parar && !fim()) {
    if (aberto.pagina.isClosed()) { p.estado = 'espera'; p.ultima = 'Janela fechada por quem acompanha'; return; }
    const comeco = Date.now(); n += 1;
    // 1 em 40: o operador passa a mesma etiqueta de novo. O sistema precisa avisar e não contar duas vezes.
    const repetir = anterior && n % 40 === 0, peca = repetir ? anterior : filas[p.etapa].shift();
    if (!peca) { p.estado = 'espera'; p.ultima = 'Aguardando peças da etapa anterior'; await dormir(1500); continue; }
    try {
      const r = await ler(aberto, peca.codigo), esperado = repetir ? 'duplicated' : 'approved';
      leituras.push({ t: Date.now(), posto: p.id, etapa: p.etapa, codigo: peca.codigo, ms: r.ms, decisao: r.decisao, repetida: Boolean(repetir) });
      p.lidas += 1; p.estado = r.decisao === esperado ? 'ok' : 'erro'; p.ultima = `${peca.codigo} · ${{ approved: 'aprovada', duplicated: 'já lida (aviso correto)' }[r.decisao] || `${r.decisao} ${r.motivo}`} · ${(r.ms / 1000).toFixed(1)} s`;
      if (r.decisao !== esperado) anomalias.push({ t: new Date().toISOString(), posto: p.id, codigo: peca.codigo, esperado, ...r });
      if (!repetir && r.decisao === 'approved') { feitas[peca.codigo] = peca.passos.indexOf(p.etapa) + 1; enfileirar(peca); anterior = peca; }
    } catch (e) { p.estado = 'erro'; p.ultima = `Sem resposta: ${String(e.message).split('\n')[0].slice(0, 80)}`; anomalias.push({ t: new Date().toISOString(), posto: p.id, codigo: peca.codigo, erro: String(e.message).slice(0, 200) }); }
    await dormir(Math.max(300, CICLO * sorteio(0.7, 1.3) - (Date.now() - comeco)));
  }
}
async function consultar(u, gravacao) {
  let token = (await entrar(acessos().contas[u.id].email, acessos().contas[u.id].senha)).access_token; const paginas = Object.entries(gravacao[u.papel]).filter(([, q]) => q.length);
  const entrou = Date.now(); while (!inicioCarga) await dormir(500); await dormir(sorteio(0, 10_000));
  while (!parar && !fim()) {
    if (Date.now() - entrou > 50 * 60_000) token = (await entrar(acessos().contas[u.id].email, acessos().contas[u.id].senha)).access_token;
    const [, pedidos] = paginas[Math.floor(Math.random() * paginas.length)], lista = [...pedidos];
    await Promise.all(Array.from({ length: 6 }, async () => { // o navegador abre até 6 pedidos ao mesmo tempo
      for (let q; (q = lista.shift());) {
        const t = performance.now(), rota = q.caminho.split('?')[0].replace('/rest/v1/', '');
        try { const r = await fetch(API + q.caminho, { method: q.metodo, headers: { ...q.extra, apikey: KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: q.corpo, signal: AbortSignal.timeout(60_000) }), texto = await r.text();
          const ms = performance.now() - t; consultas.ms.push(ms); const a = consultas.porRota.get(rota) || []; a.push(ms); consultas.porRota.set(rota, a);
          if (r.ok) consultas.ok += 1; else { const k = `${r.status} ${rota} ${texto.slice(0, 100)}`; consultas.falhas.set(k, (consultas.falhas.get(k) || 0) + 1); }
        } catch (e) { const k = `sem resposta ${rota} ${e.name}`; consultas.falhas.set(k, (consultas.falhas.get(k) || 0) + 1); }
      }
    }));
    await dormir(PAUSA * sorteio(0.5, 1.5)); // lendo a página
  }
}

const navegador = await chromium.launch({ args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] }), abertos = [];
process.on('SIGINT', () => { parar = true; });
const gravacao = QTD ? JSON.parse(readFileSync(`${BASE}/fabrica-consultas-${alvo}.json`)) : null;
const visitantes = CONSULTAS.slice(0, QTD).map((u, i) => dormir(i * 700).then(() => consultar(u, gravacao)).catch(e => { consultas.falhas.set(`${u.id}: ${e.message.slice(0, 120)}`, 1); }));
// Janelas lado a lado; a grade aperta conforme entram postos. Tela em pontos, sem a barra de menus.
const TELA = { largura: arg('tela', 1536), altura: arg('tela-altura', 900), topo: 33 }, janelas = []; let grade = '';
async function arrumar() {
  const [colunas, linhas] = janelas.length <= 6 ? [3, 2] : janelas.length <= 12 ? [4, 3] : [6, 3], nova = `${colunas}x${linhas}`, largura = Math.floor(TELA.largura / colunas), altura = Math.floor(TELA.altura / linhas);
  const quais = nova === grade ? janelas.slice(-1) : janelas; grade = nova;
  for (const j of quais) { const i = janelas.indexOf(j); await j.ajustar({ x: (i % colunas) * largura, y: TELA.topo + Math.floor(i / colunas) * altura, largura, altura }).catch(() => {}); }
}
async function abrir(p) {
  for (let t = 1; t <= 2 && !parar; t += 1) { let janela;
    try {
      if (JANELAS) { janela = await abrirJanela(p); janelas.push(janela); await arrumar(); }
      const a = await abrirPosto(navegador, p, { aoFalhar: f => anotar(p, f), janela }); abertos.push([p, a]); if (!JANELAS) await transmitir(p, a); p.estado = 'ok'; p.ultima = 'Pronto para bipar'; return a;
    } catch (e) { p.estado = 'erro'; p.ultima = `Não abriu: ${String(e.message).split('\n')[0].slice(0, 90)}`; console.log(p.id, 'tentativa', t, p.ultima); if (janela) { janelas.splice(janelas.indexOf(janela), 1); await janela.contexto.close().catch(() => {}); } }
  }
  return null;
}
const operacoes = [];
if (GRADUAL) {
  const vez = p => Number(p.id.match(/\d+$/)[0]), ordem = [...postos].sort((x, y) => vez(x) - vez(y)); // um de cada etapa primeiro
  for (const p of ordem) {
    for (let espera = 0; !parar && !fim(); espera += 1) { // só entra mais um posto se as leituras do último minuto foram rápidas
      const r = leituras.filter(l => l.t > Date.now() - 60_000).map(l => l.ms); if (!abertos.length || (r.length >= Math.min(2, abertos.length) && pct(r, 0.5) < 3000 && espera >= 8)) break;
      await dormir(2000);
    }
    if (parar || fim()) break;
    const a = await abrir(p); if (!a) continue;
    inicioCarga ||= Date.now(); operacoes.push(operar(p, a)); console.log(new Date().toLocaleTimeString('pt-BR'), `${abertos.length} posto(s) coletando; entrou ${p.id}`);
  }
} else {
  for (let i = 0; i < postos.length && !parar; i += 3) await Promise.all(postos.slice(i, i + 3).map(abrir));
  console.log(`${abertos.length} de ${postos.length} postos abertos em ${Math.round((Date.now() - inicio) / 1000)} s`); inicioCarga = Date.now(); operacoes.push(...abertos.map(([p, a]) => operar(p, a)));
}
await Promise.all([...operacoes, ...visitantes]);
for (const [, a] of abertos) { await a.pagina.getByRole('button', { name: /Trocar operador/ }).evaluate(b => b.click(), null, { timeout: 5000 }).catch(() => {}); await a.pagina.getByRole('button', { name: /Adicionar colaborador/i }).waitFor({ timeout: 10_000 }).catch(() => {}); await a.contexto.close().catch(() => {}); } // só fecha depois que a equipe saiu de fato
await navegador.close(); if (!SO_CONSULTAS) writeFileSync(arquivoFeitas, JSON.stringify(feitas));
const ms = leituras.map(l => l.ms), relatorio = { alvo, minutos: MINUTOS, inicio: new Date(inicioCarga).toISOString(), fim: new Date().toISOString(), postos: abertos.length, leituras: leituras.length, aprovadas: leituras.filter(l => l.decisao === 'approved').length, repetidas_avisadas: leituras.filter(l => l.decisao === 'duplicated').length, leitura_ms: { tipico: pct(ms, 0.5), p95: pct(ms, 0.95), p99: pct(ms, 0.99), max: Math.max(0, ...ms) },
  anomalias, falhas_postos: Object.fromEntries(postos.filter(p => p.falhas.size).map(p => [p.id, [...p.falhas]])), consultas: { ok: consultas.ok, falhas: [...consultas.falhas], ms: { tipico: Math.round(pct(consultas.ms, 0.5)), p95: Math.round(pct(consultas.ms, 0.95)), p99: Math.round(pct(consultas.ms, 0.99)) }, mais_lentas: [...consultas.porRota].map(([r, v]) => ({ rota: r, vezes: v.length, tipico: Math.round(pct(v, 0.5)), p95: Math.round(pct(v, 0.95)) })).sort((a, b) => b.p95 - a.p95).slice(0, 15) }, detalhe: leituras };
const saida = `${BASE}/ensaio-${alvo}${SO_CONSULTAS ? '-consultas' : ''}-${new Date().toISOString().slice(0, 16).replace(/\D/g, '')}.json`; writeFileSync(saida, JSON.stringify(relatorio, null, 1));
console.log(JSON.stringify({ ...relatorio, detalhe: undefined, anomalias: anomalias.slice(0, 12) }, null, 1)); console.log('relatório', saida); process.exit(0);
