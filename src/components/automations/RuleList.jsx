import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Pencil, Bell, FileWarning, Zap } from 'lucide-react';
import { describeRule, ACTION_LABELS } from '@/lib/automationRules';

export default function RuleList({ rules, onToggle, onEdit, busy }) {
  if (!rules.length) {
    return (
      <div className="text-center py-16 text-muted-foreground border border-dashed border-border rounded-2xl">
        Nenhuma regra criada. Crie uma regra acima para automatizar alertas e ocorrências.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {rules.map((rule) => (
        <Card key={rule.id} className="p-4 flex flex-wrap items-center gap-4">
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${rule.active ? 'bg-accent text-accent-foreground' : 'bg-secondary text-muted-foreground'}`}>
            {rule.action === 'alert' ? <Bell className="w-5 h-5" /> : <FileWarning className="w-5 h-5" />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="font-medium truncate">{rule.name}</p>
              <Badge variant="outline" className="gap-1"><Zap className="w-3 h-3" /> {ACTION_LABELS[rule.action]}</Badge>
              {rule.cell && <Badge variant="secondary">{rule.cell}</Badge>}
            </div>
            <p className="text-sm text-muted-foreground mt-0.5">Quando {describeRule(rule)}</p>
          </div>
          <div className="flex flex-wrap gap-2"><Button size="sm" variant="ghost" disabled={busy} onClick={()=>onEdit(rule)}><Pencil className="mr-1 h-4 w-4"/>Editar</Button><Button size="sm" variant={rule.active?'outline':'default'} disabled={busy} onClick={()=>onToggle(rule)} aria-label={`${rule.active?'Pausar':'Ativar'} ${rule.name}`}>{rule.active?'Pausar':'Ativar'}</Button></div>
        </Card>
      ))}
    </div>
  );
}