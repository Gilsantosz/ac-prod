import { Moon, Sun } from 'lucide-react';
import { useTheme } from '@/hooks/useTheme';
import LeoLogo from '@/components/ui/LeoLogo';
import '@/styles/auth-recovery.css';

export default function AuthRecoveryLayout({ children }) {
  const [theme, setTheme] = useTheme();
  return <div className="leoflow-login lf-auth-recovery" data-theme={theme}>
    <div className="lf-login-art" aria-hidden="true"><img className="lf-login-art-image" src={`${import.meta.env.BASE_URL}brand/leoflow-wood-hero.jpg`} alt="" /></div>
    <header className="lf-login-header">
      <div className="lf-login-brand"><div className="lf-login-brandmark"><LeoLogo size="lg" /><span>Flow</span></div><span className="lf-login-brand-caption">Apoio operacional ao ERP</span></div>
      <div className="lf-login-theme" role="group" aria-label="Aparência"><button type="button" aria-label="Ativar modo claro" aria-pressed={theme === 'light'} onClick={() => setTheme('light')}><Sun className="h-4 w-4" /></button><button type="button" aria-label="Ativar modo escuro" aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}><Moon className="h-4 w-4" /></button></div>
    </header>
    <main className="lf-auth-main">
      <section className="lf-auth-hero" aria-label="Leo Flow"><div className="lf-login-eyebrow">Leo Sob Medidas · Gestão da produção</div><h2>Na Leo,<br />cada <span>etapa conta.</span></h2><p>Mais visibilidade e controle da produção, em apoio ao ERP.</p></section>
      <section className="lf-auth-card">{children}</section>
    </main>
    <footer className="lf-login-footer">Leo Flow · Conectando pessoas, processos e produção.</footer>
  </div>;
}
