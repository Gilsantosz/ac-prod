from pathlib import Path
import sys, json
from collections import Counter
from pypdf import PdfReader
import pypdfium2 as pdfium
import zxingcpp

root = Path(sys.argv[1])
proof = []
for width in [1280, 390]:
    path = root / f'relatorio-com-desenho-{width}.pdf'
    reader = PdfReader(path)
    text = '\n'.join(page.extract_text() for page in reader.pages)
    for removed in ['Setor:', 'Descrição: Seleção', 'Dados consultados em:', 'Conclusão produtiva considera', 'Categorias podem se sobrepor']:
        assert removed not in text, removed
    assert 'Desenho importado completo' in text
    assert len(reader.pages) == 1
    doc = pdfium.PdfDocument(path)
    image = doc[0].render(scale=203 / 72).to_pil().convert('RGB')
    codes = [c.text for c in zxingcpp.read_barcodes(image, try_downscale=False) if c.format == zxingcpp.BarcodeFormat.Code128]
    assert Counter(codes) == Counter(['BAS00271586A', 'BAS00271586B', '10126531']), codes
    image.save(root / f'relatorio-com-desenho-{width}.png')
    proof.append({'file': path.name, 'pages': len(reader.pages), 'removedBlockAbsent': True, 'drawingPresent': True, 'barcodes': codes})
for name in ['etiqueta-produto-csv', 'etiqueta-produto-csv-sem-medidas']:
    path = root / f'{name}.pdf'
    reader = PdfReader(path)
    text = '\n'.join(page.extract_text() for page in reader.pages)
    assert 'TAMB01.00014226' in text and '15940.csv' in text and '146572' in text
    assert 'ETIQUETA DO PRODUTO INFORMADO NO CSV' in text
    assert 'Sem código de coleta' in text
    doc = pdfium.PdfDocument(path)
    image = doc[0].render(scale=300 / 72).to_pil().convert('RGB')
    codes = zxingcpp.read_barcodes(image, try_downscale=False)
    assert not codes
    image.save(root / f'{name}.png')
    proof.append({'file': path.name, 'sourcePresent': True, 'physicalBarcodes': 0})
(root / 'verificacao-relatorios-e-csv.json').write_text(json.dumps(proof, ensure_ascii=False, indent=2))
print(json.dumps({'checks': len(proof), 'passed': True, 'physicalPrintingTested': False}))
