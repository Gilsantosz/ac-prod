import { Badge } from '@/components/ui/badge';

export default function PcpHistoryImageStatus({ summary, loading, failed }) {
  if (failed) return <span className="text-xs text-red-600">Imagens indisponíveis</span>;
  if (loading || !summary) return <span className="text-xs text-muted-foreground">Consultando imagens…</span>;
  const expected = Number(summary.referenced_images);
  const matched = Number(summary.matched_images);
  const saved = Number(summary.saved_images);
  const missing = Number(summary.missing_images);
  const complete = expected > 0 && missing === 0;
  return <div className="min-w-[150px] space-y-1 text-xs" aria-label="Situação das imagens">
    <Badge variant="outline" className={complete ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground'}>
      {complete ? 'Completo' : expected === 0 ? 'Sem referências importadas' : saved ? 'Parcial' : 'Aguardando imagens'}
    </Badge>
    {expected > 0 && <p className="font-semibold">{matched.toLocaleString('pt-BR')} / {expected.toLocaleString('pt-BR')} vinculadas</p>}
    {expected > 0 && <p className="text-muted-foreground">{missing.toLocaleString('pt-BR')} pendente(s) · {Number(summary.pieces_with_images).toLocaleString('pt-BR')} peça(s) com imagem</p>}
    {saved > matched && <p className="text-amber-700">{saved - matched} arquivo(s) sem referência</p>}
    {summary.last_uploaded_at && <p className="text-[10px] text-muted-foreground">Último envio: {new Date(summary.last_uploaded_at).toLocaleString('pt-BR')}</p>}
  </div>;
}
