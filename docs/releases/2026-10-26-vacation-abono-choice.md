# Venda de dias no agendamento de férias

O formulário rápido de Agendar férias e o editor completo agora mostram **Vender dias de férias? — Não / Sim** ao lado do período. Em Sim, a pessoa informa a quantidade de dias para venda. O formulário completo mantém a data do pedido visível junto da opção, fora dos documentos recolhidos.

Os dias de descanso continuam definindo o primeiro e o último dia do calendário. Vinte dias de gozo e dez dias solicitados em abono são registrados separadamente. A edição reabre a escolha salva; selecionar Não envia zero e remove a data anterior do pedido. A lista de férias exibe a quantidade registrada para venda, ou Sem venda de dias.

A gravação operacional usa o campo existente `abono_days`, sem criar uma concessão, um pagamento ou movimento de saldo. O comando aceita inteiros de zero a dez dias e considera o limite de um terço quando já há direito validado vinculado. O lançamento definitivo conserva a validação existente de saldo total, fracionamento, pedido, prazo e pagamentos. Referência: [CLT, art. 143](https://www2.camara.leg.br/legin/fed/declei/1940-1949/decreto-lei-5452-1-maio-1943-415500-normaatualizada-pe.html).

Clientes anteriores que omitem o novo campo preservam o valor existente. Abonos pagos não podem ser alterados por esse comando. Permissões, isolamento por setor/célula, verificação de revisão, idempotência e auditoria permanecem no caminho existente.

## Publicação e validação

- Migração Supabase: `20261026170136_vacation_schedule_abono_choice.sql`.
- Nenhuma alteração de férias reais foi usada para QA; somente a função foi substituída.
- Comando operacional: MD5 `2c3994ee62a77d3ee2c195785ff0a659` → `98738eedefdfef4700303e49d39e9104`.
- Comando de concessão, validador legal e permissões permaneceram idênticos.
- 19 testes de interface, cobrindo escolha, preenchimento, persistência, edição, limites e remoção do pedido.
- 221 verificações em PostgreSQL isolado: base de RH (148), agendamento existente (43) e abono/rollback (30).
- ESLint dos componentes alterados: sem erros.
- Rollback com hash de proteção restaura o comando anterior e conserva os dados salvos, histórico e valores solicitados.
