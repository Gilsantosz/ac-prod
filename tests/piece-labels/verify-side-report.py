from pathlib import Path
from collections import Counter
import sys, json
from pypdf import PdfReader
import pypdfium2 as pdfium
import zxingcpp

root = Path(sys.argv[1])
proof = []
for name in ['sorrento', 'retrato', 'multipagina', 'extenso']:
    path = root / f'desenho-direita-{name}.pdf'
    expected = json.loads(path.with_suffix('.json').read_text())
    reader = PdfReader(path)
    positions = []
    for index, page in enumerate(reader.pages):
        def visitor(text, cm, tm, font, size):
            if 'Completo' in text or 'Conferir projeto' in text:
                x, y = tm[4] * 25.4 / 72, 297 - tm[5] * 25.4 / 72
                assert 158 <= x <= 196 and 25 <= y <= 278, (name, index, x, y)
                positions.append({'page': index + 1, 'xMm': x, 'yMm': y})
        page.extract_text(visitor_text=visitor)
    assert len(positions) == expected['drawings'], (name, positions)
    if name != 'multipagina':
        assert len(reader.pages) == 1
        assert positions[0]['yMm'] < 180
    doc = pdfium.PdfDocument(path)
    for dpi in [203, 300]:
        codes = []
        for index in range(len(reader.pages)):
            image = doc[index].render(scale=dpi / 72).to_pil().convert('RGB')
            codes += [c.text for c in zxingcpp.read_barcodes(image, try_downscale=False) if c.format == zxingcpp.BarcodeFormat.Code128]
            if dpi == 203:
                image.save(root / f'desenho-direita-{name}-{index + 1}.png')
        assert Counter(codes) == Counter(expected['barcodes']), (name, dpi, codes)
        proof.append({'pdf': path.name, 'dpi': dpi, 'pages': len(reader.pages), 'drawingPositions': positions, 'barcodes': codes})
(root / 'verificacao-desenho-direita.json').write_text(json.dumps(proof, indent=2))
print(json.dumps({'checks': len(proof), 'passed': True, 'physicalPrintingTested': False}))
