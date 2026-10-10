export default function AlertDiagnosticStatus({ diagnostic }) {
  if (diagnostic.error) return <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">Não foi possível verificar novas ocorrências. Os alertas registrados continuam visíveis; o diagnóstico está desatualizado. {diagnostic.error.message}</p>;
  if (diagnostic.isFetching || diagnostic.accessPending) return <p role="status" className="text-xs text-muted-foreground">Verificando novas ocorrências do setor…</p>;
  if (diagnostic.canDiagnose) return <p role="status" className="text-xs text-muted-foreground">Detecção automática a cada 5 min enquanto o sistema está ativo{diagnostic.dataUpdatedAt ? ` · Último diagnóstico: ${new Date(diagnostic.dataUpdatedAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}` : ''}.</p>;
  return <p className="text-xs text-muted-foreground">Os alertas respeitam suas células autorizadas. O diagnóstico completo é executado pela gestão autorizada.</p>;
}
