import { useState } from 'react';
import { AlertTriangle, Loader2, Truck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { loadTitle } from '@/lib/packagingLoadService';

const n = value => Number(value || 0).toLocaleString('pt-BR');
const EMPTY = { carrier: '', driver: '', plate: '', seal: '', volumes: '', weight_kg: '', notes: '' };

export default function CompleteLoadDialog({ lot, load, single, busy, error, onCancel, onConfirm }) {
  const [form, setForm] = useState(EMPTY), [unpacked, setUnpacked] = useState(load.ready === 0 && load.produced > 0), [partial, setPartial] = useState(false);
  const change = field => event => setForm(current => ({ ...current, [field]: event.target.value }));
  const going = load.ready + (unpacked ? load.produced : 0), missing = Math.max(0, load.pieces - load.loaded - going);
  const volumes = form.volumes.trim(), weight = form.weight_kg.trim().replace(',', '.');
  const invalid = volumes && !/^[1-9]\d{0,4}$/.test(volumes) ? 'Volumes: use um número inteiro, de 1 a 99999.'
    : weight && !(Number(weight) > 0) ? 'Peso: use um número maior que zero.' : '';
  const ready = going > 0 && (!missing || partial) && !invalid;
  const field = (name, label, props = {}) => <label><span>{label}</span><input type="text" value={form[name]} onChange={change(name)} disabled={busy} maxLength={120} {...props} /></label>;
  return <Dialog open onOpenChange={open => { if (!open && !busy) onCancel(); }}>
    <DialogContent className="leoflow-design-dialog load-dialog">
      <DialogHeader>
        <DialogTitle>Concluir o carregamento</DialogTitle>
        <DialogDescription>{loadTitle(load.load_code, single)}{load.load_code || !single ? ` · lote ${lot}` : ` ${lot}`}. O relatório em PDF é gerado em seguida.</DialogDescription>
      </DialogHeader>
      <form id="load-form" className="load-form" onSubmit={event => { event.preventDefault(); if (ready && !busy) onConfirm({ ...form, volumes, weight_kg: weight, include_unpacked: unpacked, allow_partial: partial && missing > 0 }); }}>
        <div className="load-form-count" data-missing={missing > 0}>
          <Truck aria-hidden="true" /><p><strong>{n(going)}</strong> {going === 1 ? 'peça vai' : 'peças vão'} nesta viagem{missing > 0 && <> · <b>{n(missing)}</b> {missing === 1 ? 'fica' : 'ficam'}</>}</p>
        </div>
        {load.produced > 0 && <label className="load-check"><input type="checkbox" checked={unpacked} disabled={busy} onChange={event => setUnpacked(event.target.checked)} />
          <span>Incluir {n(load.produced)} {load.produced === 1 ? 'peça produzida que não passou' : 'peças produzidas que não passaram'} pela Embalagem<small>No relatório elas saem como “sem embalagem”.</small></span></label>}
        {missing > 0 && <label className="load-check" data-tone="attention"><input type="checkbox" checked={partial} disabled={busy} onChange={event => setPartial(event.target.checked)} />
          <span><AlertTriangle aria-hidden="true" />Carregar em parte, com {n(missing)} {missing === 1 ? 'peça faltando' : 'peças faltando'}<small>As que ficam saem listadas no relatório e entram na próxima viagem.</small></span></label>}
        <fieldset><legend>Transporte <small>opcional</small></legend>
          <div className="load-form-grid">
            {field('carrier', 'Transportadora')}{field('driver', 'Motorista')}{field('plate', 'Placa', { maxLength: 20, autoCapitalize: 'characters' })}
            {field('seal', 'Lacre', { maxLength: 60 })}{field('volumes', 'Volumes', { inputMode: 'numeric', maxLength: 5 })}{field('weight_kg', 'Peso total (kg)', { inputMode: 'decimal', maxLength: 12 })}
          </div>
          <label><span>Observações</span><textarea rows={2} maxLength={1000} value={form.notes} onChange={change('notes')} disabled={busy} /></label>
          <p>O que ficar em branco sai no PDF com espaço para preencher à mão.</p>
        </fieldset>
        {(invalid || error) && <p role="alert" className="load-form-error">{invalid || error}</p>}
      </form>
      <DialogFooter className="gap-2 sm:space-x-0">
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>Cancelar</Button>
        <Button type="submit" form="load-form" disabled={!ready || busy}>{busy ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Truck className="mr-2 size-4" />}{busy ? 'Concluindo…' : 'Concluir e gerar PDF'}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
