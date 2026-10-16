from pathlib import Path
from collections import Counter
import sys, json, hashlib
import zxingcpp, pypdfium2 as pdfium
from pypdf import PdfReader

root = Path(sys.argv[1])
proof = []
for name in ['modelo', 'sem-rastreio', 'lote-200', 'modelo-real', 'producao']:
    path = root / (name + '.pdf')
    if not path.exists():
        continue
    expected = json.loads((root/(name+'.json')).read_text())
    reader = PdfReader(path)
    assert len(reader.pages) == len(expected)
    # Exhaust the small fixtures; sample first, middle and last pages of the 200-label file.
    pages = list(range(len(expected))) if len(expected) <= 10 else [0, 99, len(expected)-1]
    for i, page in enumerate(reader.pages):
        w, h = float(page.mediabox.width)*25.4/72, float(page.mediabox.height)*25.4/72
        assert abs(w-100) < .001 and abs(h-80) < .001
        images = [v for v in page['/Resources'].get('/XObject', {}).values() if v.get_object().get('/Subtype') == '/Image']
        assert not images, 'Raster image in vector label'
        assert int(page.get('/Rotate', 0)) % 360 == 0, 'Unexpected page rotation'
        txt = page.extract_text()
        assert expected[i]['PEDIDO'] in txt and expected[i]['LOTE'] in txt
        assert 'Código do lote' not in txt
    assert reader.trailer['/Root']['/ViewerPreferences']['/PrintScaling'] == '/None'
    for dpi in [203, 300]:
        doc = pdfium.PdfDocument(path)
        for i in pages:
            page = doc[i]
            bitmap = page.render(scale=dpi/72)
            image = bitmap.to_pil().copy().convert('RGB')
            decoded = zxingcpp.read_barcodes(image, try_downscale=False)
            qr = [c.text for c in decoded if c.format == zxingcpp.BarcodeFormat.QRCode]
            assert not qr, (name, dpi, i, 'Unexpected QR')
            reserve = image.crop(tuple(round(mm*dpi/25.4) for mm in [69, 56, 97, 77]))
            assert all(lo == hi == 255 for lo, hi in reserve.getextrema()), (name, dpi, i, 'Future barcode area is not blank')
            actual = [c.text for c in decoded if c.format == zxingcpp.BarcodeFormat.Code128]
            bars = [v for v in [expected[i]['USINAGEM'], expected[i]['RASTREABILIDADE']] if v]
            assert Counter(actual) == Counter(bars), (name, dpi, i, actual, bars)
            if dpi == 300 and i < 2:
                image.save(root / f'{name}-{i+1}.png')
            proof.append({'pdf': path.name, 'page': i+1, 'dpi': dpi, 'barcodes': actual, 'qrPresent': False, 'futureBarcodeAreaBlank': True,
                          'pageMm': [100,80], 'rasterImages': 0, 'sha256': hashlib.sha256(path.read_bytes()).hexdigest()})
(root/'verificacao-etiquetas.json').write_text(json.dumps(proof, ensure_ascii=False, indent=2))
print(json.dumps({'checks': len(proof), 'passed': True, 'physicalPrinterOrCollectorTested': False}, indent=2))
