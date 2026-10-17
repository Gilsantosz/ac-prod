# Recuperação da inicialização e atualização PWA

A verificação de 17/10/2026 encontrou uma aba nova com HTML antigo apontando para `/assets/index-Ch4Mwig8.js`. No HTTP público esse arquivo removido respondeu **200, `text/html`**, com o mesmo documento HTML da aplicação. O módulo atual `/assets/index-3m_jJYDI.js` respondeu JavaScript válido. O Worker então publicado usava o `NavigationRoute` de app shell, e o atualizador React só começava depois da montagem da aplicação. Assim, um documento antigo com importação quebrada podia impedir também a rotina que deveria recuperá-lo.

A evidência HTTP está em `outputs/external-reconciliation-2026-10-17/pwa-http-evidence` do workspace da tarefa. As 28 URLs únicas do manifesto então publicado responderam com tipos válidos: não foi encontrado um arquivo ausente no manifesto atual. O estado exato de cache da aba do usuário não foi inspecionado por esta alteração; o mecanismo foi reproduzido em origem isolada e com dados sintéticos.

## Política de navegação

- Um Worker `injectManifest`, publicado no mesmo `sw.js`, registra a navegação antes da rota de precache. Busca HTML pela rede, inclusive para `/` e `/index.html`.
- Quando já existe resposta para a navegação, o cache pode responder após **3 segundos**. Uma requisição sem resposta anterior é abortada após **4 segundos**, permitindo o fallback para o `index.html` precacheado. A rede não fica esperando indefinidamente em uma rota ainda não visitada.
- O cache de navegação usa a revisão do HTML. Após ativar uma versão nova, o fallback não utiliza HTML da versão anterior com referências a módulos removidos.
- O precache recusa JS/MJS e CSS com tipo incompatível, inclusive entradas contaminadas por um Worker anterior, tratadas como cache miss para nova busca. Um HTML 200 no lugar de JavaScript falha a instalação e preserva o controlador anterior.
- O fallback offline e o build sob `/ac-prod/` continuam suportados. Os arquivos públicos da ponte legada permanecem disponíveis.
- Somente caches próprios de navegação obsoletos são removidos. A alteração não apaga autenticação, IndexedDB ou filas de coletas.

## Recuperação e coleta em andamento

O HTML inclui o script clássico externo `registerSW.js`, independente do grafo de módulos e permitido pela CSP existente. Ele atualiza registros do aplicativo na mesma origem, incluindo o escopo legado. Se a aplicação não montou e ocorreu erro de inicialização, ele aguarda a conclusão da verificação/ativação e faz uma única recarga por caminho e sessão. Se a recarga continuar quebrada, o marcador impede um ciclo; se o armazenamento de sessão estiver indisponível ou a rede estiver offline, não há recarga automática. A montagem bem-sucedida limpa somente esse marcador.

Depois de montar, o atualizador da aplicação mantém a recarga automática nas consultas. Nas rotas operacionais `/coleta`, `/coleta-rastreabilidade`, `/coleta-codigo-rfid`, `/entrada`, `/baixa-manual`, `/entrada-manual`, `/reposicao/posto`, `/marcenaria`, `/embalagem` e `/expedicao`, a troca do controlador não recarrega o formulário. A versão nova passa a valer na próxima navegação completa ou reabertura. A mesma regra aceita o prefixo de build e o legado `/ac-prod/`.

Um HTML anterior que ainda não contém o bootstrap não ganha esse código retroativamente. Uma aba antiga já vazia pode precisar de navegação completa/reabertura após a atualização do Worker. O host também continua podendo responder HTML 200 para uma URL de asset removida; esta alteração impede promover esse conteúdo como JavaScript no precache e permite recuperar a inicialização, sem mudar as rotas da API/Worker do Cloudflare.

## Verificação

`npx vitest run src/lib/pwaBootRecovery.test.js src/lib/pwaServiceWorker.test.js --maxWorkers=1 --minWorkers=1`

Os testes puros executam os scripts reais com superfícies controladas e cobrem a corrida de erro enquanto `update()` está pendente, o registro legado, a guarda de uma tentativa, a ausência de recarga após montagem e durante coleta, a ordem das rotas, os dois limites de rede, o fallback sob base e a rejeição de MIME inválido.

`node scripts/pwa-boot-recovery-smoke.mjs`

O script usa origem local descartável, build real e dados sintéticos, sem conta, credenciais ou banco. A execução já realizada cobriu navegação offline em rotas visitadas e novas, rede pendurada com fallback em aproximadamente quatro segundos, erro real de MIME do módulo seguido de recuperação, preservação de input/autenticação sintética/IndexedDB e rejeição da instalação com HTML no lugar de JS. Uma verificação visual da versão publicada continua sendo feita pelo responsável no Chrome via CUA; os resultados locais não comprovam disponibilidade de uma versão ainda não publicada.

Referências: [ordem do precache Workbox](https://developer.chrome.com/docs/workbox/modules/workbox-precaching/), [fallback SPA do Cloudflare](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/).
