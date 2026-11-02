import { useState } from 'react';
import { base44 } from '@/lib/localDb';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Loader2 } from 'lucide-react';
import AuthRecoveryLayout from '@/components/auth/AuthRecoveryLayout';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await base44.auth.resetPasswordRequest(email);
      setSent(true);
    } catch (err) {
      setError(err?.message || 'Não foi possível enviar o link. Tente novamente em alguns minutos.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthRecoveryLayout>
        <header><h1>Recuperar senha</h1><p>Informe seu e-mail para receber o link de recuperação da sua conta.</p></header>
        {sent ? (
          <p className="lf-auth-success text-center text-sm" role="status">
            Se este e-mail estiver cadastrado, você receberá um link para redefinir sua senha.
          </p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">E-mail</Label>
              <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
            {error && (
              <p className="text-sm text-destructive" role="alert">{error}</p>
            )}
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Enviar link'}
            </Button>
          </form>
        )}
        <p className="text-center text-sm mt-6">
          <Link to="/login" className="lf-auth-link">Voltar ao login</Link>
        </p>
    </AuthRecoveryLayout>
  );
}
