# Operadores compactos — 11/10/2026

A Gestão de Operadores usa cartões menores e uniformes. Nome e login ocupam uma área própria, com os selos em outra linha. A grade tem uma coluna no celular, duas em telas intermediárias, três a partir de 1.180 pixels e quatro a partir de 1.480 pixels. A lista mostra 12 registros por página e permite escolher 24 ou 48. Busca e filtros são aplicados antes da paginação, incluindo os operadores das outras páginas.

Cadastro e edição têm largura máxima de 580 pixels, altura limitada à janela, rolagem interna e ações no rodapé. O histórico de acessos também foi compactado. O rodapé reserva espaço à direita para impedir que o botão flutuante do Copilot cubra a paginação. O fluxo de matrícula, autorização, vínculos e confirmação de exclusão permanece aplicado.

O atalho da aba Vínculos usava o mesmo cache para linhas simples e para operadores com relações. Na transição, os cartões podiam aparecer sem célula ou máquina antes de terminar a consulta. A consulta detalhada agora usa uma chave própria; cartões e cadastro aguardam operadores, células e máquinas. Falha no catálogo é exibida como erro e impede a abertura do cadastro. As mutações invalidam as duas listas.

## Evidências locais

- Vinte testes unitários direcionados aprovados: carregamento/erro do catálogo de células, projeção de setor, regras de células e importação de metas.
- Quinze cenários de navegador aprovados com HTTP Supabase inteiramente interceptado e dados sintéticos. Incluem o atalho com cache simples e consultas detalhadas atrasadas, preservação dos vínculos ao editar, 27 operadores, paginação e filtros, além dos cenários de células/metas e isolamento entre LSM e CS.
- Após reduzir o espaço vazio, a validação encontrou o Copilot cobrindo Próxima página em 1.586 pixels. Foi reservado espaço no rodapé, sem forçar o clique nem remover o assistente. Os três cenários de 390, 1.280 e 1.586 pixels foram aprovados novamente no pacote estático, incluindo tema escuro.
- Uma tentativa em servidor de desenvolvimento falhou na recompilação de módulos antes do login; não foi utilizada como aprovação. A repetição final usou o pacote estático e manteve o timeout dos testes.
- Lint, tipos, build, auditoria estática do rollout e verificação de segredos aprovados.

As verificações em ambiente real são de leitura. Não há migração ou mudança de registros produtivos, credenciais, destinatários e agendamentos. Reversão: reverter o commit e republicar o pacote anterior.
