import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Input } from '@/components/ui/input';

const key = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

/** Supervisor do turno: lista os usuários responsáveis cadastrados no setor e
 * aceita qualquer nome digitado quando for preciso. */
export default function SupervisorPicker({ value, options = [], onChange, ariaLabel, className, placeholder, listId, disabled }) {
  const generated = useId();
  const id = listId || `supervisor-options-${generated}`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const typed = key(value);
  const exact = options.some((name) => key(name) === typed);
  // Ao abrir sem digitar (ou com um nome já escolhido), mostra todos.
  const shown = !typed || exact ? options : options.filter((name) => key(name).includes(typed));
  const choose = (name) => { onChange(name); setOpen(false); setActive(-1); };
  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); setActive((index) => Math.min(shown.length - 1, index + 1)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive((index) => Math.max(0, index - 1)); }
    else if (event.key === 'Enter' && open && shown[active]) { event.preventDefault(); choose(shown[active]); }
    else if (event.key === 'Escape') setOpen(false);
  };
  return <span className="supervisor-picker relative block">
    <Input className={className} role="combobox" aria-label={ariaLabel} aria-autocomplete="list" aria-expanded={open && shown.length > 0} aria-controls={id}
      aria-activedescendant={open && shown[active] ? `${id}-${active}` : undefined} value={value} disabled={disabled} maxLength={120} placeholder={placeholder}
      onChange={(event) => { onChange(event.target.value); setOpen(true); setActive(-1); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 120)} onKeyDown={onKeyDown} />
    {options.length > 0 && <button type="button" tabIndex={-1} aria-label={`Mostrar responsáveis cadastrados · ${ariaLabel}`} disabled={disabled}
      className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-muted" onMouseDown={(event) => { event.preventDefault(); setOpen((current) => !current); }}><ChevronDown className="size-4" aria-hidden="true" /></button>}
    <ul id={id} role="listbox" aria-label={`Responsáveis cadastrados · ${ariaLabel}`} hidden={!open || !shown.length}
      className="absolute left-0 right-0 z-30 mt-1 max-h-56 overflow-y-auto rounded-lg border border-border bg-popover p-1 text-sm shadow-md">
      {options.map((name) => { const index = shown.indexOf(name); return <li key={name} id={index >= 0 ? `${id}-${index}` : undefined} role="option" aria-selected={key(name) === typed} hidden={index < 0}
        className={'cursor-pointer rounded px-2 py-1.5 ' + (index === active ? 'bg-muted' : 'hover:bg-muted')} onMouseDown={(event) => { event.preventDefault(); choose(name); }}>{name}</li>; })}
    </ul>
  </span>;
}
