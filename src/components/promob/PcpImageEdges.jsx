import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { EDGE_SIDES, EDGE_NAMES, rowDimensions, diagramMeters } from '@/lib/pcpDiagram.mjs';
import { setPcpImageEdges } from '@/lib/pcpImageService';
const meters = value => value.toLocaleString('pt-BR', { maximumFractionDigits: 5 });
export default function PcpImageEdges({ item, analysis, disabled, onBusyChange, onSaved }) {
  const [editing, setEditing] = useState(false), [sides, setSides] = useState([]), [axis, setAxis] = useState(0), [error, setError] = useState('');
  useEffect(() => { setSides(analysis?.sides || []); setAxis(analysis?.horizontal_axis ?? 0); }, [analysis]);
  const total = diagramMeters(analysis, item.rows), dims = rowDimensions(item.rows[0]);
  async function save() {
    setError(''); onBusyChange(true);
    try { await setPcpImageEdges(item.stored.id, { sides, horizontal_axis: axis, status: 'reviewed' }); await onSaved(); setEditing(false); }
    catch (e) { setError(e.message); }
    finally { onBusyChange(false); }
  }
  return <div className="text-xs space-y-2 border-t border-border pt-2">
    <p>{total === null ? 'Bordo: pendente de conferência' : `B1: ${meters(total)} m nas ${item.rows.length} peça(s)`}</p>
    {total !== null && <p className="text-muted-foreground">{analysis.sides.map(s => EDGE_NAMES[s]).join(' · ') || 'Sem bordo, conferido'} · {analysis.status === 'reviewed' ? 'Conferido' : 'Leitura automática'}</p>}
    {analysis?.reason && <p className="text-muted-foreground">{analysis.reason}</p>}
    {item.stored && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => { setEditing(!editing); setError(''); }}>{editing ? 'Fechar' : 'Conferir B1'}</Button>}
    {editing && <div className="space-y-2">
      <p>Considere os lados como aparecem no desenho. Marque somente os que recebem bordo B1.</p>
      <div className="grid grid-cols-2 gap-2">{EDGE_SIDES.map(side => <label key={side} className="flex items-center gap-1"><input type="checkbox" disabled={disabled} checked={sides.includes(side)} onChange={e => setSides(old => e.target.checked ? [...old, side] : old.filter(s => s !== side))} />{EDGE_NAMES[side]}</label>)}</div>
      <label className="block">Medida horizontal no desenho<select className="w-full border rounded bg-background p-1" disabled={disabled} value={axis} onChange={e => setAxis(Number(e.target.value))}>{dims.map((d,i) => <option key={i} value={i}>{d || '?'} mm</option>)}</select></label>
      <p>{sides.length ? `Total: ${meters(diagramMeters({ status: 'reviewed', horizontal_axis: axis, sides }, item.rows) ?? 0)} m` : 'Nenhum lado marcado: registrar sem bordo.'}</p>
      <Button size="sm" disabled={disabled || dims.some(n => !Number.isFinite(n) || n <= 0)} onClick={save}>Salvar conferência</Button>
    </div>}
    {error && <p role="alert" className="text-red-600">{error}</p>}
  </div>;
}
