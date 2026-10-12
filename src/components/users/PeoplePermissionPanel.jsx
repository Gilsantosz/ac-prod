import { EXPLICIT_PEOPLE_PERMISSIONS, permissionLabels } from '@/config/appRoutes';
import { ShieldCheck } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';

/** Purpose-specific authority never follows the technical administrator role. */
export default function PeoplePermissionPanel({ permissions, onChange, disabled = false }) {
  return <fieldset className="space-y-3 rounded-2xl border border-border p-4" disabled={disabled}>
    <legend className="flex items-center gap-2 px-1 text-sm font-semibold"><ShieldCheck className="h-4 w-4" />Autorizações de pessoas e capacidade</legend>
    <p className="text-xs text-muted-foreground">Atribua somente a quem tem essa responsabilidade. O perfil Administrador não concede estas autorizações automaticamente.</p>
    {EXPLICIT_PEOPLE_PERMISSIONS.map(key => <label key={key} className="flex items-start gap-3 text-sm">
      <Checkbox disabled={disabled} checked={permissions?.[key] === true} onCheckedChange={checked => onChange({ ...permissions, [key]: checked === true })} aria-label={permissionLabels[key]} />
      <span>{permissionLabels[key]}</span>
    </label>)}
  </fieldset>;
}
