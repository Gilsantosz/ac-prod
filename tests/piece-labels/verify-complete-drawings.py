from pathlib import Path
from collections import Counter
import sys, json
from PIL import ImageOps
import zxingcpp, pypdfium2 as pdfium
from pypdf import PdfReader

root = Path(sys.argv[1])
checks = []
for proof in json.loads((root / 'cobertura-desenhos.json').read_text()):
    assert proof['sourcePixels'] == proof['vectorPixels'], proof
for direction in ['wide', 'tall']:
    path = root / f'desenhos-completos-{direction}.pdf'
    expected = json.loads(path.with_suffix('.json').read_text())
    reader = PdfReader(path)
    doc = pdfium.PdfDocument(path)
    expected_size = [105, 90] if direction == 'wide' else [90, 105]
    assert len(reader.pages) == len(expected)
    for i, page in enumerate(reader.pages):
        size = [float(page.mediabox.width) * 25.4 / 72, float(page.mediabox.height) * 25.4 / 72]
        assert all(abs(a - b) < .001 for a, b in zip(size, expected_size))
        assert int(page.get('/Rotate', 0)) % 360 == 0
        fonts = [v.get_object() for v in page['/Resources']['/Font'].get_object().values()]
        arial = next(font for font in fonts if str(font.get('/BaseFont')) == '/ArialBlack')
        embedded = arial['/DescendantFonts'][0].get_object()
        assert '/FontFile2' in embedded['/FontDescriptor'].get_object()
        assert expected[i]['PECA'] in page.extract_text().replace('\n', '')
        assert not [v for v in page['/Resources'].get('/XObject', {}).values() if v.get_object().get('/Subtype') == '/Image']
        for dpi in [203, 300]:
            image = doc[i].render(scale=dpi / 72).to_pil().convert('RGB')
            expected_codes = [expected[i][key] for key in ['USINAGEM_LADO_A', 'USINAGEM_LADO_B', 'RASTREABILIDADE'] if expected[i][key]]
            actual = [c.text for c in zxingcpp.read_barcodes(image, try_downscale=False) if c.format == zxingcpp.BarcodeFormat.Code128]
            assert Counter(actual) == Counter(expected_codes), (direction, i, dpi, actual, expected_codes)
            bounds = ImageOps.invert(image.convert('L')).point(lambda v: 255 if v > 10 else 0).getbbox()
            mm = [v * 25.4 / dpi for v in bounds]
            assert mm[0] >= 1.5 and mm[1] >= 1.5 and mm[2] <= size[0] - 1.5 and mm[3] <= size[1] - 1.5, mm
            if dpi == 300:
                image.save(root / f'etiqueta-{direction}-{i + 1}.png')
            checks.append({'orientation': direction, 'page': i + 1, 'dpi': dpi, 'barcodes': actual, 'inkBoundsMm': mm})
(root / 'verificacao-pdf.json').write_text(json.dumps(checks, ensure_ascii=False, indent=2))
print(json.dumps({'checks': len(checks), 'passed': True, 'physicalPrintingTested': False}))
