import { Building2 } from 'lucide-react';

export default function SectorSelector({ sectors, value, onChange, isAdmin }) {
  return <label className="flex min-h-11 items-center gap-3 rounded-xl border border-border/70 bg-card px-3 py-2 text-sm">
    <Building2 className="h-4 w-4 shrink-0 text-primary" />
    <span className="font-medium">Setor</span>
    <select aria-label="Setor do painel" className="min-w-0 flex-1 rounded-md bg-card py-1 pr-5 font-semibold text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" value={value || ''} onChange={(e) => onChange(e.target.value)}>
      {isAdmin && <option value="all">Visão geral · todos os setores</option>}
      {sectors.map((sector) => <option key={sector.id} value={sector.id}>{sector.name}</option>)}
    </select>
  </label>;
}
