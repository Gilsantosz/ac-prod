# Central do Turno: metas, contexto das máquinas e organização

## Comportamento verificado

- Metas e realizado separados em peças, chapas e metros, com a vigência e o calendário do Painel. O modo por máquina usa as máquinas que produziram no turno. Uma meta cadastrada em dia sem jornada aparece como referência, sem gerar atingimento fictício.
- A última leitura aceita ou duplicada de cada máquina resolve lote, pedido e rastreabilidade pelos vínculos canônicos. Uma leitura rejeitada não substitui o contexto. Não há limite global de 3.000 eventos que exclua máquinas menos ativas.
- Atualizar renova a situação das máquinas; o filtro de célula também se aplica a esse card. Falhas de leitura aparecem explicitamente e podem ser recuperadas.
- Os cards usam a mesma organização e redimensionamento do Painel. A Central salva `shift_center_layout` no perfil e preserva `dashboard_layout`.
- A configuração de metas cobre todas as células do setor autorizado, inclusive para supervisores com atribuição operacional em apenas parte delas. Um teste com carregamento pendente evita apresentar a meta de célula antes de confirmar o modo por máquina.
- O resumo mantém SECURITY INVOKER e a política restritiva de setor, retirando a segunda avaliação da mesma autorização na view. A migração exige a versão conhecida da função, verifica RLS e guarda a definição anterior.

## Validação local

- 5.115 testes unitários aprovados (suíte completa).
- 20 verificações PostgreSQL/PGlite com as migrações reais: isolamento entre setores, perfil de outra conta protegido, evento rejeitado, vínculo indevido, legado sem vínculo, mais de 4.000 leituras, data inválida, autenticação e grants, resumo idêntico antes/depois e reaplicação idempotente.
- 5 cenários Playwright aprovados: metas por unidade e máquina; filtros, refresh e persistência em 1440 px e 390 px; recuperação de erro; fila de 9 roteiros limitada a 2 requisições; cancelamento ao trocar setor.
- ESLint, TypeScript, build e orçamento de carregamento verificados. Após o ajuste visual final, 40 testes focados e os 3 cenários de interface afetados passaram novamente.
- Navegadores usam identidades e dados sintéticos. Todas as chamadas Supabase são interceptadas; nenhuma alteração operacional ou mensagem real é enviada por esses testes. O tamanho de celular em Chromium não representa validação em aparelho físico.

## Diagnóstico de leitura em produção

- As duas máquinas com atividade em 22/11/2026 tinham vínculos de peça/lote/pedido, mas os textos denormalizados no evento eram nulos. A consulta corrigida recuperou lote geral 13200 e pedido 832032 para ambas, respeitando o setor LSM.
- A primeira consulta corrigida levou cerca de 7,2 s. EXPLAIN identificou ordenação de todos os eventos do dia e materialização de mais de 71 mil peças para duas referências. O índice por máquina/data/instante e consultas laterais por ID tratam essas duas causas.
- Tempos pontuais de consulta não são promessa de latência ou capacidade sustentada. A validação posterior ao deploy fica registrada separadamente.
