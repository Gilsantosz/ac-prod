import { useId, useState } from 'react';
import { Lock, LockOpen, RotateCcw, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import './productivityReference.css';

const savedDay = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric' });
const savedTime = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });

export function standardSavedLabel(standard) {
  if (!standard) return 'Nenhum padrão salvo ainda.';
  const date = standard.savedAt ? new Date(standard.savedAt) : null;
  if (!date || Number.isNaN(date.getTime())) return 'Padrão salvo.';
  return `Salvo em ${savedDay.format(date)} às ${savedTime.format(date)}.`;
}

/**
 * Trava opcional da organização dos painéis. Ligar a trava salva o layout atual
 * como padrão e impede mover, redimensionar ou ocultar painéis sem querer.
 */
export default function LayoutLockControl({ locked = false, standard = null, modified = true,
  disabled = false, saving = false, onLockChange, onSaveStandard, onRestoreStandard }) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const busy = disabled || saving;
  const Icon = locked ? Lock : LockOpen;
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <Button type="button" variant="outline" disabled={disabled} data-locked={locked ? 'true' : 'false'}
        className="productivity-layout-trigger layout-lock-trigger"
        aria-label={`Trava do layout: ${locked ? 'travado' : 'destravado'}`}
        title={locked ? 'Layout travado. Clique para destravar ou restaurar.' : 'Travar o layout e salvar como padrão'}>
        <Icon className="h-4 w-4" aria-hidden="true" />{locked ? 'Travado' : 'Travar'}
      </Button>
    </PopoverTrigger>
    <PopoverContent align="end" className="layout-lock-popover leoflow-design-dialog">
      <div className="layout-lock-section">
        <div className="layout-lock-row">
          <div>
            <p className="layout-lock-title" id={titleId}>Travar layout</p>
            <p className="layout-lock-hint">Salva a organização atual como padrão e impede mover, redimensionar ou ocultar painéis sem querer.</p>
          </div>
          <Switch checked={locked} disabled={busy || !onLockChange} aria-labelledby={titleId}
            onCheckedChange={value => onLockChange?.(value)} />
        </div>
      </div>
      <div className="layout-lock-section">
        <p className="layout-lock-title">Layout padrão</p>
        <p className="layout-lock-hint" role="status">{standardSavedLabel(standard)}
          {standard && !locked && !modified && ' O layout atual é igual ao padrão.'}</p>
        {locked
          ? <p className="layout-lock-hint">Destrave para salvar outro padrão ou restaurar o salvo.</p>
          : <div className="layout-lock-actions">
            <Button type="button" variant="outline" size="sm" disabled={busy || !onSaveStandard}
              onClick={() => { onSaveStandard?.(); setOpen(false); }}><Save className="h-4 w-4" aria-hidden="true" />Salvar atual como padrão</Button>
            <Button type="button" variant="outline" size="sm" disabled={busy || !standard || !modified || !onRestoreStandard}
              onClick={() => { onRestoreStandard?.(); setOpen(false); }}><RotateCcw className="h-4 w-4" aria-hidden="true" />Restaurar padrão</Button>
          </div>}
      </div>
    </PopoverContent>
  </Popover>;
}
