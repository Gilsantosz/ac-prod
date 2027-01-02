import { FileText, Grid2X2, Truck } from 'lucide-react';

/** Lote, pedido e carga no topo do Modo Foco, no desenho do detalhamento de Lotes e Pedidos. */
export default function CollectionFocusIdentity({ lotCode, orderCode, customerName, load }) {
  const items = [
    { icon: Grid2X2, label: 'Lote geral', code: lotCode, note: 'Produção' },
    { icon: FileText, label: 'Pedido', code: orderCode, note: customerName || 'Cliente não informado' },
    { icon: Truck, label: 'Carga', code: load?.code, missing: load?.text, note: 'Expedição' },
  ];
  return <section className="lf-focus-lot" aria-label="Lote, pedido e carga em coleta">
    <div>
      {items.map(({ icon: Icon, label, code, missing, note }) => <div key={label} role="group" aria-label={label} className="lf-focus-lot-item">
        <span className="lf-focus-lot-icon"><Icon aria-hidden="true" /></span>
        <div>
          <p>{label}</p>
          <strong data-empty={!code}>{code || missing || 'Aguardando leitura'}</strong>
          <small title={note}>{note}</small>
        </div>
      </div>)}
    </div>
  </section>;
}
