#!/usr/bin/env python3
"""Regenerate src/lib/duratexCatalogPalette.mjs from a Duratex digital catalogue PDF.

Usage: python3 scripts/extract-duratex-palette.py CATALOGO.pdf [src/lib/duratexCatalogPalette.mjs]

Requires poppler (pdftotext, pdftoppm). Reads only the PDF; no network access.
Two swatch layouts are read: the 3x3 grid on collection index pages and the large
swatch on each pattern's detail page (title + "LINHA ..." above it). For every
swatch it records the mean colour and the 12th/88th luminance percentiles (grain
tones). Wood is detected from the swatch: strong variation across the grain and
weak variation along it, or a known wood family name. Grain direction is NOT
taken from the catalogue; it comes from each piece's CSV row (column S).
"""
import html, json, os, re, subprocess, sys, tempfile, unicodedata

GRID_X, GRID_Y = [728, 896, 1065], [166, 309, 452]  # cell origins at 50 dpi
PATTERN_NAME = re.compile(r'^[A-ZÀ-Ý][\wÀ-ÿ]*(?: [A-ZÀ-Ý][\wÀ-ÿ]*){0,2}$')
MAX_SWATCH_SPREAD = 60  # luminance; larger means the area is not a uniform swatch
WOOD_NAME = re.compile(r'CARVALHO|NOGUEIRA|NOCE|FREIJO|ITAPUA|CUMARU|JEQUITIBA|PAU FERRO|OASIS|TEKA|TIMBORANA|BETULA|RIVIERA|LARNACA|AMENDOLA|ROVERE|ALAMO')


ALIASES = {'BEGEPAPIRO': 'BEGE PAPIRO'}  # spaced capitals merged by join_spaced


def ident(text):
    key = re.sub(r'\s+', ' ', unicodedata.normalize('NFD', text).encode('ascii', 'ignore').decode().upper()).strip()
    return ALIASES.get(key, key)


def join_spaced(text):
    out, buf = [], ''
    for token in text.split():
        if len(token) <= 2 and token.isalpha() and token.isupper():
            buf += token
        else:
            if buf:
                out.append(buf); buf = ''
            out.append(token)
    if buf:
        out.append(buf)
    return ' '.join(out)


def read_ppm(path):
    data = open(path, 'rb').read()
    header = data.split(b'\n', 3)
    width, height = map(int, header[1].split())
    return width, height, header[3]


