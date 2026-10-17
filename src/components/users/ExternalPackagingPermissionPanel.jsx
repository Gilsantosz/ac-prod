import { PackageCheck } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';

export default function ExternalPackagingPermissionPanel({ permissions, onChange, disabled = false }) {
  return <fieldset className="space-y-3 rounded-2xl border border-border p-4" disabled={disabled}>
    <legend className="flex items-center gap-2 px-1 text-sm font-semibold"><PackageCheck className="h-4 w-4" />Conciliação de embalagem por CSV</legend>
    <label className="flex items-start gap-3 text-sm">
      <Checkbox disabled={disabled} checked={permissions?.manage_external_packaging === true}
        onCheckedChange={checked => onChange({ ...permissions, manage_external_packaging: checked === true })}
        aria-label="Conciliar faltantes, confirmar baixas externas e gerar reposições por CSV" />
      <span>Conciliar faltantes, confirmar baixas externas e gerar reposições por CSV</span>
    </label>
    <p className="text-xs text-muted-foreground">Aplica-se somente aos setores autorizados. A permissão de consultar lotes não permite confirmar esta conciliação. Administradores também podem gerenciá-la.</p>
  </fieldset>;
}
