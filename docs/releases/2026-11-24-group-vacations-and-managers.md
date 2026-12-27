# Planejamento de férias em grupo e vínculo de gestor

A ação “Simular e planejar férias” oferece “Selecionar vários colaboradores e sugerir datas”.
O grupo tem um período permitido, de até dez anos, e uma linha por colaborador.
Consultas maiores são divididas em intervalos de até 366 dias, com verificação de
setor, permissões e revisão antes de combinar os dados. O saldo cadastrado tem
precedência; períodos derivados da admissão são identificados como estimativas.

As sugestões priorizam os prazos concessivos mais próximos e procuram reduzir
saídas simultâneas na célula e no turno. Todo o descanso deve caber na janela
permitida e no período concessivo. Edições manuais passam pelas mesmas travas.
O usuário pode escolher outro período aquisitivo, editar o início e informar
0 a 30 dias. Zero adia a pessoa sem criar ausência, abono ou registro.

Se restarem dias que caibam no limite de um terço do direito, descontados os
abonos existentes, aparece a pergunta individual sobre a opção do empregado.
Por exemplo, saldo de 30 e descanso de 20 oferece 10 dias de abono. “Não” mantém
os dias no saldo; a venda só integra o payload após “Sim”. Alterar a duração ou
a referência limpa essa escolha. A interface não produz documentos de RH.

A análise usa todas as propostas juntas, deduplicando pessoas na cobertura e
comparando a capacidade de cada data/recurso/unidade antes e depois do grupo.
Os dias vendidos não são ausências. Sem jornadas, calendário, modelo ou amostra
comparável, a tela informa a pendência. A heurística de datas usa cobertura;
não promete otimização global da produção nem transforma pessoas em peças.

Salvar consulta novamente a base e cria planejamentos pelo comando autenticado
existente, preservando vínculo e período. O envio é sequencial e interrompe na
primeira resposta não confirmada. Linhas confirmadas não são reenviadas e os
dados do envio ficam bloqueados para repetir a mesma operação. O sucesso parcial
é explícito. A aprovação continua separada.

“Vincular supervisor” passa a “Vincular gestor”. A migração
20261124150000_people_supervisor_manager_roles permite apenas perfis ativos
admin, manager e supervisor vinculados ao setor, tanto na lista quanto no
comando. Operator, viewer e quality_manager ficam excluídos. A autoridade para
atribuir vínculos, o acesso existente, as revisões, a auditoria e os vínculos
salvos permanecem sob as regras atuais.

Referência para a opção de abono: CLT, art. 143,
https://www.planalto.gov.br/ccivil_03/decreto-lei/del5452.htm
e TST, Tema 272,
https://www.tst.jus.br/documents/d/guest/irr272-1-pdf
(consulta em 24/11/2026). Os prazos, fracionamento e documentos continuam sujeitos
à conferência do responsável no fluxo de aprovação.

Validação: testes de domínio, componente, capacidade conjunta, mesclagem de
consultas e PostgreSQL com perfis sintéticos; suíte People and capacity no PR.
A migração deve preceder a publicação da interface do vínculo de gestor.
