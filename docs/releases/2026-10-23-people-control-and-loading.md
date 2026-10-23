# Controle de pessoas, férias e carregamento

- As cinco páginas compartilham navegação compacta e filtros de período, célula
  e turno. A visão inicial prioriza equipe, férias e cobertura prevista.
- Férias podem ser registradas como planejamento ou confirmadas para a equipe,
  sem depender de aprovação oficial de RH. A confirmação alimenta calendário e
  cobertura; não altera saldos oficiais nem apontamentos de produção.
- Calendário abre no mês. Jornadas, metas, análises anuais, PCP e configurações
  são carregados sob demanda. Editores e gráficos têm carregamento separado.
- O cache mantém consultas recentes da mesma identidade autorizada. Falhas de
  rede mostram a última consulta confirmada com aviso e opção de atualizar.
- Operadores oferece Cartões e Lista, com preferência salva no navegador e os
  mesmos filtros e ações.
- Reposição oferece `Atrasadas · mais de 24h`, aplicado no servidor antes da
  paginação e preservado na exportação. A busca não reinicia a página sem mudança.

Validação: 176 testes de interface, serviço, autorização e capacidade passaram. O contrato
SQL passou antes e depois da migração `20261023162527`, com rollback das
simulações e execução das novas RPCs como `authenticated`. A comparação de
advisories não identificou novos avisos de segurança.

Na amostra anual de LSM com 44 pessoas e 47 períodos, a resposta de controle
caiu de 283.794 para 127.211 bytes (55% menor). A medição é do conteúdo da RPC;
não representa o tempo total de abertura da página. Como ainda não há jornadas
individuais ou modelos de capacidade cadastrados nessa amostra, a visão inicial
mostra pessoas previstas; cálculos de horas continuam condicionados à base real.
