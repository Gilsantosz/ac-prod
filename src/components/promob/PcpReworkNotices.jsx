import { AlertCircle, PackagePlus, ScanBarcode, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { REWORK_KINDS } from '@/lib/pcpRework.mjs';

const ICONS = { assistencia: Wrench, complemento: PackagePlus };
const n = value => Number(value || 0).toLocaleString('pt-BR');

export function ReworkReasonField({ kind, value, onChange, disabled }) {
  const Icon = ICONS[kind];
  return <section className="pcp-rework-intro" data-kind={kind} aria-label={REWORK_KINDS[kind].label}>
    <span className="pcp-rework-icon"><Icon aria-hidden="true" /></span>
    <div>
      <h4>{kind === 'assistencia' ? 'Peças que voltaram do cliente e serão refeitas' : 'Peças que completam um pedido já produzido'}</h4>
      <p>Aceita o mesmo arquivo de um lote já fabricado ou encerrado. O sistema abre uma ordem nova, a etiqueta continua com o mesmo código e a coleta na Embalagem não depende das etapas anteriores.</p>
    </div>
    <label><span>Motivo <small>opcional</small></span>
      <input type="text" maxLength={500} value={value} disabled={disabled} onChange={event => onChange(event.target.value)}
        placeholder={kind === 'assistencia' ? 'Ex.: porta riscada na entrega' : 'Ex.: rodapé que faltou no pedido'} />
    </label>
  </section>;
}

export function ReworkPreviewNotice({ items }) {
  const ready = items.filter(item => item.preview?.rework);
  if (!ready.length) return null;
  return <div className="pcp-rework-orders">{ready.map(({ id, preview }) => {
    const { rework } = preview;
    const Icon = ICONS[rework.kind];
    const lots = rework.original_lots || [];
    const closed = lots.length > 0 && lots.every(lot => lot.closed);
    return <section key={id} className="pcp-rework-order" data-kind={rework.kind} aria-label={`${REWORK_KINDS[rework.kind].label} do lote ${rework.original_lot}`}>
      <header><Icon aria-hidden="true" /><div><strong>{REWORK_KINDS[rework.kind].label} do lote {rework.original_lot}</strong><small>Será gravada como lote <b>{preview.general_lot_code}</b></small></div></header>
      <dl>
        <div><dt>Peças a refazer</dt><dd>{n(preview.valid_pieces)}</dd></div>
        <div><dt>Já conhecidas no sistema</dt><dd>{n(rework.known)}</dd></div>
        <div><dt>Lote original</dt><dd>{!lots.length ? 'Não está no sistema' : closed ? 'Encerrado' : 'Aberto'}</dd></div>
      </dl>
      <p><ScanBarcode aria-hidden="true" />A etiqueta não muda: ao ler o código original, o sistema registra na ordem {preview.general_lot_code}.</p>
      {rework.in_production > 0 && <p data-tone="attention" role="status"><AlertCircle aria-hidden="true" />{n(rework.in_production)} {rework.in_production === 1 ? 'peça deste arquivo ainda está' : 'peças deste arquivo ainda estão'} em produção no lote original. Depois de importar, a leitura do código passa a valer para esta ordem.</p>}
    </section>;
  })}</div>;
}

/** Na importação comum, um lote já produzido vira erro linha a linha. Aqui a saída aparece junto. */
export function KnownPiecesNotice({ items, onChoose }) {
  const known = items.reduce((sum, item) => sum + (item.preview?.known_lines || 0), 0);
  if (!known) return null;
  return <section className="pcp-rework-suggestion" role="status">
    <AlertCircle aria-hidden="true" />
    <div><strong>{n(known)} {known === 1 ? 'peça deste arquivo já existe' : 'peças deste arquivo já existem'} no sistema</strong>
      <p>Se elas voltaram do cliente ou completam o pedido, carregue o mesmo arquivo como uma ordem nova. Não é preciso escolher o arquivo outra vez.</p></div>
    <div className="pcp-rework-actions">{Object.entries(REWORK_KINDS).map(([kind, { label }]) => {
      const Icon = ICONS[kind];
      return <Button key={kind} type="button" size="sm" variant={kind === 'assistencia' ? 'default' : 'outline'} onClick={() => onChoose(kind)}><Icon className="mr-2 size-4" />{label}</Button>;
    })}</div>
  </section>;
}
