# Validação de atualização do PWA e recuperação Realtime

Validação local em 20/10/2026, no repositório `Gilsantosz/ac-prod`, branch
`codex/responsive-page-loading`, a partir de `c7ef5799e79333256f80e4954efcca354ee6bf88`
com as alterações de interatividade ainda não publicadas.
Ambiente: macOS, Node `v24.13.1`, Chromium headless `149.0.7827.55`.

## Comportamento verificado

- A primeira assinatura Realtime não dispara uma segunda leitura das consultas
  que acabaram de carregar. Reconexão, volta da rede/foco e recuperação periódica
  continuam habilitadas; eventos simultâneos usam o invalidator compartilhado.
- Uma atualização do PWA encontrada com uma página montada permanece em espera.
  Não há reload automático de consulta, PCP, reposição, coleta ou formulários.
- O worker anterior mantém seus chunks enquanto há páginas daquele release
  abertas. A nova instalação não apaga os chunks necessários às rotas lazy antigas.
- HTML novo e seus módulos podem carregar pela rede sob o worker anterior,
  enquanto uma outra aba continua usando o release anterior.
- A ativação natural acontece após fechar os clientes anteriores. A limpeza de
  chunks obsoletos ocorre na ativação, não na descoberta da atualização.
- A recuperação independente de inicialização continua funcionando para raiz
  vazia e falha. Revalida a montagem após operações assíncronas e observa a
  conclusão da instalação. O pedido de takeover é identificado e só é aceito
  quando não há outra aba dentro do escopo que possa usar o worker anterior.
- Navegação por rede lenta mantém o fallback com prazo de quatro segundos;
  navegação e módulos do release disponível continuam funcionando offline.

## Reprodução

Execute a partir da raiz do repositório, com as dependências já instaladas:

```sh
npx vitest run src/lib/pwaBootRecovery.test.js src/lib/pwaServiceWorker.test.js src/lib/productionRealtimePolicy.test.js src/hooks/__tests__/useProductionRealtimeSyncRoute.test.jsx src/hooks/__tests__/collectionQueryInvalidation.test.js --maxWorkers=2
npx eslint public/registerSW.js src/lib/pwaUpdates.js src/sw.js src/lib/pwaBootRecovery.test.js src/lib/pwaServiceWorker.test.js src/lib/productionRealtimePolicy.js src/lib/productionRealtimePolicy.test.js tests/e2e/pwa-release-lifecycle.mjs --quiet
npx vite build --outDir /private/tmp/leoflow-pwa-responsive-build --emptyOutDir
node tests/e2e/pwa-release-lifecycle.mjs --build-dir /private/tmp/leoflow-pwa-responsive-build
```

O último comando exige Chromium do Playwright disponível e permissão para
escutar em `127.0.0.1`. Só aceita uma pasta local de build. Cria um perfil novo,
um servidor temporário em porta aleatória de loopback e bloqueia requisições
fora daquela origem. Não usa sessão do operador, credenciais, Supabase ou dados
de produção. Sem `--build-dir`, lê `dist/sw.js`.

O harness executa o worker **compilado pelo projeto**, substituindo apenas seu
manifesto de precache por uma fixture pequena com três releases artificiais.
Usa os arquivos atuais `public/registerSW.js` e `src/lib/pwaUpdates.js`.
O manifesto completo compilado é contado para evidência, mas o app completo
não é executado por esse harness.

## Resultado observado

- 76 testes passaram em cinco arquivos: boot 34, worker 20, política Realtime 13,
  hook de rota 3 e invalidation/coalescência 6.
- ESLint dos arquivos alterados passou; `git diff --check` passou.
- Vite 6.4.3 compilou o PWA em `injectManifest`: 235 entradas de precache,
  incluindo 213 arquivos JS. O worker final contém uma única chamada a
  `skipWaiting()`, no caminho condicionado de recuperação.
- Chromium headless verificou os sete cenários do harness:
  estado de seleção preservado; chunk antigo acessível após desaparecer do
  servidor; HTML/módulo novos coexistindo com worker antigo; segunda aba falha
  sem takeover; ativação ao fechar/reabrir; navegação lenta/offline; e boot vazio
  recuperado com exatamente um reload.
- Na execução local final, o shell apareceu em aproximadamente 4,08 s quando a
  resposta do servidor foi artificialmente atrasada em 6,5 s. Esse número
  verifica o limite do fallback da fixture; **não mede desempenho de produção**.
- Nenhuma requisição remota foi efetuada.

Logs da execução nesta máquina:

- `/private/tmp/responsive-pwa-tests.log`
- `/private/tmp/responsive-pwa-eslint.log`
- `/private/tmp/responsive-pwa-build.log`
- `/private/tmp/responsive-pwa-browser.log`

## Limites

Esta evidência valida política de recuperação, ciclo real do worker e retenção
dos módulos lazy. Não prova latência do banco, capacidade em produção, login
real, importação de um lote real ou interatividade de todas as telas. Essas
verificações pertencem à validação de páginas e publicação da mudança.

Um worker em espera pode permanecer assim enquanto houver abas anteriores
abertas; fechar todas as abas do sistema e reabrir permite sua ativação natural.
Não há limpeza genérica de caches, fila durável ou autenticação nesta alteração.
