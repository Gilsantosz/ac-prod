import { X } from 'lucide-react';

// Keep the actual native date editor and its ISO value. The resting label is
// formatted independently of the browser's UI locale (including headless CI).
export default function RecordDateInput({value='',onChange,label,empty='dd/mm/aaaa',min,max,clearLabel,className=''}) {
  const display = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split('-').reverse().join('/') : empty;
  return <span className={`records-date-input ${className}`} data-clearable={Boolean(clearLabel && value)}>
    <input type="date" lang="pt-BR" aria-label={label} title={label} value={value} min={min} max={max} onChange={e=>onChange(e.target.value)}/>
    <span className="records-date-display" aria-hidden="true">{display}</span>
    {clearLabel && value && <button type="button" className="records-date-clear" aria-label={clearLabel} title={clearLabel} onClick={()=>onChange('')}><X/></button>}
  </span>;
}
