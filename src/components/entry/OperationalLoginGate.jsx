import { useState, useMemo } from 'react';
import { LogIn, User, ShieldAlert, Shield, ScanLine, Barcode, QrCode, Radio, Wifi, Users, BadgeCheck } from 'lucide-react';
import { ReferencePage, ReferencePageHeader, ReferencePanel } from '@/components/design/ReferencePage';
import '@/styles/operations-reference.css';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useOperatorSession } from '@/hooks/useOperatorSession';
import { useAuth } from '@/lib/AuthContext';
import CollectionTeamFields from '@/components/entry/CollectionTeamFields';

/**
 * OperationalLoginGate
 * 
 * Design ultra-compacto e responsivo para caber 100% dos elementos
 * (Cabeçalho, Painel de Guias, Formulário e Rodapé de Sincronização)
 * em uma única tela sem necessidade de rolagem vertical.
 */
export default function OperationalLoginGate({ 
  children,
  pageTitle = "Coleta / Bipagem",
  eyebrow = "Coleta / Bipagem",
  pageSubtitle = "ESTAÇÃO DE CONTROLE OPERACIONAL",
  pageDescription = "Identificação do operador para início do turno de produção.",
  icon: IconComponent = ScanLine,
  sessionPurpose = 'production',
  requireConfirmedPurpose = false,
  allowTeam = false,
  submitLabel = 'Entrar na Produção',
  accessTitle = 'Acesso à Produção',
  accessDescription = 'Informe seus dados de identificação para iniciar o trabalho nesta estação.',
}) {
  const { isLoggedIn, session, loading, error, login } = useOperatorSession({ purpose: sessionPurpose });
  const { user } = useAuth();
  const [name, setName] = useState('');
  const [teammates, setTeammates] = useState([]);
  const [registration, setRegistration] = useState('');
  // Diz ao operador o que falta em vez de deixar o botão desabilitado sem motivo.
  const missingHint = !name.trim() && !registration.trim() ? 'Informe nome e matrícula, ou passe o crachá no leitor.'
    : !name.trim() ? 'Falta informar o nome ou login.'
      : !registration.trim() ? 'Falta informar a matrícula.'
        : teammates.some(member => !member.login_name.trim() || !member.registration.trim()) ? 'Complete nome e matrícula de cada colaborador ou remova os vazios.'
          : '';
  const [badgeMode, setBadgeMode] = useState('barcode');

  // Nome do usuário logado no sistema (Supabase Profile/Auth)
  const systemUserName = useMemo(() => {
    return (
      user?.user_metadata?.full_name || 
      user?.user_metadata?.name || 
      user?.name || 
      user?.email?.split('@')[0] || 
      'Usuário Conectado'
    );
  }, [user]);

  // Formata o horário atual de sincronização no padrão: "Hoje, HH:mm"
  const syncTimeText = useMemo(() => {
    const now = new Date();
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    return `Hoje, ${hours}:${minutes}`;
  }, []);

  if (isLoggedIn && (!requireConfirmedPurpose || session?.purpose === sessionPurpose)) return children;

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      if (allowTeam && sessionPurpose === 'production' && teammates.length) await login(name, registration, teammates);
      else await login(name, registration);
      setRegistration('');
      setTeammates([]);
    } catch {
      // Erro tratado no hook
    }
  };

  const PageIcon = IconComponent || ScanLine;

  return <ReferencePage className="lf-operator-identification" data-reference-page="operator-identification">
    <ReferencePageHeader eyebrow={eyebrow} title={pageTitle} description={pageSubtitle} icon={PageIcon}
      actions={<><div className="lf-identification-status"><span className="lf-identification-dot" /><div><strong>Usuário autenticado</strong><span>{systemUserName}</span></div></div><div className="lf-identification-status"><Wifi className="h-5 w-5 text-emerald-500" /><div><strong>Identificação da estação</strong><span>{syncTimeText}</span></div></div></>} />
    <div className="lf-identification-workspace">
      <form onSubmit={handleSubmit} className="lf-identification-form">
        <ReferencePanel title="Identificação do operador" description="Preencha os dados abaixo ou utilize seu crachá para identificação." icon={BadgeCheck}>
          <div className="lf-identification-fields">
            <div><Label htmlFor="op-name">Nome/Login do operador</Label><div className="relative"><User className="lf-identification-input-icon" /><Input id="op-name" value={name} onChange={event => setName(event.target.value)} placeholder="Digite o nome ou login" required autoComplete="off" spellCheck={false} autoCapitalize="none" autoFocus className="pl-9" /></div></div>
            <div><Label htmlFor="op-reg">Matrícula</Label><div className="relative"><BadgeCheck className="lf-identification-input-icon" /><Input id="op-reg" type="password" value={registration} onChange={event => setRegistration(event.target.value)} placeholder={badgeMode === 'barcode' ? 'Digite ou leia a matrícula' : badgeMode === 'qr' ? 'Leia o QR Code no leitor' : 'Aproxime o crachá do leitor'} required autoComplete="one-time-code" className="pl-9" /></div></div>
          </div>
        </ReferencePanel>
        {allowTeam && sessionPurpose === 'production' && <ReferencePanel title="Equipe (opcional)" description="Adicione os colaboradores que participarão da coleta." icon={Users}><CollectionTeamFields members={teammates} onChange={setTeammates} disabled={loading} /></ReferencePanel>}
        {error && <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/5 p-3 text-sm text-destructive"><ShieldAlert className="h-4 w-4 shrink-0" />{error}</div>}
        <Button type="submit" disabled={loading || Boolean(missingHint)} aria-describedby={missingHint ? 'operational-login-missing' : undefined} className="lf-identification-submit">
          {loading ? <span className="flex items-center gap-2"><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />Autenticando...</span> : <><LogIn className="h-4 w-4" /><span>{sessionPurpose === 'production' ? teammates.length ? `Iniciar com ${teammates.length + 1} colaboradores` : submitLabel : submitLabel}</span></>}
        </Button>
        {missingHint && !loading && <p id="operational-login-missing" className="-mt-1 text-center text-xs text-muted-foreground">{missingHint}</p>}
      </form>
      <ReferencePanel title="Identificação via crachá" description="Utilize um dos meios de identificação para preencher os dados automaticamente pelo leitor." icon={ScanLine} className="lf-identification-badges">
        <fieldset className="space-y-3"><legend className="sr-only">Meio de identificação</legend>{[
          ['barcode', Barcode, 'Código de barras', 'Aproxime o código de barras do seu crachá.'],
          ['qr', QrCode, 'QR Code', 'Leia o QR Code do crachá com o leitor compatível.'],
          ['rfid', Radio, 'RFID', 'Aproxime o crachá RFID do leitor.'],
        ].map(([value, Icon, label, hint]) => <label key={value} className="lf-identification-method" data-selected={badgeMode === value}><span className="lf-identification-method-icon" data-mode={value}><Icon /></span><span className="min-w-0 flex-1"><strong>{label}</strong><small>{hint}</small></span><input type="radio" name="operator-badge-mode" value={value} checked={badgeMode === value} onChange={() => { setBadgeMode(value); document.getElementById('op-reg')?.focus(); }} /></label>)}</fieldset>
        <p className="mt-4 text-xs leading-relaxed text-muted-foreground">O leitor precisa estar conectado e configurado para entrada de texto. Você também pode preencher nome e matrícula manualmente.</p>
      </ReferencePanel>
    </div>
    <details className="lf-identification-help"><summary><Shield className="h-4 w-4" /><h2 className="font-semibold">{accessTitle}</h2></summary><div><p>{accessDescription}</p><p>{pageDescription}</p><p>Ao iniciar o turno, você será responsável pelas movimentações registradas nesta estação.</p><p>Mantenha seu crachá em boas condições para garantir uma leitura rápida e precisa.</p></div></details>
  </ReferencePage>;
}
