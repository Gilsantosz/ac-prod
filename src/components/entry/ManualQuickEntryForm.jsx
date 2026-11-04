import { useState, useEffect, useRef } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useCells } from '@/hooks/useCells';
import { format } from 'date-fns';
import { Loader2, CheckCircle2, Clock, RotateCcw } from 'lucide-react';
import ProductionIdentitySection from '@/components/entry/ProductionIdentitySection';

const HOURS = Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, '0')}:00`);
const FIELD_CLASS = 'grid gap-2 min-w-0';
const SELECT_CLASS = 'h-11 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground';
const currentHour = () => `${String(new Date().getHours()).padStart(2, '0')}:00`;
const currentShift = () => { const hour = new Date().getHours(); return hour >= 6 && hour < 14 ? '1º Turno' : hour >= 14 && hour < 22 ? '2º Turno' : '3º Turno'; };

export default function ManualQuickEntryForm({ user = {}, permittedCells = null, onSubmit = null, saving = false, onContextChange = null, draft = null }) {
  const { activeCells } = useCells();
  const [cell, setCell] = useState(user?.cell || '');
  const [hour, setHour] = useState(currentHour);
  const [date, setDate] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [shift, setShift] = useState(currentShift);
  const hourEdited = useRef(false);
  const submittingRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [produced, setProduced] = useState('0');
  const [scrap, setScrap] = useState('0');
  const [downtime, setDowntime] = useState('0');
  const [notes, setNotes] = useState('');
  const [productionIdentity, setProductionIdentity] = useState({ traceability_status: 'limited' });
  const [duplicateAction, setDuplicateAction] = useState('sum');
  const busy = saving || submitting;
  const canReplaceOrNew = ['admin', 'manager'].includes(user.role);

  useEffect(() => { if (user?.cell) setCell(user.cell); }, [user?.cell]);
  useEffect(() => {
    const timer = setInterval(() => {
      if (!hourEdited.current) setHour(currentHour());
      setDate(format(new Date(), 'yyyy-MM-dd'));
      setShift(currentShift());
    }, 30000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => { onContextChange?.({ cell, hour, date, shift }); }, [cell, hour, date, shift, onContextChange]);
  useEffect(() => {
    if (!draft) return;
    setProduced(String(draft.produced ?? 0));
    setScrap(String(draft.scrap ?? 0));
    setDowntime(String(draft.downtime ?? 0));
    setNotes(draft.notes || '');
    if (draft.cell) setCell(draft.cell);
    setHour(currentHour());
    hourEdited.current = false;
    const identityFields = ['production_order_id', 'order_id', 'lot_id', 'order_item_id', 'order_number', 'lot_code', 'load_number', 'customer_name', 'customer_trade_name', 'customer_legal_name', 'product_code', 'product_name', 'route_name', 'process_step', 'finalization_date', 'pallet_number', 'traceability_status'];
    setProductionIdentity(Object.fromEntries(identityFields.filter(key => draft[key] != null).map(key => [key, draft[key]])));
  }, [draft]);

  const clearFields = () => { setProduced('0'); setScrap('0'); setDowntime('0'); setNotes(''); setSubmitError(''); };
  const handleSubmit = async event => {
    event.preventDefault();
    if (!onSubmit || busy || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError('');
    try {
      const accepted = await onSubmit({
        ...productionIdentity, date, shift, cell, hour,
        produced: Number(produced), scrap: Number(scrap), downtime: Number(downtime), notes: notes.trim(),
        operator: user.name || user.email || 'Operador Manual',
        lot_code: productionIdentity.lot_code?.trim() || 'SEM_LOTE',
        order_number: productionIdentity.order_number?.trim() || 'MANUAL',
        customer_name: productionIdentity.customer_name || productionIdentity.customer_trade_name || 'Não informado',
        product_name: productionIdentity.product_name || 'Não informado',
        process_step: productionIdentity.process_step || cell || 'APONTAMENTO_MANUAL',
        traceability_status: productionIdentity.traceability_status || 'limited',
        entry_mode: 'manual', source: 'manual_entry', _duplicateAction: duplicateAction,
      });
      if (accepted !== false) clearFields();
    } catch (error) {
      setSubmitError(error?.message || 'Não foi possível salvar. Os dados foram preservados para tentar novamente.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return <Card className="mes-quick-form border-border/60 shadow-sm bg-card"><CardContent>
    <h2 className="mes-entry-form-title">Apontamento da produção</h2>
    <form onSubmit={handleSubmit} className="space-y-5" aria-busy={busy}>
      <div className="grid grid-cols-2 gap-4">
        <div className={FIELD_CLASS}><Label htmlFor="quick-cell">Célula</Label><select id="quick-cell" value={cell} onChange={e => setCell(e.target.value)} className={SELECT_CLASS} required disabled={busy}><option value="">Selecione a célula</option>{(permittedCells || activeCells).map(item => <option key={item.id} value={item.name}>{item.name}</option>)}</select></div>
        <div className={FIELD_CLASS}><Label htmlFor="quick-hour"><Clock className="size-3.5" />Hora do apontamento</Label><select id="quick-hour" value={hour} onChange={e => { hourEdited.current = true; setHour(e.target.value); }} className={SELECT_CLASS} disabled={busy}>{HOURS.map(value => <option key={value} value={value}>{value}</option>)}</select></div>
      </div>
      <div className="mes-entry-numeric-fields">
        <div className={FIELD_CLASS}><Label htmlFor="quick-produced">Produzido (peças)</Label><Input id="quick-produced" type="number" min="0" step="1" required inputMode="numeric" value={produced} onChange={e => setProduced(e.target.value)} disabled={busy} /></div>
        <div className={FIELD_CLASS}><Label htmlFor="quick-scrap">Refugos (peças)</Label><Input id="quick-scrap" type="number" min="0" step="1" required inputMode="numeric" value={scrap} onChange={e => setScrap(e.target.value)} disabled={busy} /></div>
        <div className={FIELD_CLASS}><Label htmlFor="quick-downtime">Parada (min)</Label><Input id="quick-downtime" type="number" min="0" max="60" step="1" required inputMode="numeric" value={downtime} onChange={e => setDowntime(e.target.value)} disabled={busy} /></div>
      </div>
      <div className={FIELD_CLASS}><Label htmlFor="quick-notes">Observações <span className="font-normal text-muted-foreground">(opcional)</span></Label><Textarea id="quick-notes" value={notes} onChange={e => setNotes(e.target.value)} maxLength={500} rows={4} placeholder="Registre o contexto deste apontamento." disabled={busy} /><span className="mes-entry-character-count">{notes.length}/500</span></div>
      <details className="mes-entry-advanced"><summary>Lote, pedido e opções de registro</summary><ProductionIdentitySection idPrefix="quick-identity" value={productionIdentity} onChange={setProductionIdentity} />{canReplaceOrNew && <div className={FIELD_CLASS}><Label htmlFor="quick-dup-action">Se já houver apontamento nesta hora</Label><select id="quick-dup-action" value={duplicateAction} onChange={e => setDuplicateAction(e.target.value)} className={SELECT_CLASS} disabled={busy}><option value="sum">Somar à quantidade existente</option><option value="replace">Substituir valor anterior</option><option value="new">Lançar como novo registro separado</option></select></div>}</details>
      {submitError && <p role="alert" className="text-sm text-destructive">{submitError}</p>}
      <div className="mes-entry-submit-actions"><Button type="submit" disabled={busy || !cell} aria-label="Registrar produção" className="mes-entry-primary">{busy ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}Registrar apontamento</Button><Button type="button" variant="outline" disabled={busy} onClick={clearFields}><RotateCcw className="size-4" />Limpar campos</Button></div>
    </form>
  </CardContent></Card>;
}
