import { Search } from 'lucide-react';
import { Input } from '@/components/ui/input';

export default function ReplacementSearch({ mode, onModeChange, value, onChange }) {
  return <div className="flex w-full flex-col gap-2 sm:flex-row">
    <select aria-label="Pesquisar reposição por" value={mode} onChange={event => onModeChange(event.target.value)} className="h-11 rounded-xl border border-input bg-background px-3 text-sm">
      <option value="all">Todos os campos</option><option value="lot">Lote</option><option value="order">Pedido</option>
      <option value="name">Nome da peça</option><option value="barcode">Código de rastreabilidade</option><option value="machining">Código de usinagem</option>
    </select>
    <div className="relative min-w-0 flex-1"><Search className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
      <Input aria-label="Busca de peças para reposição" value={value} onChange={event => onChange(event.target.value)} placeholder="Digite nome, lote, pedido ou código da peça" className="h-11 rounded-xl pl-9" maxLength={80} />
    </div>
  </div>;
}
