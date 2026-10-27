# Férias e equipe entre dispositivos

Os agendamentos recentes estavam salvos no banco para janeiro de 2027. Após salvar, o PC mudava seu filtro para as datas do registro e a aba de agendamentos. Uma abertura direta no celular voltava ao mês atual e à aba de planejamentos, ocultando o registro confirmado.

Férias e a visão de equipe agora começam com os mesmos próximos 12 meses de calendário. A aba inicial de Férias mostra as lançadas e previstas na equipe. Filtros explícitos de data, célula, turno e setor continuam respeitados; o botão “Próximos 12 meses” restaura o período de planejamento sem alterar o registro.

A consulta de pessoas atualiza ao retornar ao aplicativo, mesmo se a cópia local ainda estiver dentro do prazo de cache. Enquanto a página está ativa, consulta a base a cada 30 segundos. O cache permanece isolado por conta, setor, versão de autorização e período. As respostas de Supabase já usam somente a rede no service worker.

Validação: 59 testes passaram em quatro arquivos, incluindo férias futuras na abertura direta de ambas as páginas, preservação de datas explícitas, recuperação do horizonte, atualização após mudança em outro aparelho, permissões e cache. ESLint passou nos seis arquivos de produção alterados. Não foi necessário alterar ou repetir lançamentos no banco.
