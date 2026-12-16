// Completa os lotes enviados pelo usuário numa CÓPIA: põe usinagem especial e marcenaria em parte das peças
// e cria a planilha de cargas (Pedido, Lote, Carga). Os arquivos originais não são alterados.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import XLSX from 'xlsx';

const origem = `${homedir()}/.leoflow/lotes-usuario`, destino = `${homedir()}/.leoflow/lotes-completos`;
const ESPECIAL = 100, MARCENARIA = 50, PECAS_POR_CARGA = 500; // por lote
mkdirSync(destino, { recursive: true, mode: 0o700 });
const cargas = [['Pedido', 'Lote', 'Carga']], plano = [];
for (const lote of ['90001', '90002', '90003']) {
  const nome = readdirSync(`${origem}/${lote}`).find(x => x.endsWith('.csv')), texto = readFileSync(`${origem}/${lote}/${nome}`, 'utf8');
  if (texto.includes('"')) throw new Error(`${nome}: há aspas; a troca simples de coluna não é segura.`);
  const fim = texto.includes('\r\n') ? '\r\n' : '\n', linhas = texto.split(fim).map(l => l.split(';'));
  // Escolha espalhada pelo lote (não só no começo), sempre em peça com etiqueta e sem CANAL.
  const trocar = (rota, quantidade, sufixo) => {
    const alvos = linhas.filter(c => c.length === 33 && c[0].replace('﻿', '') === 'PCP' && c[26] === rota), passo = alvos.length / quantidade;
    if (passo < 1) throw new Error(`${lote}: só há ${alvos.length} peças ${rota}`);
    for (let i = 0; i < quantidade; i += 1) alvos[Math.floor(i * passo)][26] = `${rota}-${sufixo}`;
  };
  trocar('CORTAR-BORDEAR', ESPECIAL, 'USI ESPECIAL'); trocar('CORTAR-BORDEAR-FURAR', MARCENARIA, 'MARCENARIA');
  writeFileSync(`${destino}/${nome}`, linhas.map(c => c.join(';')).join(fim));
  // Uma carga junta clientes inteiros: pedidos do mesmo cliente nunca se separam.
  const clientes = new Map();
  for (const c of linhas) if (c.length === 33) { const k = clientes.get(c[2]) || { pedidos: new Set(), pecas: 0 }; k.pedidos.add(c[28]); k.pecas += 1; clientes.set(c[2], k); plano.push({ codigo: c[14], lote, rota: c[26] }); }
  let numero = 1, pecas = 0;
  for (const k of clientes.values()) {
    if (pecas && pecas + k.pecas > PECAS_POR_CARGA) { numero += 1; pecas = 0; }
    for (const p of k.pedidos) cargas.push([p, lote, `${lote}${String(numero).padStart(2, '0')}`]);
    pecas += k.pecas;
  }
  console.log(lote, 'peças', linhas.filter(c => c.length === 33).length, 'clientes', clientes.size, 'cargas', numero);
}
const livro = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(livro, XLSX.utils.aoa_to_sheet(cargas), 'Cargas');
writeFileSync(`${destino}/CARGAS_90001_90002_90003.xlsx`, XLSX.write(livro, { type: 'buffer', bookType: 'xlsx' })); writeFileSync(`${destino}/plano.json`, JSON.stringify(plano));
console.log('pedidos com carga', cargas.length - 1);
