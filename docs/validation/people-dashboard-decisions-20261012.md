# Pessoas e capacidade: painel de decisões

## Comportamento

A visão geral reúne seis situações de cadastro e seis perguntas operacionais. Cada card abre o detalhe no mesmo setor, janela civil, células, turnos e vínculo de pessoa/operador. Hoje, semana e próximos três meses alteram a consulta. Férias conserva sua aba na URL. Origens com setor divergente suspendem consultas e ocultam dados e ações da base atual.

Registros confirmados usam Medição; cobertura, competências e tendências reconstituídas usam Estimativa. Falta de escala, modelo, competência necessária, homologação ou confirmação integral da fonte usa Indisponível e evidencia a lacuna. Rascunhos não alteram disponibilidade oficial. A cobertura verifica equipe mínima em intervalos, preservando colegas do contexto quando o detalhe parte de uma pessoa.

Metas usam o motor canônico do Resumo Diário. Uma meta sem previsão continua visível com risco desconhecido. PCP considera apenas as revisões publicadas atuais, confirma autorização no início e fim e rejeita publicação concorrente. Tarefas possuem origem pelo lote de importação, plano, revisão e operação suportados pela página nativa. Não há escrita automática em produção, metas, OEE ou PCP.

A comparação é por data, célula, turno, recurso e unidade. Sem apontamento ou com medição física pendente, a realização não vira zero. Tendência exige três observações encerradas de uma mesma série e versão do modelo. A previsão reconstituída não é apresentada como previsão arquivada antes da execução. Limite concessivo usa apenas referências e saldos homologados; não inventa datas legais.

## Fontes e carga

As consultas extras são exclusivas deste painel: independentes, paginadas integralmente, com projeção mínima sem justificativas pessoais, prazo de 20 segundos, cancelamento e chave por conta/setor/geração/autorização/janela. Produção e PCP atualizam a cada 60 segundos quando a página está ativa. Uma fonte lenta não bloqueia os cadastros de RH. A prévia de capacidade na visão geral mostra no máximo 12 recortes; os indicadores e a página de capacidade oferecem o período completo.

## Validação

- Suíte completa: 239 arquivos e 1.650 testes passaram; regressões finais do fluxo: 15 arquivos e 160 testes passaram após a revisão.
- Motor: 36 testes; fontes e paginação: 40; revisão independente: 6; dashboard/detalhes: 31. Fixtures inteiramente sintéticas.
- Navegador: evidências de cobertura, origem da aprovação, filtros/horizontes, ausência de escala/modelo, troca/isolamento de setor, autorização operacional, erro e repetição de cadastro, calendário anual e responsividade.
- ESLint, typecheck, auditoria de contrato de coleta e sintaxe dos quatro módulos Edge passaram.
- Banco isolado: 18 verificações de lotes, 66 de alertas e 133 de RH passaram. Nenhuma migração nova é necessária.
- Auditoria npm de dependências de produção: zero vulnerabilidades. Secretlint passou. Build de produção passou.

A autorização real de RH e a homologação de aprovação permanecem sob as regras existentes do sistema. Dados pessoais e screenshots de produção não são incluídos no repositório.
