# Retomada da navegação no celular

## Problema reproduzido

Com sessão válida, abrir `pcp/historico?consulta=16001#arquivos` e reiniciar a
aplicação pela raiz levava a Painéis. O manifesto inicia pela raiz e não havia
restauração da última rota. Uma indisponibilidade transitória na validação de
autenticação também desviava a URL privada para login, cuja recuperação abria a
página padrão.

Os dois cenários falharam no navegador local antes da correção.

## Comportamento

- Guarda a URL interna completa (caminho, consulta e âncora) por projeto e conta.
- Restaura a última página autorizada na inicialização pela raiz ou pela tela
  de login quando a mesma sessão já está validada.
- Links diretos, navegação explícita ao início e histórico do navegador continuam
  prevalecendo. Foco/revalidação não sobrescrevem a navegação recente de outra aba.
- Falha temporária de autenticação mantém a URL e exibe reconexão com tentativa
  automática e botão de nova tentativa; dados privados aguardam validação.
- Logout, `SIGNED_OUT`, sessão inválida, expiração por inatividade e novo login
  limpam o destino. A página padrão da conta é usada após um novo login.
- Permissões atuais são conferidas antes de restaurar; outra conta não herda o
  destino. URLs externas, rotas públicas e credenciais de recuperação não são salvas.
- O redirecionamento legado `/ac-prod/*` conserva consulta e âncora.

O último setor continua usando a persistência existente. Nenhuma migration,
alteração de prazo de sessão ou mudança no backend é necessária. A persistência
é de navegação; não constitui salvamento geral de formulários ou arquivos ainda
não enviados. Na suspensão sem descarte do documento, o DOM existente é mantido.

## Validação local

- 179 testes passaram em oito suítes: navegação, autenticação, permissões,
  isolamento de setor e recuperação/atualização do PWA.
- Cinco testes de navegação no Chromium a 390 × 844: reinício pela raiz sem
  sessionStorage; suspensão/retorno e revalidação mantendo campo e DOM; recarga,
  links, início e Voltar; logout e novo login; falha HTTP 503 seguida de recuperação.
- Cinco regressões de navegação do PCP passaram, incluindo desktop/celular,
  temas claro/escuro e leitor sem permissão de importar.
- Os seis cenários de `tests/e2e/session-navigation.spec.js` passaram novamente
  no build de produção servido em `http://127.0.0.1:4175/`, incluindo o endereço
  legado `/ac-prod/*` com seus parâmetros. O basename `/ac-prod/` foi exercitado
  separadamente pelo servidor de desenvolvimento.
- `npm run lint`, `npm run typecheck` e `npm run build -- --manifest` passaram.
- `npm run check:page-loading`: entrada 751.865 bytes (limite 800.000);
  JavaScript inicial 1.589.938 bytes (limite 1.700.000).
- `wrangler deploy --dry-run` passou com os bindings existentes de `ac-prod2`.
- O build manteve as flags publicadas: consulta paginada e tarefas duráveis
  habilitadas; cache de consulta v3 desabilitado.

Testes usam identidades e respostas sintéticas; o bloqueio de rede impede
operações em dados reais. Suspensão é exercitada pelo ciclo de vida do Chromium
e eventos de retorno. Não houve validação física de bloqueio de tela em um
telefone Android ou iPhone.

As suítes novas entram nos testes unitários e na regressão de navegador já
executados pelo CI. A publicação deve passar pelo fluxo de release existente.

## Referências de comportamento

- [Supabase — onAuthStateChange](https://supabase.com/docs/reference/javascript/auth-onauthstatechange):
  eventos de autenticação podem ocorrer novamente ao recuperar foco; isso não
  representa necessariamente um novo login por credenciais.
- [MDN — Page Visibility API](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API):
  distinguir ocultação/retorno do documento de navegação ou encerramento da sessão.
