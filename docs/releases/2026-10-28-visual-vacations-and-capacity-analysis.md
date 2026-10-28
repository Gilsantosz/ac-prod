# Férias visuais e análise de capacidade

## Aprovação sem bloqueios de RH

O modal de Aprovar e lançar exigia homologações, calendário, saldo e documentos
do fluxo de RH. A prontidão da interface agora mantém essas verificações como
avisos. A operação explícita `vacation/approve_visual` passa pelo comando
operacional existente: conserva permissões de aprovação, equipe/setor, revisão,
idempotência e auditoria. Ela aprova o mesmo registro no controle visual, sem
fabricar documentos, homologar referências ou movimentar o ledger de RH.

Datas fora do período aquisitivo/concessivo recebem `approval_kind=emergency`,
calculado novamente no servidor. O responsável, a data e a decisão emergencial
ficam no histórico. Ausência de referência é um aviso, não um bloqueio. Os
registros já existentes não são alterados pela migração. Edição e cancelamento
de novas aprovações visuais permanecem no editor operacional.

A coluna Período mostra texto e cor: em andamento verde, concluída azul,
cancelado vermelho e agendado laranja. Cancelamentos não aparecem como rascunho.

## Geração automática de sugestões

A página Planejamento oferece uma janela configurável de até 366 dias, duração
de 1 a 61 dias e seleção de uma pessoa ou da equipe filtrada. O motor testa cada
início possível, prioriza as referências aquisitivas/concessivas e reduz a
sobreposição de férias por célula e turno com uma heurística determinística.
Planejamentos já salvos e afastamentos integrais entram na comparação; uma
pessoa é descontada apenas uma vez. Planos existentes são preservados.

O resultado mostra equipe mínima antes/depois por célula/turno e por sugestão,
incluindo perda total de cobertura e referências ausentes. A comparação mede
pessoas, sem inventar produção em peças ou horas. A sugestão só é persistida
após Revisar para salvar; mudanças na revisão ou autorização invalidam a prévia.

## Análise detalhada sem bloquear a interface

Pessoas e capacidade executava a projeção operacional em cada render e o
snapshot detalhado dentro do hook compartilhado, ambos na thread da interface.
A página agora solicita os dados sem calcular esse snapshot no hook e entrega
as projeções a um Web Worker exclusivo. Nenhuma outra página tem sua política
de consulta alterada. Os cálculos usam os mesmos módulos canônicos, com a
importação pura da análise de metas separada do cliente Supabase.

O Worker é terminado ao concluir, trocar filtros/conta/setor, fechar a análise
ou sair da página. Um prazo de 20 segundos e tratamento de falha local evitam
espera sem resposta. Resultados antigos são rejeitados por identidade do dado e
do contexto. Um erro do cálculo detalhado preserva os resultados operacionais.
O quadro de impacto reaproveita o resultado pronto em vez de calcular de novo.

## Validação

- 149 testes de domínio, gerador, interface e ciclo de vida do Worker.
- 305 verificações PostgreSQL isoladas: 148 base, 38 operadores, 51 supervisores,
  41 navegação operacional e 27 novas verificações de aprovação visual.
- Migração ensaiada em produção dentro de uma transação revertida: aprovação
  emergencial confirmada, sem alterar o ledger nem os registros existentes.
- Build isolado do Worker aprovado; bundle de 52,26 kB, sem cliente de rede.
- ESLint dos componentes, páginas, hook e Worker alterados aprovado.

A migração registrada é `20261028152214_vacation_visual_approval`. Sua aplicação
e reversão verificam a definição anterior das três funções antes de modificá-las.
As ACLs, as pessoas, as férias e os históricos são preservados. O workflow de
Pessoas passa a executar os novos testes em mudanças futuras.
