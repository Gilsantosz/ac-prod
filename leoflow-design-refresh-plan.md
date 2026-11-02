# LeoFlow — atualização de design e funções

Base confirmada: Gilsantosz/ac-prod, main54676129fea396a8c372e8d76e7ebcaa16617179. Produção: leoflow.net / Workerac-prod2 / Supabaseuozuzdfvnufsjsonswag. Branch isolada codex/leoflow-design-refresh-20261102.

## Critérios do usuário

- Aplicar as referências anexas como layouts e comportamentos reais, em claro e escuro.
- Preservar o modal atual de detalhes: estrutura, conteúdo e ações.
- Atualizar reposição e posto de reposição segundo os novos exemplos e adaptar páginas não ilustradas.
- Novas ações precisam usar dados e contratos existentes ou implementação persistente adequada; números e nomes de exemplo não são dados do produto.
- Manter autorização, escopo por setor, imports concorrentes e confirmação de gravações; sem infra/plano/crédito novo.
- Capacidade200 permanece suspensa. Esta diretriz autoriza design e funções, não retoma carga.

## Execução

1. Comparar páginas, modais, serviços e referências; registrar matriz verificável de funções.
2. Implementar tokens e componentes visuais compartilhados com isolamento dos modais de detalhes.
3. Atualizar telas de consulta, operação/reposição, administração/pessoas e relatórios e conectar funções novas ao domínio real.
4. Validar comportamentos alterados, claro/escuro, desktop/mobile, navegação e preservação de detalhes; lint, tipos e build.
5. Publicar por PR/checks/merge/Cloudflare oficiais, verificar SHA servido e regressões do bundle. Salvar checkpoint e evidências sem credenciais.

## Divisão de arquivos

Root coordena integrações, Consulta, auditoria de funcionalidades e evidências. Base visual: styles, UI primitives, ThemeRoot/AppLayout/Login. Operação: ReplacementPage/ReplacementStation/TraceabilityCollection e estilos próprios. Auditoria e pessoas/admin: páginas people, Users, Operators, CellsAndGoals, Sectors e seus componentes; alterações limitadas às funções concretas das referências. Evitar alterações de arquivos compartilhados sem coordenação.
