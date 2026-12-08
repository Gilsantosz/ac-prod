import { PIECE_LABEL_FORMAT, pieceLabelPageFormat } from '../pieceLabelFormat.mjs';
import { stationPrinterLabel } from './stationPrinter.js';

/**
 * 2ª opção de impressão direta, sem instalar programa: o Chrome do posto é aberto
 * por um atalho com --kiosk-printing e imprime sem diálogo na impressora padrão
 * do Windows (driver ZDesigner já instalado). A etiqueta é a mesma da prévia, em
 * SVG vetorial, numa página do tamanho exato do rolo.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
export const CHROME_PRINT_FRAME_ATTRIBUTE = 'data-leoflow-label-print';
export const CHROME_EXE = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
// Perfil próprio do Chrome: o modo automático vale só para o LeoFlow do posto, e
// abre mesmo com o Chrome comum já aberto (um --user-data-dir é outro processo).
// Fica na pasta privada da conta do Windows (o atalho expande %LOCALAPPDATA% ao
// abrir): a sessão do LeoFlow salva nesse perfil não pode ser lida por outra conta
// do mesmo computador, como aconteceria em C:\Users\Public.
export const CHROME_PROFILE_DIR = '%LOCALAPPDATA%\\LeoFlowPosto';
export const CHROME_SHORTCUT_NAME = 'LeoFlow Posto';

const BLANK_PAGE = '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Etiquetas LeoFlow</title></head><body></body></html>';

/** Endereço do Posto de Reposição neste site (leoflow.net ou outro ambiente). */
export function stationPageUrl(location = globalThis.location, base = import.meta.env.BASE_URL || '/') {
  return `${location.origin}${base.endsWith('/') ? base : `${base}/`}reposicao/posto`;
}

/** Texto do atalho do Windows ("Novo → Atalho"). */
export function chromeShortcutTarget(url) {
  return `"${CHROME_EXE}" --kiosk-printing --user-data-dir="${CHROME_PROFILE_DIR}" --no-first-run --no-default-browser-check "${url}"`;
}

/**
 * Coloca a arte 105 × 90 no papel do rolo: girada 90° no sentido horário para o
 * rolo em pé (o mesmo giro do PDF e da ZPL) e deslocada pelo ajuste fino.
 */
export function placeLabelOnPaper(doc, art, { feedOrientation = 'wide', offsetXmm = 0, offsetYmm = 0 } = {}) {
  const { width, height } = PIECE_LABEL_FORMAT;
  const paper = pieceLabelPageFormat(feedOrientation);
  const outer = doc.createElementNS(SVG_NS, 'svg');
  outer.setAttribute('viewBox', `0 0 ${paper.width} ${paper.height}`);
  outer.setAttribute('width', `${paper.width}mm`);
  outer.setAttribute('height', `${paper.height}mm`);
  const group = doc.createElementNS(SVG_NS, 'g');
  const moves = [`translate(${Number(offsetXmm) || 0} ${Number(offsetYmm) || 0})`];
  if (feedOrientation === 'tall') moves.push(`translate(${height} 0) rotate(90)`);
  group.setAttribute('transform', moves.join(' '));
  // Dentro do papel, 1 unidade = 1 mm: a arte ocupa exatamente 105 × 90.
  for (const [key, value] of Object.entries({ x: 0, y: 0, width, height })) art.setAttribute(key, String(value));
  group.appendChild(art);
  outer.appendChild(group);
  return outer;
}

/**
 * Monta o documento que vai para a impressora: uma página física por etiqueta,
 * sem margem. A fonte embutida em cada etiqueta vai uma vez só para o cabeçalho.
 */
