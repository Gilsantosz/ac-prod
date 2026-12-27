import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Box, Drill, Eye, EyeOff, Hammer, Loader2, Lock, Mail, Moon, PanelTop, Scissors, ShieldAlert, Sun } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { getDefaultLandingPage } from '@/config/appRoutes';
import { readSessionNavigation } from '@/lib/sessionNavigation';
import { useTheme } from '@/hooks/useTheme';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import LeoLogo from '@/components/ui/LeoLogo';
import ForgotPasswordModal from '@/components/auth/ForgotPasswordModal';

const REMEMBERED_EMAIL_KEY = 'leoflow:remembered-login-email';
const PRODUCTION_STAGES = [
  { icon: PanelTop, title: 'Corte', description: 'Planos e aproveitamento' },
  { icon: PanelTop, title: 'Bordo', description: 'Aplicação e acabamento' },
  { icon: Scissors, title: 'Furação', description: 'Programação e conferência' },
  { icon: Drill, title: 'Usinagem', description: 'Programas e execução' },
  { icon: Hammer, title: 'Marcenaria', description: 'Montagem e conferência' },
  { icon: Box, title: 'Embalagem', description: 'Separação e expedição' },
];

function rememberedEmail() {
  try { return localStorage.getItem(REMEMBERED_EMAIL_KEY) || ''; } catch { return ''; }
}

export default function Login() {
  const { login, user, authError, isAuthenticated, isLoadingAuth } = useAuth();
  const navigate = useNavigate();
  const [theme, setTheme] = useTheme();
  const [email, setEmail] = useState(rememberedEmail);
  const [remember, setRemember] = useState(() => Boolean(rememberedEmail()));
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  useEffect(() => {
    // Finish entry when a valid session recovers after a transient failure.
    if (!loading && user && isAuthenticated && !isLoadingAuth && !authError) {
      navigate(readSessionNavigation(user) ?? getDefaultLandingPage(user) ?? '/', { replace: true });
    }
  }, [loading, user, isAuthenticated, isLoadingAuth, authError, navigate]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      const profile = await login(email, password);
      try {
        if (remember) localStorage.setItem(REMEMBERED_EMAIL_KEY, email.trim());
        else localStorage.removeItem(REMEMBERED_EMAIL_KEY);
      } catch { /* Sign-in does not depend on browser preference storage. */ }
      navigate(getDefaultLandingPage(profile) ?? '/', { replace: true });
    } catch (err) {
      setError(err?.message || 'Falha ao entrar. Verifique suas credenciais.');
      setLoading(false);
    }
  };

  const toggleRemember = (event) => {
    setRemember(event.target.checked);
    if (!event.target.checked) {
      try { localStorage.removeItem(REMEMBERED_EMAIL_KEY); } catch { /* noop */ }
    }
  };

  return (
    <div className="leoflow-login" data-theme={theme}>
      <div className="lf-login-art" aria-hidden="true">
        <img className="lf-login-art-image" src={`${import.meta.env.BASE_URL}brand/leoflow-wood-hero.jpg`} alt="" />
      </div>
      <header className="lf-login-header">
        <div className="lf-login-brand">
          <div className="lf-login-brandmark"><LeoLogo size="lg" /><span>Flow</span></div>
          <span className="lf-login-brand-caption">Apoio operacional ao ERP</span>
        </div>
        <div className="lf-login-utilities">
          <div className="lf-login-theme" role="group" aria-label="Aparência">
            <button type="button" aria-label="Ativar modo claro" aria-pressed={theme === 'light'} onClick={() => setTheme('light')}><Sun className="h-4 w-4" /></button>
            <button type="button" aria-label="Ativar modo escuro" aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}><Moon className="h-4 w-4" /></button>
          </div>
          <button type="button" className="lf-login-help" aria-expanded={showHelp} aria-controls="login-help" onClick={() => setShowHelp(value => !value)}>Precisa de ajuda?</button>
        </div>
      </header>
      <main className="lf-login-main">
        {showHelp && <p id="login-help" className="lf-login-help-panel">Entre com o e-mail cadastrado e sua senha. Para recuperar a senha, use “Esqueceu a senha?”. Se ainda não tem acesso, procure o administrador do seu setor.</p>}
        <section className="lf-login-hero" aria-labelledby="login-title">
          <div className="lf-login-eyebrow">Leo Sob Medidas · Gestão da produção</div>
          <h1 id="login-title">Na Leo,<br />cada <span>etapa conta.</span></h1>
          <p>Mais visibilidade e controle da produção,<br className="hidden sm:block" /> em apoio ao ERP.</p>
        </section>
        <section className="lf-login-access" aria-labelledby="login-access-title">
          <h2 id="login-access-title">Acesse seu espaço de produção</h2>
          <p>Entre para acompanhar a operação.</p>
          <form onSubmit={handleSubmit} className="lf-login-form" autoComplete="off">
            <div className="lf-login-field">
              <Label htmlFor="user-email-input">E-mail Corporativo</Label>
              <div className="lf-login-input">
                <Mail aria-hidden="true" />
                <Input id="user-email-input" name="user_email_identity" type="email" value={email} onChange={event => setEmail(event.target.value)} required placeholder="seu.email@empresa.com" autoComplete="off" aria-autocomplete="none" data-lpignore="true" data-1password-ignore="true" />
              </div>
            </div>
            <div className="lf-login-field">
              <Label htmlFor="user-password-input">Senha</Label>
              <div className="lf-login-input">
                <Lock aria-hidden="true" />
                <Input id="user-password-input" name="user_login_secret" type={passwordVisible ? 'text' : 'password'} value={password} onChange={event => setPassword(event.target.value)} required placeholder="••••••••" autoComplete="off" aria-autocomplete="none" data-lpignore="true" data-1password-ignore="true" />
                <button type="button" className="lf-login-password-toggle" aria-label={passwordVisible ? 'Ocultar senha' : 'Mostrar senha'} aria-pressed={passwordVisible} onClick={() => setPasswordVisible(value => !value)}>{passwordVisible ? <EyeOff className="h-[18px] w-[18px]" /> : <Eye className="h-[18px] w-[18px]" />}</button>
              </div>
            </div>
            <button id="login-submit-btn" type="submit" disabled={loading} className="lf-login-submit" aria-busy={loading}>
              {loading ? <><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /><span>Entrando…</span></> : <><span>Entrar no Leo Flow</span><ArrowRight aria-hidden="true" className="h-5 w-5" /></>}
            </button>
            <div className="lf-login-options">
              <label className="lf-login-remember"><input type="checkbox" checked={remember} onChange={toggleRemember} /><span>Lembrar meu e-mail</span></label>
              <button type="button" onClick={() => setShowForgotModal(true)} className="lf-login-reset">Esqueceu a senha?</button>
            </div>
            {(error || authError?.message) && <div className="lf-login-error" role="alert" aria-live="assertive"><ShieldAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" /><span>{error || authError?.message}</span></div>}
          </form>
        </section>
        <ol className="lf-login-stages" aria-label="Etapas da produção">
          {PRODUCTION_STAGES.map(({ icon: Icon, title, description }) => <li key={title} className="lf-login-stage"><span><Icon aria-hidden="true" /></span><h3>{title}</h3><p>{description}</p></li>)}
        </ol>
      </main>
      <footer className="lf-login-footer">LeoFlow · Apoio operacional à produção</footer>
      <ForgotPasswordModal open={showForgotModal} onOpenChange={setShowForgotModal} />
    </div>
  );
}
