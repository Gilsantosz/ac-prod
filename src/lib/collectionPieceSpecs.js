// A leitura selecionada na lista da coleta não traz medidas nem material: esses campos vêm do
// cadastro da peça, que chega junto com as leituras. Só preenche o que está vazio na leitura.
const PIECE_SPEC_FIELDS = ['length', 'length_mm', 'height', 'width', 'width_mm', 'thickness', 'thickness_mm',
  'material', 'material_name', 'material_description', 'piece_name', 'description'];
const isBlank = (value) => value === null || value === undefined || value === '';

export function withPieceSpecs(piece, canonical) {
  if (!piece || !canonical) return piece;
  const filled = { ...piece };
  PIECE_SPEC_FIELDS.forEach((field) => {
    if (isBlank(filled[field]) && !isBlank(canonical[field])) filled[field] = canonical[field];
  });
  return filled;
}
