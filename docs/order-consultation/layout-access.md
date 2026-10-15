# Consulta de Lotes e Pedidos: layout e acesso

A seleção de um card chamava `scrollIntoView` em todos os ancestrais. No fluxo
completo, o contêiner externo com `overflow:hidden` era rolado em 305 px:
menu e área de conteúdo terminavam em 595 px numa janela de 900 px. A posição
do documento permanecia zero, por isso rolar a janela não corrigia o problema.

O conteúdo agora é a única área rolável da página (`data-app-scroll`). A seleção
calcula a posição relativa a essa área e mantém o foco com `preventScroll`.
O contêiner externo usa `overflow:clip`, que não aceita rolagem programática.
Os filhos flexíveis têm altura mínima zero para caber na janela, inclusive
com cabeçalho móvel. A tabela mantém a rolagem horizontal local no desktop.

## Permissões

`view_order_consultation` controla a opção **Consulta de Lotes e Pedidos** em
cadastro/edição de usuários, menu e acesso direto. A página oferece somente
consulta; não existe ação de edição. Os padrões dos seis níveis mantêm o
acesso que antes era compartilhado com `view_traceability`. Uma negativa
explícita bloqueia a consulta sem alterar Kanban, e o inverso também funciona.
Administradores seguem o acesso administrativo existente.

A migração preserva as escolhas existentes e registra o valor anterior da
permissão de rastreabilidade no novo campo, sem mudar nível, setor ou células.
Uma checagem `SECURITY INVOKER` no banco confirma a permissão e a conta ativa
antes de cada busca/carregamento. Sem confirmação, o cliente não inicia as
leituras de composição. A política adicional permite metadados dos lotes à
conta autorizada para consulta, intersectada pela política restritiva do setor.

As tabelas de produção são compartilhadas com outros módulos. Suas políticas
originais de setor/células permanecem aplicadas. A negativa desta página não
revoga autorizações independentes de outros módulos para esses mesmos dados.

## Verificação reproduzível

- `npm run test:unit -- --maxWorkers=2`
- `node --experimental-vm-modules tests/order-consultation/check.mjs`
- `node tests/order-consultation/access-database.mjs` (PostgreSQL embutido; sem credenciais)
- `npm run lint`, `npm run typecheck`, `npm run build`, `npm run security:secrets`
- Reproduzir com AppLayout e página reais: selecionar Dimensões >1.200 mm e conferir
  que o menu permanece no topo e no fim da janela; testar celular de 390 px.
- Conferir o formulário real de criação, persistindo a negativa de consulta com
  rastreabilidade ativa; conferir menu e acesso direto nos dois sentidos.

## Reversão

Reverter o commit de frontend restaura o comportamento anterior. A migração é
aditiva e pode permanecer instalada durante essa reversão; as chaves novas
não afetam o frontend anterior. Não remover a função enquanto houver versões
novas de frontend em uso. Para retirar a política/função após essa transição,
revisar dependências e ACLs primeiro. Conservar as escolhas de permissão no
perfil evita perder decisões administrativas feitas depois da implantação.
