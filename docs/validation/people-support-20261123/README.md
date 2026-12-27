# Validação de apoio à produção — 23/11/2026

Base revisada: `24639ee2871a2e9dc5085913bdfb018f3381b69d`, repositório `Gilsantosz/ac-prod`.

| Verificação local | Resultado |
|---|---|
| Interface, regras, hooks, sincronização e integração | 483 testes / 48 arquivos aprovados |
| PostgreSQL 17.11, banco temporário com dados sintéticos | 363 verificações aprovadas |
| PGlite, mesma migração e reversão | 354 verificações aprovadas |
| Navegador Chromium com APIs sintéticas | 34 cenários distintos conferidos; cenários alterados reexecutados |
| Lint / tipos / build com manifesto | Aprovados |
| JavaScript inicial | 1.603.251 bytes; limite 1.700.000 |
| Arquivo de entrada | 765.178 bytes; limite 800.000 |

A suíte de navegador inicial passou em 33 cenários e identificou uma expectativa antiga de carregamento detalhado automático. A expectativa foi atualizada para exigir leitura leve e abertura explícita da análise. Ela e as confirmações de alocação passaram em reexecução. O calendário anual e a troca de período também foram reexecutados após otimizar a leitura diária da equipe.

As verificações do banco incluem planejamento sem jornadas, turnos numéricos antigos, sobreposição como aviso, intervalos fracionados, salvamento coletivo atômico, repetição idempotente, concorrência, escopo/autorização, horários reais duplicados, quatro índices e reversão exata das funções sem modificar os registros. O marcador de publicação é conferido com acesso anônimo e informa apenas versão/schema; sua reversão também é exata.

Reprodução principal:

```sh
node tests/hr/allocation-advisory.mjs
HR_TEST_ALLOCATION_ADVISORY=true node tests/hr/postgres.mjs
npm run test:e2e -- tests/e2e/people-capacity.spec.js tests/e2e/people-bulk-absenteeism.spec.js --workers=1
npm run lint
npm run typecheck
npm run build -- --manifest
npm run check:page-loading
```

O workflow `people-capacity-ci.yml` contém a seleção completa dos testes de interface/domínio. Os testes de navegador devem usar a configuração sintética desse workflow. Nenhum teste usa credenciais ou sessão de produção.

Capturas de dados sintéticos:

- [Confirmação no computador](alocacao-salva-1440.png)
- [Confirmação no celular](alocacao-salva-390.png)

Os resultados locais não constituem ensaio de carga em produção nem confirmação de deployment.
