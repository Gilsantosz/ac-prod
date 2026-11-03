# Navegação permanente entre importação e Histórico do PCP

A navegação `Seções do PCP` era renderizada somente quando a seção ativa não era Histórico. Ao abrir o Histórico, as duas opções de troca desapareciam.

A condição externa foi removida. A mesma navegação, com as mesmas classes, ícones, handlers e identificação `aria-current`, permanece visível nas duas seções. O filtro de opções autorizadas continua intacto: quem tem acesso somente para consulta vê Histórico e não recebe a ação de importar.

A alteração preserva `/pcp`, `/pcp?tab=history`, `/pcp/historico`, seus aliases, a ausência do atalho do Histórico na barra lateral e as permissões existentes. Não altera importações, banco de dados ou registros produtivos.

Validação focal: testes unitários de Histórico e retomada, mais navegação de ida e volta nos três endereços, em desktop/celular e claro/escuro, e um perfil sem permissão de importação. Os cenários usam APIs interceptadas, sem gravações em produção. A publicação segue os gates oficiais do SHA exato.
