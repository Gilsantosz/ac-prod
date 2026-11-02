import { Plus, Trash2, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/** Credentials stay in the login form only; never in sessionStorage or the queue. */
export default function CollectionTeamFields({ members, onChange, disabled = false }) {
  const update = (index, field, value) => onChange(members.map((member, i) => i === index ? { ...member, [field]: value } : member));
  return (
    <fieldset disabled={disabled} className="lf-identification-team space-y-3" data-testid="collection-team-fields">
      <legend className="px-1 text-xs font-bold text-foreground">Equipe nesta célula</legend>
      <p className="text-xs text-muted-foreground">Você pode trabalhar sozinho, em dupla ou com mais colaboradores. Todos serão identificados na mesma sessão.</p>
      {members.map((member, index) => (
        <div key={member.key} className="lf-identification-team-member space-y-2 rounded-lg border border-border/60 bg-background/30 p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-2 text-xs font-bold"><Users className="h-4 w-4" />Colaborador {index + 2}</p>
            <Button type="button" variant="ghost" size="sm" aria-label={`Remover colaborador ${index + 2}`} onClick={() => onChange(members.filter((_, i) => i !== index))}>
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
          <Label htmlFor={`team-login-${member.key}`} className="text-xs">Nome/login do colaborador {index + 2}</Label>
          <Input id={`team-login-${member.key}`} value={member.login_name} onChange={e => update(index, 'login_name', e.target.value)} autoComplete="off" maxLength={200} required placeholder="Nome completo ou login cadastrado" />
          <Label htmlFor={`team-registration-${member.key}`} className="text-xs">Matrícula do colaborador {index + 2}</Label>
          <Input id={`team-registration-${member.key}`} type="password" value={member.registration} onChange={e => update(index, 'registration', e.target.value)} autoComplete="one-time-code" maxLength={200} required placeholder="Confirmada pelo próprio colaborador" />
        </div>
      ))}
      <Button type="button" variant="outline" disabled={disabled || members.length >= 19} className="w-full gap-2 text-xs" onClick={() => onChange([...members, { key: crypto.randomUUID(), login_name: '', registration: '' }])}>
        <Plus className="h-4 w-4" />Adicionar colaborador
      </Button>
      <p className="text-[11px] text-muted-foreground">{members.length + 1} pessoa(s). A produção será contabilizada uma vez. Para alterar integrantes depois de entrar, use Trocar operador / equipe.</p>
    </fieldset>
  );
}
