# Pessoas, férias, calendário e capacidade operacional

## Comportamento entregue

- Navegação entre as cinco páginas sempre visível no celular, com filtros compactos.
- Planejamentos, reservas de equipe, férias definitivas e histórico têm abas distintas. Importações sem validação não aparecem como férias definitivas. Concessões aprovadas continuam consultáveis no período original até o encerramento.
- O superior autorizado aprova férias sem receber a permissão de gerenciar registros de RH. A validação do servidor mantém contrato, calendário, saldo, aviso, parcelas, consentimento, restrições de início, abono, sobreposições e cobertura. Nenhum saldo ou documento é preenchido automaticamente.
- Calendário destaca a data atual no fuso de São Paulo, oferece Hoje e mostra sobreposições entre pessoas da mesma célula/turno ao abrir.
- Cadastro e edição de usuários permitem equipe por setor, turnos/células e pessoas específicas. A configuração é salva no mesmo fluxo de usuário e aplicada pelo servidor. Os vínculos existentes são preservados; não foram atribuídas equipes reais por inferência.
- Capacidade consulta a mesma história de metas e calendário usados pelo Painel. A projeção automática usa capacidade nominal × proporção disponível da equipe exibida; planos têm coluna separada. Metas e unidades permanecem distintas. Falta parcial sem jornada mantém a projeção pendente, com acesso à análise por horas. O modelo detalhado continua disponível.
- Remover uma ausência/falta/afastamento salvo registra correção com revisão e auditoria; o relatório e as projeções ignoram a ocorrência cancelada. A remoção só é gravada em Salvar / atualizar relatório. Repetições são idempotentes e alterações concorrentes continuam verificadas.

## Banco e preservação

Projeto confirmado: `ac-prod`, `uozuzdfvnufsjsonswag`; repositório `Gilsantosz/ac-prod`; Worker `ac-prod2`; domínio `leoflow.net`.

Migração aplicada: `20261027161016_people_operational_navigation.sql`. Todas as funções alteradas têm guarda do hash anterior. A tabela adicional de correções é privada, com RLS e sem acesso direto dos clientes. A API de diretório exige administrador ativo e setor autorizado.

O rollback preserva a auditoria e bloqueia a reversão depois de existirem correções reais, exigindo conciliação para não reintroduzir afastamentos cancelados.

Teste autenticado no banco real: `tests/people-supervisors/live-probe.sql`, resultado `PEOPLE_LIVE_ROLLBACK_OK`. Todas as gravações sintéticas foram revertidas. Os digests antes/depois de colaboradores, férias, relatórios, ausências e ledger são idênticos.

## Validação

- 27 jornadas de navegador passaram, incluindo 1440 px/390 px, navegação, Hoje, conflitos, capacidade automática sem escala/modelo, isolamento de setor, simulação, edição e histórico. APIs interceptadas; nenhuma gravação real pelo navegador.
- 118 testes finais de hooks, carga, autorização e cálculos passaram. Uma execução adicional de 92 testes dos fluxos alterados também passou, incluindo campos de equipe, distribuição e remoção de card salvo.
- PostgreSQL isolado: 26 regressões novas; testes existentes de supervisão e ledger também passaram. PostgreSQL nativo: 36 verificações concorrentes passaram.
- Lint, typecheck, build, orçamento de carregamento e verificação de segredos passaram. Auditoria de dependências de produção: zero vulnerabilidades altas/críticas; uma moderada e uma baixa já existentes.
- A suíte geral inicialmente executou 3424 testes, com 3407 passando. As falhas relacionadas às telas foram corrigidas e verificadas novamente; a expectativa antiga de cache foi atualizada para o limite atual. Seis falhas de consultas de peças, seleção de etiquetas e filtros de indicadores foram reproduzidas na base intacta `f2ebb48` e permanecem fora desta alteração. A suíte geral não deve ser descrita como integralmente verde.

Referências legais: [CLT atualizada pela Câmara](https://www2.camara.leg.br/legin/fed/declei/1940-1949/decreto-lei-5452-1-maio-1943-415500-normaatualizada-pe.html) e [orientações do MTE](https://www.gov.br/trabalho-e-emprego/pt-br/acesso-a-informacao/acoes-e-programas/programas-projetos-acoes-obras-e-atividades/proteja/duvidas-frequentes).
