import { Label } from '@/components/ui/label';

export default function DefaultPageSelect({ id, pages, value, onChange, disabled }) {
  return (
    <div className="space-y-2 rounded-xl border border-border/60 p-4">
      <Label htmlFor={id} className="text-sm font-semibold">Página inicial após o login</Label>
      <select
        id={id}
        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        aria-describedby={`${id}-help`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled || pages.length === 0}
      >
        <option value="">Automática</option>
        {pages.map(({ path, label }) => <option key={path} value={path}>{label}</option>)}
      </select>
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        {pages.length
          ? 'A lista mostra as páginas com visualização liberada para esta conta.'
          : 'Libere a visualização de uma página para escolher a abertura.'}
      </p>
    </div>
  );
}
