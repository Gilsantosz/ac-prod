# Referências administrativas do Bloco 3

A implementação parte de `ed1aa38e06f9067a2127875a60645dc247aa3ba5`, em `Gilsantosz/ac-prod`, na branch `codex/leoflow-people-capacity-references-20261102`. Este diretório reúne somente as referências 2, 4, 5 e 9. Os arquivos originais do usuário permanecem no diretório durável `leoflow-reference-block3-20261102`; seus caminhos e hashes são registrados no recibo.

| Referência | Composição implementada | Comparação desktop claro |
| --- | --- | --- |
| 2 — Usuários | Cabeçalho com busca e cadastro; abas Contas/Escopos; lista com filtros, ordenação e paginação; conta selecionada com permissões, escopo de pessoas e setor; ações de senha, reenvio e edição. | [Antes](before/reference-2-1440-light.png) · [Depois](after/reference-2-1440-light.png) |
| 4 — Setores | Cabeçalho e alternância Cards/Lista; aviso dos vínculos independentes; cards com células, operadores e acessos; controle por setor com estados de ativação confirmados pelo servidor. | [Antes](before/reference-4-1440-light.png) · [Depois](after/reference-4-1440-light.png) |
| 5 — Células, Máquinas e Metas | Data e filtros de turno/célula; cinco indicadores; catálogo expansível de células e postos, com menus de ações; abas de metas e vínculos preservadas. | [Antes](before/reference-5-1440-light.png) · [Depois](after/reference-5-1440-light.png) |
| 9 — Referências de pessoas | Breadcrumb, busca e unidade; quatro áreas de referências; tabela principal e três cards complementares; cadastros e configuração reais; acessos adicionais a ferramentas de pessoas. | [Antes](before/reference-9-1440-light.png) · [Depois](after/reference-9-1440-light.png) |

As mesmas composições foram capturadas em 1440 claro/escuro, 1024 claro e 390 claro/escuro. Os arquivos `reference-N-LARGURA-TEMA-scroll-K.png` registram segmentos reais do scroll do AppLayout. No mobile, `-table-actions.png` também registra a rolagem horizontal até as ações. Nenhuma altura, overflow ou estilo do produto é alterado para produzir a evidência. As primeiras capturas por locator revelaram recorte pelo contêiner do aplicativo; foram substituídas por capturas do viewport e de sua rolagem efetiva.

Os controles continuam usando os serviços existentes. O E2E funcional aciona o salvamento de perfil pela função `admin-users`, `save_sector_v1`, a atualização de `production_machines` e `hr_command_v1` para cadastrar um empregador. Todas essas chamadas são interceptadas localmente, com validação de payload/revisão/identidade e bloqueio das demais mutações. O controle global `save_sector_v1` identifica o setor no payload; os outros três writes continuam usando o header do workspace. Não houve escrita em serviços de negócio remotos.

Os editores de empregador, calendário, competência e habilitação individual foram mantidos. A aba Homologação conserva as cinco flags, a declaração responsável, a revisão esperada e o comando original. As abas suportam teclado. A seção “Mais configurações de pessoas” usa os deeplinks implementados pelo owner de capacidade para abrir os formulários reais de colaborador, vínculo, alocação, jornada, modelo e cenário; fechar o formulário remove a intenção do URL. Equipe/supervisão e a fonte LSM continuam acessíveis, com seus filtros e autorizações.

Operadores continuam em sua rota `/operadores` e menu próprios nesta base. A referência de Usuários contém apenas Contas e Escopos; esta unidade não moveu cadastros nem alterou o catálogo de permissões. `/envio-relatorios` continua utilizando o modo `reportsOnly` existente de Users.

Algumas células da imagem são demonstrativas e não possuem fonte equivalente no contrato atual:

- Cidade/UF de empregador é mostrada como `—`. A coluna de validação utiliza `validated`; não a apresenta como Ativo/Inativo.
- Competências mantêm sua classificação real Crítica/Operacional. A vigência pertence à habilitação de cada pessoa, disponível na mesma área.
- Homologação utiliza as referências e flags reais do setor; não cria modelos fictícios de documentos.
- Os turnos da célula mostram horas cadastradas, com a unidade `h`. Postos sem jornada individual mostram `—`.
- Metas continuam sendo nativas por célula, turno, data e unidade. A coluna de atingimento e a meta individual de posto mostram `—` e barra pendente quando não há fonte de atingimento correspondente. Nenhum percentual é estimado a partir da contagem de metas.
- O indicador “células com meta” conta células distintas dentro do filtro, preservando o histórico de metas efetivas.

Os logs e recibos individuais estão em `validation`, `before` e `after`. O recibo consolidado registra versões, resultados, limitações, arquivos e hashes. Os arquivos de referência originais não são sobrescritos.

A integração final de cache inclui `people-resources` nas raízes de atualização. Após a confirmação de alterações em células ou postos, os helpers existentes cancelam leituras afetadas e invalidam recursos, workspace de pessoas e opções de setor com `invalidatePeopleQueries(..., { cancel: true })`. A região de escritores e handlers permanece byte a byte igual à base. O root validou 80 testes focais em sete arquivos, incluindo os cinco casos de células e dois de atualização de pessoas; o caso novo comprova que uma mutação pendente não expira os caches e que a confirmação expira os três sem alterar produção não relacionada. Veja `validation/cache-invalidation-prepared.json` e `validation/root-focal-final.log`.
