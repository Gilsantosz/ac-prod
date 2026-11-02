import { useLocation } from 'react-router-dom';
import { base44 } from '@/lib/localDb';
import { useQuery } from '@tanstack/react-query';
import AuthRecoveryLayout from '@/components/auth/AuthRecoveryLayout';


export default function PageNotFound({}) {
    const location = useLocation();
    const pageName = location.pathname.substring(1);

    const { data: authData, isFetched } = useQuery({
        queryKey: ['user'],
        queryFn: async () => {
            try {
                const user = await base44.auth.me();
                return { user, isAuthenticated: true };
            } catch (error) {
                return { user: null, isAuthenticated: false };
            }
        }
    });
    
    return (
        <AuthRecoveryLayout>
            <div className="w-full">
                <div className="text-center space-y-6">
                    {/* 404 Error Code */}
                    <div className="space-y-2">
                        <div className="lf-auth-not-found-code" aria-hidden="true">404</div>
                    </div>
                    
                    {/* Main Message */}
                    <div className="space-y-3">
                        <h1>
                            Página Não Encontrada
                        </h1>
                        <p className="lf-auth-not-found-copy">
                            A página <span className="font-medium">"{pageName}"</span> não pôde ser encontrada nesta aplicação.
                        </p>
                    </div>
                    
                    {/* Admin Note */}
                    {isFetched && authData.isAuthenticated && authData.user?.role === 'admin' && (
                        <div className="lf-auth-admin-note mt-8">
                            <div className="flex items-start space-x-3">
                                <div className="flex-shrink-0 w-5 h-5 rounded-full bg-orange-100 flex items-center justify-center mt-0.5">
                                    <div className="w-2 h-2 rounded-full bg-orange-400"></div>
                                </div>
                                <div className="text-left space-y-1">
                                    <p className="text-sm font-medium">Nota do Administrador</p>
                                    <p className="text-sm leading-relaxed">
                                        Confira o endereço acessado ou retorne ao início para continuar.
                                    </p>
                                </div>
                            </div>
                        </div>
                    )}
                    
                    {/* Action Button */}
                    <div className="pt-6">
                        <button 
                            onClick={() => window.location.replace(import.meta.env.BASE_URL || '/ac-prod/')}
                            className="lf-auth-primary inline-flex items-center px-4 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                        >
                            <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
                            </svg>
                            Voltar ao Início
                        </button>
                    </div>
                </div>
            </div>
        </AuthRecoveryLayout>
    )
}
