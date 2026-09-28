import { Users } from 'lucide-react';

export default function CollectionTeamBanner({ team, operator, cellName, machineName }) {
  if (!team?.members?.length) return null;
  return (
    <section aria-label="Equipe de produção registrada" className="rounded-xl border border-emerald-500/30 bg-card px-4 py-3 text-foreground" data-testid="collection-team-banner">
      <p className="flex flex-wrap items-center gap-2 text-sm font-bold"><Users className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
        {team.members.length === 2 ? 'Dupla' : 'Equipe'} registrada · {team.members.length} colaboradores
      </p>
      <p className="mt-1 break-words text-sm">{team.members.map(member => member.name).join(' + ')}</p>
      <p className="mt-1 text-xs text-muted-foreground">{cellName || 'Selecione a célula comum'} · {machineName || 'Selecione a máquina comum'} · Responsável pelo apontamento: {operator}</p>
      <p className="mt-1 text-[11px] text-muted-foreground">Esta composição acompanha as coletas e baixas por volume desta sessão, inclusive os reenvios. Para mudar integrantes, encerre a sessão e entre com a nova equipe.</p>
    </section>
  );
}
