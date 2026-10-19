import { PackageCheck } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { normalizeSystemRole } from '@/lib/roleProfiles';

export default function ExternalPackagingPermissionPanel({ role, permissions, onChange, disabled = false }) {
  const operational = role && ['operator', 'supervisor', 'quality_manager', 'manager', 'admin'].includes(normalizeSystemRole(role));
  return <fieldset className="space-y-3 rounded-2xl border border-border p-4" disabled={disabled}>
    <legend className="flex items-center gap-2 px-1 text-sm font-semibold"><PackageCheck className="h-4 w-4" />Conciliação de embalagem por CSV</legend>
    <label className="flex items-start gap-3 text-sm">
      <Checkbox disabled={disabled || operational} checked={operational || permissions?.manage_external_packaging === true}
        onCheckedChange={checked => onChange({ ...permissions, manage_external_packaging: checked === true })}
        aria-label="Conciliar faltantes, confirmar baixas externas e gerar reposições por CSV" />
      <span>Conciliar faltantes, confirmar baixas externas e gerar reposições por CSV</span>
    </label>
    <p className="text-xs text-muted-foreground">{operational ? 'Disponível automaticamente para este perfil operacional: carregar, revisar e aplicar o CSV de faltantes nos setores autorizados. Não exige liberação individual.' : 'Aplica-se somente aos setores autorizados. Perfis operacionais já possuem esse acesso; para visualizadores e auditores, esta opção concede a conciliação explicitamente.'}</p>
  </fieldset>;
}
