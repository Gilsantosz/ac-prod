import { Barcode, Boxes, Camera, ChevronDown, Keyboard, ScanLine, AlertTriangle, Maximize2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

const MODES = [
  { value: 'scanner', label: 'Scanner físico', icon: Barcode },
  { value: 'camera', label: 'Câmera do celular', icon: ScanLine, compactIcon: Camera },
  { value: 'manual', label: 'Código individual', icon: Keyboard },
  { value: 'volume', label: 'Baixa por volume', icon: Boxes },
];

export default function ScannerModeSelector({ value, onChange, onOpenDowntime, onToggleKiosk, focus, compact, onCloseAutoFocus, ready }) {
  if (focus) return (
    <DropdownMenu>
      <DropdownMenuTrigger className="lf-focus-reading-mode" aria-label="Modo de leitura">
        {MODES.find(mode => mode.value === value)?.label || 'Modo de leitura'}<ChevronDown size={14} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onCloseAutoFocus={onCloseAutoFocus}>
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          {MODES.map(({ value: mode, label, icon: Icon }) => (
            <DropdownMenuRadioItem key={mode} value={mode}><Icon size={15} aria-hidden="true" />{label}</DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <div className={compact ? 'lf-reader-modes-group' : 'space-y-3'}>
      <div className="lf-reader-heading flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-3 text-base font-bold"><span className="lf-kpi-icon text-primary"><Barcode className="h-5 w-5" aria-hidden="true" /></span>Leitura de etiquetas</h2>
        {compact && ready && <span className="lf-reader-ready"><i aria-hidden="true" />Pronto para bipar</span>}
        {(onToggleKiosk || onOpenDowntime) && <div className="flex flex-wrap gap-2">
          {onToggleKiosk && <button type="button" onClick={() => onToggleKiosk()} className="flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-xs font-semibold transition-colors hover:bg-secondary"><Maximize2 className="h-4 w-4" />Modo Foco</button>}
          {onOpenDowntime && <button type="button" onClick={() => onOpenDowntime()} className="flex h-10 items-center gap-2 rounded-lg border border-amber-500/20 bg-amber-500/10 px-3 text-xs font-semibold text-amber-700 transition-colors hover:bg-amber-500/20 dark:text-amber-300"><AlertTriangle className="h-4 w-4" />Registrar Parada</button>}
        </div>}
      </div>
      <div className="lf-reading-modes grid grid-cols-2 gap-2 lg:grid-cols-4" role="radiogroup" aria-label="Modo de leitura">
        {MODES.map(({ value: mode, label, icon, compactIcon }) => {
          const Icon = (compact && compactIcon) || icon;
          return (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={value === mode}
              onClick={() => onChange(mode)}
              className={cn(
                'h-12 px-3 rounded-lg border flex items-center justify-center gap-2 text-sm font-semibold transition-colors cursor-pointer',
                value === mode
                  ? 'bg-primary border-primary text-primary-foreground shadow-sm'
                  : 'bg-secondary/20 border-border text-muted-foreground hover:text-foreground hover:bg-secondary',
              )}
            >
              <Icon className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
