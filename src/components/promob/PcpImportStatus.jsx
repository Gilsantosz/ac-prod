import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { usePcpImportSession } from '@/hooks/usePcpImportSession';
import { useAuth } from '@/lib/AuthContext';
import { canUserViewRoute } from '@/config/appRoutes';
import { notifyPcpImportComplete } from '@/lib/pcpImportNotifications';

export default function PcpImportStatus() {
  const { user } = useAuth();
  if (!user?.id || !canUserViewRoute(user, '/pcp')) return null;
  return <ImportStatusContent />;
}
function ImportStatusContent() {
  const { state } = usePcpImportSession();
  const imageUpload = usePcpImportSession({ imagesOnly: true });
  useEffect(() => { notifyPcpImportComplete(state.lastCompletion); }, [state.lastCompletion]);
  useEffect(() => { notifyPcpImportComplete(imageUpload.state.lastCompletion); }, [imageUpload.state.lastCompletion]);
  const active = [state,imageUpload.state].filter(task=>task.loading || ['running','paused','failed'].includes(task.status));
  if (!active.length) return null;
  return <>{active.map((task,index)=>{const p=task.importProgress;return <aside key={index} aria-label="Importação PCP em andamento" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-emerald-600/25 bg-emerald-500/5 px-4 py-3 text-xs">
    <span><strong>{task.loading ? 'Lendo arquivos do PCP em segundo plano' : task.importing ? 'Carregamento PCP em segundo plano' : 'Carregamento PCP aguardando retomada'}</strong>
      {!task.loading && <> · {p.currentFileName} · {p.phase==='images' ? `${p.imagesProcessed || 0} / ${p.imagesTotal || 0} imagens` : `${p.processed} / ${p.total} peças`}</>}</span>
    <Link to="/pcp" className="font-semibold underline underline-offset-2">{task.loading || task.importing ? 'Acompanhar carregamento' : 'Ver carregamento e retomar'}</Link>
  </aside>;})}</>;
}
