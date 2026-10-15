# Negativas explícitas de página e ação

## Falha confirmada e mudança

O perfil recém-criado de Embalagem tinha `view_gamification: false` e
`view_dashboards: true`. O menu mostrava Gamificação pela chave antiga de
Painéis. O RPC do ranking também aceitava apenas `view_dashboards`.

Menu e rota agora consultam a mesma regra central para todas as páginas.
Negativas explícitas prevalecem sobre permissões legadas, inclusive em
Gamificação, OEE, Resumo Diário, IA, Pessoas e Envio de relatórios. Caminhos
alternativos (quiosque, análises, metas/células, backups e posto de reposição)
herdam a autorização de sua página. Edição exige também a visualização.
O papel Administrador conserva sua semântica administrativa existente.

As ações de Usuários, Operadores, Qualidade, Reposição, Metas e IA deixam de
usar o cargo para superar opções desmarcadas. Células/postos, metas mensais,
roteiros e ocorrências possuem controles de consulta e barreira antes da
mutação. O PCP em consulta não oferece importação/configuração nem exclusões.
O editor de metas no painel respeita a negativa explícita de edição.
Usuários usa a identidade autorizada atual, inclusive ao receber um `me`
antigo/assíncrono, e não herda controles de outro administrador.

## Banco e serviço administrativo

- `20261015165707_gamification_explicit_page_access.sql`: a negativa de
  `view_gamification` bloqueia o ranking; o acesso legado só vale quando a
  chave específica está ausente. A identidade real de Embalagem recebeu
  SQLSTATE 42501 no RPC; Painéis continuou autorizado.
- `20261015170925_explicit_page_action_denials.sql`: uma restrição adicional
  de página/edição envolve os três helpers reais de gestão de operadores,
  qualidade e decisão de reposição. Os corpos anteriores, níveis de cargo,
  configurações e ACLs são preservados. Há guarda do hash anterior e rollback
  que restaura exatamente as funções.
- Vinte e quatro políticas restritivas de escrita em oito tabelas de
  configuração: células, postos, metas de produção/diárias/mensais, calendário
  útil, roteiros e suas etapas. Regras anteriores de papel, setor e objeto
  continuam em interseção. Nenhuma política de leitura foi substituída.
- `admin-users` versão 16 exige JWT e respeita negativas explícitas de Usuários
  antes de criar contas ou alterar senhas, inclusive para Gestor/Supervisor.
  Todos os seis arquivos publicados foram comparados com a versão local.

Hashes dos perfis e de todas as políticas preexistentes ficaram idênticos
antes/depois. Não houve alteração de escolhas de permissão dos usuários.
As tabelas quantitativas de coleta não recebem políticas novas neste release.
Permissões de páginas não revogam fluxos independentes previamente autorizados
sobre tabelas compartilhadas. Isto é uma correção dos caminhos inspecionados,
não uma certificação de todos os endpoints do sistema.

## Validação

- 22 verificações PostgreSQL do ranking, com função real de produção, negativas,
  compatibilidade, usuário inativo, ACLs e rollback exato.
- 84 verificações PostgreSQL de ações e RLS: escrita negada ao consultar,
  escrita autorizada preservada, ausência de ampliação de cargo/setor,
  metadados preservados, rollback e reaplicação.
- Todas as páginas do catálogo verificadas com negativas explícitas nos cinco
  perfis não administrativos; testes reais do menu, bloqueio direto, formulário
  de células e resposta assíncrona de identidade em Usuários.
- Suíte de regressão: 2.016 testes aprovados em 272 arquivos; os testes
  adicionais das telas finais foram executados separadamente.
- Lint, tipos, build e varredura de segredos; verificação visual de menu e URL
  direta com dados sintéticos no layout real.

O linter do Supabase sinaliza que o novo helper de restrição, SECURITY DEFINER,
pode ser executado por usuários autenticados. É intencional: ele retorna somente
um booleano sobre o próprio perfil ativo (`auth.uid()`), usa `search_path` fixo,
não concede autorização por si e não pode ser executado por anon. A notificação
é [documentada pelo linter do Supabase](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable).

Não foram retomados testes de carga ou modificados plano/compute/cotas.