export function fillLabelPrintDocument(doc, pages, choice = {}) {
  const feedOrientation = choice.feedOrientation === 'tall' ? 'tall' : 'wide';
  const paper = pieceLabelPageFormat(feedOrientation);
  const fonts = new Set();
  const sections = pages.map(page => {
    const art = doc.importNode(page, true);
    for (const style of art.querySelectorAll('style')) { fonts.add(style.textContent); style.remove(); }
    const section = doc.createElement('section');
    section.className = 'label-page';
    section.appendChild(placeLabelOnPaper(doc, art, { ...choice, feedOrientation }));
    return section;
  });
  const title = doc.createElement('title');
  title.textContent = `Etiquetas ${paper.label}`;
  const style = doc.createElement('style');
  style.textContent = [
    ...fonts,
    `@page{size:${paper.width}mm ${paper.height}mm;margin:0}`,
    'html,body{margin:0;padding:0;background:#fff}',
    `.label-page{width:${paper.width}mm;height:${paper.height}mm;overflow:hidden;break-inside:avoid;break-after:page}`,
    '.label-page:last-child{break-after:auto}',
    `.label-page>svg{display:block;width:${paper.width}mm;height:${paper.height}mm}`,
  ].join('\n');
  doc.head.replaceChildren(title, style);
  doc.body.replaceChildren(...sections);
  return { paper, pages: sections.length };
}

function openPrintFrame(documentRef, paper) {
  return new Promise((resolve, reject) => {
    const frame = documentRef.createElement('iframe');
    frame.setAttribute(CHROME_PRINT_FRAME_ATTRIBUTE, '');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.title = 'Etiqueta para a impressora';
    frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${paper.width}mm;height:${paper.height}mm;border:0`;
    const timer = setTimeout(() => {
      frame.remove();
      reject(new Error('O Chrome não preparou a etiqueta para imprimir. Recarregue a página e tente de novo.'));
    }, 10_000);
    frame.addEventListener('load', () => {
      clearTimeout(timer);
      resolve({ win: frame.contentWindow, doc: frame.contentDocument, remove: () => frame.remove() });
    }, { once: true });
    frame.srcdoc = BLANK_PAGE;
    documentRef.body.appendChild(frame);
  });
}

/**
 * Imprime as etiquetas numa moldura escondida. No Chrome aberto pelo atalho do
 * posto, sai direto na impressora padrão do Windows; num Chrome comum, abre a
 * janela de impressão (nada é perdido, mas não é automático).
 */
export async function printLabelsSilently(pages, choice = {}, {
  documentRef = globalThis.document, openFrame = openPrintFrame, print = win => win.print(), keepMs = 60_000,
} = {}) {
  if (!pages?.length) throw new Error('Nenhuma etiqueta para imprimir.');
  for (const old of documentRef.querySelectorAll?.(`iframe[${CHROME_PRINT_FRAME_ATTRIBUTE}]`) || []) old.remove();
  const paper = pieceLabelPageFormat(choice.feedOrientation === 'tall' ? 'tall' : 'wide');
  const frame = await openFrame(documentRef, paper);
  try {
    if (!frame.win || !frame.doc) throw new Error('O Chrome não preparou a etiqueta para imprimir.');
    fillLabelPrintDocument(frame.doc, pages, choice);
    // A fonte precisa estar carregada antes de imprimir, senão o texto sai em outra letra.
    await frame.doc.fonts?.load?.('900 12px "LeoFlow Arial Black"')?.catch?.(() => {});
    await frame.doc.fonts?.ready;
    frame.win.focus?.();
    print(frame.win);
  } catch (error) {
    frame.remove();
    throw error;
  }
  // O Chrome já gerou as páginas; a moldura fica um pouco antes de sair da tela.
  const timer = setTimeout(frame.remove, keepMs);
  timer?.unref?.();
  return { pages: pages.length, paper };
}

/**
 * Ordem da impressão automática do Chrome: registrar (autoriza e grava o
 * histórico) e então imprimir. O navegador não consegue consultar o papel nem a
 * tampa da Zebra; uma falha depois do registro orienta a reimpressão com motivo.
 */
export async function printWithChrome({ choice, pages, register, print = printLabelsSilently, onStep = () => {} }) {
  onStep('register');
  const registered = await register(stationPrinterLabel(choice));
  onStep('send');
  try {
    await print(pages, choice);
  } catch (error) {
    const failure = error instanceof Error ? error : new Error(String(error));
    failure.registeredBeforeFailure = true;
    throw failure;
  }
  onStep('done');
  return { registered, pages: pages.length };
}
