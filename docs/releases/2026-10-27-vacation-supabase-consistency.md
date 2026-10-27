# Férias: uma base Supabase no celular e no computador

A investigação dos casos informados confirmou os períodos na tabela `public.hr_vacation_requests` do Supabase usado pelo LeoFlow. Não foi encontrada outra base de persistência nos fluxos de Pessoas, férias e capacidade. `save_people_control_vacation_v1` e `hr_command_v1` são os caminhos de gravação; os dados locais encontrados nessa área são estado de interface e sinais de atualização, não um cadastro alternativo de férias.

Havia três diferenças de leitura: Histórico limitava situações e repetia o filtro de datas da consulta; o DTO operacional podia omitir um planejamento ainda não confirmado, mesmo após o supervisor salvá-lo; e esse DTO não trazia a classificação de uma importação pendente, produzindo uma situação diferente da consulta completa.

A migração `20261027165835_people_vacation_history_consistency` mantém os mesmos IDs de colaboradores autorizados e inclui todos os períodos permitidos, em qualquer data. Quem gerencia escalas pode reler seus planejamentos do próprio setor; os perfis de consulta continuam sem os detalhes jurídicos, financeiros e sem planejamentos privados. `imported_schedule` é calculado no servidor, sem expor esses detalhes. O teste verifica equipes isoladas, dados mínimos, aplicação repetida e rollback exato.

A aba Histórico reúne todos os períodos salvos da equipe autorizada. Seus filtros de célula, turno e nome/matrícula continuam disponíveis; filtros de datas são removidos dessa aba. A aba Em andamento consulta o período atual, independente de um intervalo antigo na URL. O andamento por datas é separado da situação da aprovação. A ordenação é determinística, e o salvamento simples usa a atualização compartilhada das consultas após a confirmação do Supabase.

O cenário de navegador usa dois contextos independentes, sem compartilhar armazenamento local: reservas são salvas no celular sintético, aparecem no computador por releitura do servidor e sobrevivem ao recarregamento. Um período antigo e uma importação em andamento também permanecem no Histórico. Nenhum período real foi alterado ou migrado para outra tabela.

Validação: 214 testes unitários/de componentes; 278 verificações no PostgreSQL isolado (38 + 41 + 51 + 148); cinco cenários direcionados de navegador, incluindo dois aparelhos, matrícula e navegação em 1440 px e 390 px; ESLint, TypeScript e build de produção aprovados. Reversão: aplicar primeiro o rollback da consistência do histórico, depois o da matrícula.
