import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CHROME_PRINT_FRAME_ATTRIBUTE, chromeShortcutTarget, fillLabelPrintDocument, printLabelsSilently, printWithChrome, stationPageUrl,
} from './chromePrint.js';
import { directPrintErrorMessage } from './directPrint.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const FONT = '@font-face{font-family:"LeoFlow Arial Black";src:url("data:font/ttf;base64,AAAA")}';
/** Etiqueta fictícia no mesmo formato de createVectorLabelPage: 105 × 90 com a fonte embutida. */
function labelPage(text) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 105 90'); svg.setAttribute('width', '105mm'); svg.setAttribute('height', '90mm');
  const style = document.createElementNS(SVG_NS, 'style'); style.textContent = FONT;
  const label = document.createElementNS(SVG_NS, 'text'); label.textContent = text;
  svg.append(style, label);
  return svg;
}
const chrome = { method: 'chrome', name: 'Zebra padrão do Windows', feedOrientation: 'wide', offsetXmm: 0, offsetYmm: 0 };
const fakeFrame = () => {
  const doc = document.implementation.createHTMLDocument('');
  return { doc, win: { print: vi.fn(), focus: vi.fn() }, remove: vi.fn() };
};

afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

describe('atalho do Chrome do posto', () => {
  it('abre o Posto de Reposição deste site num perfil próprio, com impressão automática', () => {
    const target = chromeShortcutTarget(stationPageUrl({ origin: 'https://leoflow.net' }, '/'));
    expect(target).toBe('"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --kiosk-printing --user-data-dir="C:\\Users\\Public\\LeoFlowPosto" --no-first-run --no-default-browser-check "https://leoflow.net/reposicao/posto"');
    // O campo "Destino" do atalho do Windows aceita até 259 caracteres.
    expect(target.length).toBeLessThan(260);
    expect(stationPageUrl({ origin: 'https://gilsantosz.github.io' }, '/ac-prod/')).toBe('https://gilsantosz.github.io/ac-prod/reposicao/posto');
  });
});

describe('página que vai para a impressora', () => {
  it('uma página física 105 × 90 por etiqueta, sem margem, com a fonte uma vez só', () => {
    const doc = document.implementation.createHTMLDocument('');
    const pages = [labelPage('A'), labelPage('B')];
    expect(fillLabelPrintDocument(doc, pages, chrome)).toMatchObject({ pages: 2, paper: { width: 105, height: 90 } });
    const css = doc.head.querySelector('style').textContent;
    expect(css).toContain('@page{size:105mm 90mm;margin:0}');
    expect(css.match(/@font-face/g)).toHaveLength(1);
    const sections = doc.querySelectorAll('section.label-page');
    expect(sections).toHaveLength(2);
    expect(doc.querySelectorAll('section style')).toHaveLength(0);
    const outer = sections[0].firstElementChild;
    expect([outer.getAttribute('viewBox'), outer.getAttribute('width'), outer.getAttribute('height')]).toEqual(['0 0 105 90', '105mm', '90mm']);
    const art = outer.querySelector('g > svg');
    expect([art.getAttribute('width'), art.getAttribute('height'), art.getAttribute('viewBox')]).toEqual(['105', '90', '0 0 105 90']);
    expect(outer.querySelector('g').getAttribute('transform')).toBe('translate(0 0)');
    expect(sections[1].textContent).toBe('B');
    // As etiquetas da prévia não são alteradas (a página usa cópias).
    expect(pages[0].querySelector('style')).not.toBeNull();
  });

  it('rolo em pé: papel 90 × 105 e a arte girada como no PDF e na ZPL, com o ajuste fino', () => {
    const doc = document.implementation.createHTMLDocument('');
    fillLabelPrintDocument(doc, [labelPage('A')], { ...chrome, feedOrientation: 'tall', offsetXmm: 1.5, offsetYmm: 2 });
    expect(doc.head.querySelector('style').textContent).toContain('@page{size:90mm 105mm;margin:0}');
    const outer = doc.querySelector('section > svg');
    expect(outer.getAttribute('viewBox')).toBe('0 0 90 105');
    // (x, y) da arte → (90 − y, x) no papel, depois o ajuste fino.
    expect(outer.querySelector('g').getAttribute('transform')).toBe('translate(1.5 2) translate(90 0) rotate(90)');
  });
});

