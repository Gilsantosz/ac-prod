# Ambiente de teste (teste.leoflow.net)

Regra desde 15/12/2026: toda mudança passa primeiro pelo ambiente de teste. A produção (leoflow.net) só recebe o que foi validado lá.

| | Teste | Produção |
|---|---|---|
| Site | https://teste.leoflow.net (Worker `ac-prod2-teste`, `wrangler.teste.jsonc`) | https://leoflow.net (Worker `ac-prod2`, `wrangler.jsonc`) |
| Banco | Supabase `capacity-test` (`smnsihksrhzbkhcbdjfu`) | Supabase na Hostinger (`srv2241651.hstgr.cloud`) |
| Build | `VITE_APP_ENVIRONMENT=teste` | sem essa variável |

O build de teste fixa o banco de teste em `src/lib/runtimeEnvironment.js`. Nem `?ambiente=producao` nem o armazenamento do navegador levam esse site à produção. A faixa "AMBIENTE DE TESTE" fica sempre na tela. A IA, o WhatsApp e os segredos de envio da produção não existem nele.

## Caminho de uma mudança

1. **PR aberto:** `publicar-teste.yml` gera o build do último commit do PR e publica em teste.leoflow.net. O site mostra o último PR publicado; PR em rascunho, de fora do repositório ou do dependabot não publica.
2. **Banco:** se o PR tem migração, ela é aplicada **primeiro no banco de teste**.
3. **Validação:** o responsável testa em teste.leoflow.net. Aprovado, o PR recebe a etiqueta `validado-no-teste`. Commit novo derruba a etiqueta (`validacao-teste.yml`) e pede nova validação.
4. **Produção:** migração aplicada na Hostinger, com aprovação, e depois o merge. `scripts/deploy-leoflow-gated.mjs` só publica se o PR do commit tiver a etiqueta e se o último commit dele tiver sido publicado no teste (`scripts/assert-validado-no-teste.mjs`). Sem isso a publicação para e o site fica na versão anterior.

Atenção: as Edge Functions da Hostinger são atualizadas a partir da `main` fora do turno (`docs/migracao-hostinger.md` §4.5). A trava acima protege o site; para as funções, a proteção é não mesclar sem a etiqueta.

## Publicar manualmente no teste

```bash
VITE_APP_ENVIRONMENT=teste VITE_CONSULTATION_PAGING_V2=true VITE_DURABLE_FILE_JOBS_V1=true npm run build
npx wrangler deploy --config wrangler.teste.jsonc
```

## Acesso

As credenciais do usuário de teste não ficam no repositório, que é público.
