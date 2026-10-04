# Alinhamento do PCP à galeria V3

Referência: `Relatorio_Visual_ACProd2_V3 (1).html`, Library `libfile_75f4297b4e6881918005ec61fdfa33a6`.
Arquivo materializado no computador: 4.589.687 bytes, SHA256 `9d19512f92bcdb7fe47a5ff49a975ef574b4d5be0e581603c9f0bc3987643d27`. As dez imagens PNG foram extraídas e vistas antes de editar. Base de comparação: produção `87f9f8457e77e54be45e8f0ab0aae7c275348c1f`.

| Referência vista | Diferença anterior | Resultado |
| --- | --- | --- |
| 1. Entrada do plano | Planejamento era botão separado; título e instrução longos; entrada sem botão explícito | Sete cartões de navegação, título compacto, seleção acessível de múltiplos arquivos e atalho para Histórico. Importador/formatos/parser preservados. |
| 2. Conferência e próxima ação | Os sete indicadores já existiam; lotes gerais exibiam uma lista comprimida | Sete indicadores preservados, contagem de lotes com códigos no título; próximo passo Planejar ligado à importação processada. |
| 3. Arquivo já importado | Histórico sem cabeçalho de contexto e Planejar com rótulo excessivo | Histórico com contexto, download acessível e Planejar na linha da origem existente. |
| 4. Saldo e origem | Máquina/turno depois do saldo; seleção seguida de formulário separado | Origem destacada; data/operação/máquina/turno antes do saldo; quantidade e Programar diretamente por pedido. Bloqueios, pré-requisitos e unidades indisponíveis continuam visíveis. |
| 5. Máquina, turno e capacidade | Fila permitia apenas remover; capacidade apresentada em outro bloco | Edição de data, máquina, turno, prioridade, sequência e carga; capacidade por célula/turno/data compartilhada, com barra e aviso de sobrecarga. Não inventa tempos de ciclo ou término. |
| 6. Revisões do plano | Revisões resumidas em seletor | Tabela paginada de revisões persistentes, vigente/draft explícitos e consulta de cada revisão. R1 continua vigente enquanto R2 é preparada. |
| 7. Integração direta | Link aparecia apenas após existir plano | Origem já permite abrir Acompanhamento existente, mantendo setor, lote geral, batch, revisão e retorno. O modal explicativo do protótipo não foi copiado. |
| 8. Tema claro | Organizações distintas entre proposta e implementação | Mesmos componentes/tokens globais do AC.Prod2; nova hierarquia em claro e escuro, sem mudar estilos globais. |
| 9. Tela pequena | Formulário separado e tabela extensa | Navegação e tabelas rolam em seus próprios limites; ações e entrada responsivas; checagem de overflow do documento. |
| 10. Integração sem repetição | Backend persistente já existia, mas interface não refletia a proposta | Reutiliza IDs/origem/RPCs/views/RLS. Coleta, foco, Kanban, Integridade e Acompanhamento não foram redesenhados. Pedido360 não foi criado. |

Os avisos verdes de apresentação, controles de demo, mock de dados e persistência em localStorage da galeria não foram incorporados ao produto. Embalagem e expedição permanecem no Promob. Os eventos persistentes de salvar/publicar/revisar aparecem na aba já existente Logs do PCP, separados dos eventos de importação e com acesso à revisão.

## Validação e limites

- Lint, typecheck, 1.247 testes unitários, auditoria de dependências de produção/segredos e build local.
- Componente React em 390/1440 px: quantidade entre páginas, limite de saldo, fila editável, salvar/restaurar, segunda aba, validar/publicar, R1 vigente com R2 em rascunho, download pelo callback original e retorno ao Acompanhamento.
- Aplicação completa em 390/1600 px: seleção de dois TSV sintéticos e sete indicadores; Histórico/origem; saldo/programação; capacidade compartilhada 6/8 **sintética**; salvar/restaurar/revisões/eventos; troca de setor; erros distintos de vazio e recuperação.
- Consultas somente de leitura em produção sob papel authenticated confirmam contexto ativado e colunas das views de revisões/auditoria. Não houve nova migração, mudança de ACL ou alteração da Coleta.
- Testes de browser interceptam Auth/HTTP e bloqueiam Realtime e Service Worker no contexto descartável. Não provam sessões Auth/Realtime reais ou download de arquivo operacional. Não executam escrita de pedidos/planos reais, testes de carga ou envios externos.
- O CI do PCP preserva testes SQL isolados e concorrência com Postgres/conexões independentes; adiciona o cenário da aplicação completa sem remover gates.

Capturas anteriores/atuais são exclusivamente sintéticas. Evidência final deve indicar o SHA servido em leoflow.net e o resultado dos checks desse commit; um preview não comprova a publicação de produção.
