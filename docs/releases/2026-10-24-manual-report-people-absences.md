# Ausências do relatório manual no controle de pessoas

As ausências eram persistidas em `private.manual_daily_report_absences`, mas o workspace de pessoas consultava somente `public.hr_absences`. O salvamento do relatório também não invalidava o cache de pessoas. O usuário conseguia salvar o lançamento sem vê-lo em Ausências.

A consulta agora acrescenta uma projeção das ocorrências manuais ainda presentes nos relatórios salvos do setor. O UUID original é preservado; o mesmo afastamento em vários dias aparece uma vez. Uma ocorrência retirada do relatório atual não é ressuscitada a partir da tabela canônica. Não há cópia para uma segunda tabela editável nem alteração dos relatórios ou das justificativas.

A tela mostra a origem, o dia produtivo, o turno e as horas parciais declaradas. O link “Abrir relatório de origem” permite corrigir ou encerrar o lançamento no fluxo existente de revisão e salvamento. Um nome histórico sem ID pode ser vinculado explicitamente a uma pessoa do cadastro; selecionar a pessoa não grava antes de “Salvar / atualizar relatório”. A associação automática usa somente UUID de colaborador ou operador, nunca semelhança de nomes.

Faltas integrais/afastamentos são intersectados com as escalas do dia produtivo e turno, incluindo a jornada noturna. O dia de retorno é exclusivo. Duração parcial sem horários e pessoa sem vínculo confirmado tornam o cálculo correspondente indisponível; não produzem uma disponibilidade fictícia. As categorias são omitidas na consulta operacional e as justificativas não entram no DTO de pessoas.

## Validação

- 93 testes de importação, formulário, vínculo explícito e projeção de disponibilidade.
- 24 verificações PostgreSQL específicas e 148 da fixture nativa de RH, com o corpo exato do workspace publicado, incluindo isolamento de setor/célula, anonimato, ausência de permissão RH, fechamento, remoção, deduplicação e rollback que preserva os fatos.
- Jornada no navegador em 1440 e 390 px, com API inteiramente interceptada e dados sintéticos; a tela lista nomes históricos e duração parcial, abre a origem e não duplica gravações. A ocorrência não aparece no dia de retorno exclusivo.
- ESLint, TypeScript, build, orçamento de carregamento e auditoria estática de coleta aprovados.

## Banco real

Migração `20261024234826_manual_report_people_absences` aplicada no projeto `uozuzdfvnufsjsonswag`. A consulta pública de controle, usando o contexto do autor autorizado, retornou 11 UUIDs distintos: 2 vinculados e 9 pendentes de confirmação, incluindo 2 afastamentos abertos. Os relatórios atuais contêm exatamente esses 11 IDs. A tabela canônica mantém 12 registros; um não consta mais de nenhum relatório atual e permanece somente como histórico, sem ser relançado.

O hash dos 12 fatos manuais ficou inalterado (`e75cd24d4629e37e2b895e019ae7428e`); `public.hr_absences` permaneceu com zero linhas. Hash do workspace após a correção: `1c7273a89c8e3f765c68aece3f1590a1`. O helper privado não pode ser executado por `anon` ou `authenticated`. Nenhum dado sintético foi enviado à produção.

A exclusão anual/arquivamento permanece desativada e fora desta correção.