describe('impressão sem diálogo', () => {
  it('monta a página numa moldura, imprime uma vez e tira a moldura depois', async () => {
    vi.useFakeTimers();
    const frame = fakeFrame();
    const openFrame = vi.fn(async () => frame);
    const print = vi.fn(win => {
      expect(frame.doc.querySelectorAll('.label-page')).toHaveLength(2);
      win.print();
    });
    await expect(printLabelsSilently([labelPage('A'), labelPage('B')], chrome, { openFrame, print, keepMs: 1000 })).resolves.toMatchObject({ pages: 2 });
    expect(openFrame).toHaveBeenCalledWith(document, expect.objectContaining({ width: 105, height: 90 }));
    expect(frame.win.print).toHaveBeenCalledTimes(1);
    expect(frame.remove).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(frame.remove).toHaveBeenCalledTimes(1);
  });

  it('tira a moldura de uma impressão anterior antes de começar outra', async () => {
    const old = document.createElement('iframe');
    old.setAttribute(CHROME_PRINT_FRAME_ATTRIBUTE, '');
    document.body.appendChild(old);
    await printLabelsSilently([labelPage('A')], chrome, { openFrame: async () => fakeFrame(), print: () => {} });
    expect(old.isConnected).toBe(false);
  });

  it('se o Chrome recusar a impressão, tira a moldura e devolve o erro', async () => {
    const frame = fakeFrame();
    const failure = new Error('O Chrome bloqueou a impressão.');
    await expect(printLabelsSilently([labelPage('A')], chrome, { openFrame: async () => frame, print: () => { throw failure; } })).rejects.toBe(failure);
    expect(frame.remove).toHaveBeenCalledTimes(1);
  });

  it('sem etiqueta não abre nada', async () => {
    const openFrame = vi.fn();
    await expect(printLabelsSilently([], chrome, { openFrame })).rejects.toThrow('Nenhuma etiqueta para imprimir.');
    expect(openFrame).not.toHaveBeenCalled();
  });
});

describe('ordem da impressão automática do Chrome', () => {
  it('registra com o nome da estação e só então imprime', async () => {
    const steps = [];
    const register = vi.fn(async name => { steps.push(`register:${name}`); return 'ok'; });
    const print = vi.fn(async (pages, choice) => { steps.push(`print:${pages.length}:${choice.name}`); });
    await expect(printWithChrome({ choice: chrome, pages: ['svg'], register, print })).resolves.toEqual({ registered: 'ok', pages: 1 });
    expect(steps).toEqual(['register:Zebra padrão do Windows · impressão automática do Chrome', 'print:1:Zebra padrão do Windows']);
  });

  it('recusa do servidor (motivo da 2ª via): nada é impresso', async () => {
    const print = vi.fn();
    await expect(printWithChrome({ choice: chrome, pages: ['svg'], register: async () => { throw new Error('exige motivo'); }, print })).rejects.toThrow('exige motivo');
    expect(print).not.toHaveBeenCalled();
  });

  it('falha ao imprimir depois do registro orienta a reimpressão com o motivo certo', async () => {
    const error = await printWithChrome({ choice: chrome, pages: ['svg'], register: async () => null, print: async () => { throw new Error('O Chrome não preparou a etiqueta para imprimir.'); } }).catch(e => e);
    expect(error.registeredBeforeFailure).toBe(true);
    expect(directPrintErrorMessage(error)).toMatch(/já foi registrada.*“Falha no envio à impressora”/);
  });
});
