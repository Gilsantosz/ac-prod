"""Independent print raster/decoder check; dependencies: pypdf, pypdfium2, zxing-cpp, pillow."""
from pathlib import Path
from collections import Counter
import sys,json,hashlib
import pypdfium2 as pdfium
from pypdf import PdfReader
import zxingcpp
root=Path(sys.argv[1]); results=[]
for filename in ['modelo-sorrento','sem-etiqueta-e-codigos-longos','multipagina','decoder-matrix']:
 path=root/(filename+'.pdf'); manifest=json.loads((root/(filename+'.json')).read_text())
 expected=manifest.get('codes') or [c for r in manifest['rows'] for c in [r['machining'],r['traceability'] if r['physicalBarcode'] else ''] if c]
 reader=PdfReader(path); text='\n'.join(p.extract_text() or '' for p in reader.pages)
 if 'rows' in manifest:
  for row in manifest['rows']:
   assert row['traceability'] in ''.join(text.split()), row['traceability']
   if row['machining']:assert row['machining'] in ''.join(text.split()),row['machining']
 for dpi in [203,300]:
  document=pdfium.PdfDocument(path); decoded=[]
  for i,page in enumerate(document):
   image=page.render(scale=dpi/72).to_pil().convert('RGB')
   found=zxingcpp.read_barcodes(image,formats=zxingcpp.BarcodeFormat.Code128,try_downscale=False)
   decoded.extend(item.text for item in found)
   if filename=='modelo-sorrento' and i==0 and dpi==203:image.resize((840,int(image.height*840/image.width))).save(root/'modelo-preview.png')
  # A decoder can deduplicate identical programs on a page; verify every unique
  # code and separately decode each expected barcode region in subsequent checks.
  assert Counter(decoded)==Counter(expected),(filename,dpi,sorted(set(expected)-set(decoded)),decoded)
  results.append({'pdf':path.name,'dpi':dpi,'pages':len(reader.pages),'expectedSymbols':len(expected),'decodedSymbols':len(decoded),'allUniqueCodesExact':True,'sha256':hashlib.sha256(path.read_bytes()).hexdigest()})
(root/'verificacao-pdf.json').write_text(json.dumps(results,indent=2))
print(json.dumps(results,indent=2))
