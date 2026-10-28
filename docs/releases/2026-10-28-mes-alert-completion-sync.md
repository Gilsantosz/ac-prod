# MES: alertas acompanham as baixas automáticas

## Causa e comportamento

A reconciliação completa dos alertas dependia do diagnóstico do navegador, executado a cada cinco minutos com uma superfície MES aberta e um usuário autorizado. A aplicação de baixas externas também não invalidava esse diagnóstico. O retrato consultado tinha 192 alertas elegíveis e nenhum encerramento pendente comprovado; o problema encontrado foi a janela de atualização e sua dependência do navegador.

A migração `20261028163531_mes_alert_completion_sync.sql` agenda uma reconciliação privada a cada minuto. Cada execução visita até 250 alertas existentes, usando cursor e bloqueio consultivo para evitar sobreposição. Consulta os registros canônicos de peças, reposições e lotes e exige ownership do mesmo setor. Nenhum processamento ou trigger foi adicionado à ingestão ou às baixas de produção. O comando agendado tem timeout de 8 segundos e espera por locks limitada a 1 segundo; alertas bloqueados são pulados e revisitados em outro ciclo.

Grupos perdem apenas as peças comprovadamente encerradas ou que avançaram de etapa. Antes de encerrar um grupo vazio, a função confere também a composição atual do lote/batch/etapa para preservar alertas com novos integrantes. Referências inválidas, ausentes, avulsas ou de outro setor ficam para o diagnóstico completo. A função não cria novos alertas nem altera resoluções manuais ou erros de coleta. O encerramento usa o histórico automático já existente e não atribui um operador à tarefa do servidor.

Após uma baixa externa confirmada, o diagnóstico compartilhado também é invalidado uma única vez, sem aguardar sua conclusão ou cancelar uma consulta já em andamento. Falhas desse refresh não transformam uma baixa gravada em erro de gravação.

## Detalhamento

O modal atual dos alertas permanece disponível. O botão **Detalhamento completo** abre a consulta canônica de lotes e pedidos em nova aba. Quando existe uma peça identificada, o parâmetro `detail=1` abre o modal validado dessa peça uma única vez, após conferir o snapshot e o setor. Fechar o detalhe não o reabre automaticamente. Grupos oferecem a consulta do lote e cada peça mantém seu próprio acesso ao detalhe.

## Verificação

- 49 verificações em Postgres isolado/PGlite: baixas, contagens parciais, novos integrantes, isolamento, referências inválidas, cursor, grants, idempotência e rollback.
- 56 testes de serviços, contratos de diagnóstico, navegação e invalidação.
- 31 testes de componentes da consulta e do modal MES, incluindo abertura única e isolamento entre setores.
- ESLint nos componentes e testes alterados.
- Ensaio transacional no banco real, integralmente desfeito: 192 alertas examinados em 754,4 ms, sem atualizações desnecessárias; uma baixa simulada confirmou o encerramento automático, o histórico existente e o ownership.
- Migração aplicada no Supabase e função sem EXECUTE para anon/authenticated/service_role. O teste PGlite foi adicionado ao workflow de deploy.

O diagnóstico completo e suas regras continuam responsáveis por novos alertas e situações ambíguas. O rollback desagenda a tarefa e remove a função/índice, preservando todo o histórico de alertas.