def swatch_stats(image, x0, y0, x1, y1):
    width, _, buf = image
    pixels = [tuple(buf[(y * width + x) * 3:(y * width + x) * 3 + 3]) for y in range(int(y0), int(y1)) for x in range(int(x0), int(x1))]
    lum = lambda c: 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
    n, ordered = len(pixels), sorted(pixels, key=lum)
    mean = tuple(round(sum(c[i] for c in pixels) / n) for i in range(3))
    def quantile(f):
        part = ordered[max(0, int(n * f) - n // 20):int(n * f) + n // 20]
        return tuple(round(sum(c[i] for c in part) / len(part)) for i in range(3))
    w, h = int(x1 - x0), int(y1 - y0)
    grid = [[lum(pixels[r * w + c]) for c in range(w)] for r in range(h)]
    gx = sum(abs(grid[r][c + 1] - grid[r][c]) for r in range(h) for c in range(w - 1)) / (h * (w - 1))
    gy = sum(abs(grid[r + 1][c] - grid[r][c]) for r in range(h - 1) for c in range(w)) / ((h - 1) * w)
    hexa = lambda c: '#%02x%02x%02x' % c
    spread = lum(quantile(0.9)) - lum(quantile(0.1))
    return {'base': hexa(mean), 'dark': hexa(quantile(0.12)), 'light': hexa(quantile(0.88)), 'gx': gx, 'gy': gy, 'spread': spread}


def main(pdf, output):
    tmp = tempfile.mkdtemp()
    subprocess.run(['pdftotext', '-bbox', pdf, f'{tmp}/bbox.html'], check=True, stderr=subprocess.DEVNULL)
    subprocess.run(['pdftoppm', '-r', '50', pdf, f'{tmp}/r'], check=True, stderr=subprocess.DEVNULL)
    pages = open(f'{tmp}/bbox.html', encoding='utf-8').read().split('<page ')[1:]
    digits = len(str(len(pages)))
    found = {}
    for number, page in enumerate(pages, 1):
        words = [(float(a) * 50 / 72, float(b) * 50 / 72, float(d) * 50 / 72 - float(b) * 50 / 72, html.unescape(w))
                 for a, b, c, d, w in re.findall(r'xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</word>', page)]
        image = None
        cells = []
        for cx in GRID_X:
            for cy in GRID_Y:
                label = sorted([w for w in words if cx <= w[0] <= cx + 150 and cy <= w[1] <= cy + 45], key=lambda w: (round(w[1] / 8), w[0]))
                if label:
                    cells.append((cx, cy, ' '.join(w[3] for w in label)))
        # A real index grid has only pattern names (capitalised words) in every cell.
        if len(cells) >= 4 and all(PATTERN_NAME.match(c[2]) for c in cells):
            image = read_ppm(f'{tmp}/r-{number:0{digits}d}.ppm')
            measured = [(name, swatch_stats(image, cx + 15, cy + 48, cx + 150, cy + 125)) for cx, cy, name in cells]
            # A single non-uniform cell means this page uses another grid geometry: skip it whole.
            if all(stats['spread'] <= MAX_SWATCH_SPREAD for _, stats in measured):
                for name, stats in measured:
                    found.setdefault(ident(join_spaced(name)), {**stats, 'name': join_spaced(name), 'page': number, 'line': '', 'grid': True})
        for w in words:
            if w[3] in ('LINHA', 'L') and (990 <= w[0] <= 1020 or 60 <= w[0] <= 95) and 140 <= w[1] <= 240:
                left = w[0] - 5
                title = sorted([t for t in words if left - 10 <= t[0] <= left + 260 and 80 <= t[1] < w[1] - 2 and t[2] > 12], key=lambda t: (round(t[1] / 10), t[0]))
                if not title:
                    continue
                name = join_spaced(' '.join(t[3] for t in title))
                line = join_spaced(' '.join(t[3] for t in words if abs(t[1] - w[1]) < 4 and left - 10 <= t[0] <= left + 300)).replace('LINHA', '').strip()
                image = image or read_ppm(f'{tmp}/r-{number:0{digits}d}.ppm')
                stats = swatch_stats(image, left + 45, 440, left + 240, 550)
                key = ident(name)
                previous = found.get(key, {})
                # Detail swatches are larger and preferred; grid values stay when present.
                if previous.get('detail') or (previous.get('grid') and previous.get('line')):
                    continue  # the first detail page of a pattern is its reference; later pages are ambience repeats
                if previous.get('grid'):
                    found[key] = {**previous, 'line': ident(line)}
                else:
                    found[key] = {**stats, 'name': name, 'page': number, 'line': ident(line), 'detail': True}
    patterns = []
    for key, entry in found.items():
        if not re.match(r'^[A-Z][A-Z ]+$', key) or len(key) < 3 or key in ('LINHA', 'WOOD') or entry['spread'] > MAX_SWATCH_SPREAD:
            continue
        ratio = (entry['gx'] + .01) / (entry['gy'] + .01)
        wood = bool(WOOD_NAME.search(key)) or (ratio >= 2.0 and entry['gx'] >= 3.5 and re.search(r'WOOD|DESIGN|THERA|PRISMA', entry['line']) is not None)
        source_name = 'Bege Papiro' if key == 'BEGE PAPIRO' else entry['name']
        name = ' '.join(word.title() if word.isupper() else word for word in source_name.split())
        patterns.append({'key': key, 'name': name, 'line': entry['line'], 'surface': 'wood' if wood else 'plain', 'base': entry['base'], 'dark': entry['dark'], 'light': entry['light'], 'page': entry['page']})
    patterns.sort(key=lambda e: -len(e['key']))
    lines = [f"  {{ key: {json.dumps(e['key'])}, name: {json.dumps(e['name'], ensure_ascii=False)}, line: {json.dumps(e['line'])}, surface: '{e['surface']}', base: '{e['base']}', dark: '{e['dark']}', light: '{e['light']}', page: {e['page']} }}," for e in patterns]
    year = re.search(r'(20\d\d)', os.path.basename(pdf))
    title = f"Catálogo digital Duratex{' ' + year.group(1) if year else ''}"
    header = open(output, encoding='utf-8').read().split('export const DURATEX_CATALOG')[0] if os.path.exists(output) else ''
    with open(output, 'w', encoding='utf-8') as handle:
        handle.write(header + f"export const DURATEX_CATALOG = {{ name: '{title}', patterns: {len(patterns)} }};\n\n/** Longest names first, so \"GIANDUIA PURO\" wins over \"GIANDUIA\". */\nexport const DURATEX_PATTERNS = [\n" + '\n'.join(lines) + '\n];\n')
    print(f'{len(patterns)} padrões gravados em {output}. Revise nomes e superfícies antes do commit.')


if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else 'src/lib/duratexCatalogPalette.mjs')
