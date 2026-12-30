# Auditoria de usabilidade: navegação operacional (29/11/2026)

Skill: `ux-audit` (`.claude/skills/ux-audit`), com revisão de código pela `web-design-guidelines`.
Ambiente: leoflow.net (produção), sessão de administrador, navegador embutido.

```
═══════════════════════════════════════════════════════════
VEREDITO: Incompleto (auditoria parcial, ver Escopo)

Persona: operador/líder de célula no chão de fábrica, com pressa,
         usando tablet ou PC compartilhado e pouco tempo para ler texto.
Telas auditadas: 11 de 50+ rotas (grupo Operação e Consultas)
Larguras: 1440×900 e 768×1024 (tablet)

Portões automáticos: erros de console 0 · avisos 0 · rede 5xx 0
                     layout quebrado 3 (corrigidos) · axe-core não rodado

Achados: Crítico 0 · Alto 3 · Médio 4 · Baixo 3
Corrigidos nesta sessão: 7 · Corrigidos em 26/12/2026: 1 (M3) · Revertido a pedido em 28/12/2026: 1 (M4) · Pendentes: 1 (B3)

TOP 5 (impacto × facilidade):
  1. A1 Kanban sem estilo na navegação por etapas. Tela mais usada no chão
     de fábrica, correção de uma linha.
  2. A2 Consulta no tablet: botão Consultar cobre o Acesso rápido. Bloqueia
     o atalho principal de quem consulta em pé.
  3. A3 Painéis: "Sem registros" escondido atrás do ícone. Aparece em todo
     início de turno.
  4. M1 "Entrar na Produção" desabilitado sem explicar o que falta. Afeta
     as três telas de identificação.
  5. M4 Barra lateral empurra a página ao passar o mouse. Tela "pula" em
     todo deslocamento do mouse até o menu.
═══════════════════════════════════════════════════════════
```

## Escopo e limites

- **Banco de produção:** só ações que não gravam (navegar, clicar no menu, digitar em
  buscas e filtros, abrir detalhes). Ficaram de fora salvar, enviar, concluir e
  excluir, além dos cenários de confirmação destrutiva.
- **Não executado:** axe-core, as 11 situações de estresse, a passagem de revisão por
  subagente e as telas de Gestão, Pessoas e Admin. Pelas regras da skill, isso torna o
  veredito "Incompleto".
- **Telas auditadas:** Painéis, Coleta / Bipagem, Apontamento MES, Kanban, PCP /
  Retaguarda, Marcenaria, Alertas MES, Reposição, Posto de Reposição, Consulta de
  Lotes e Pedidos, Consulta pelo celular (menu).

## Achados

### A1 · Alto · Visual: Kanban: navegação por etapas sem estilo ✓ corrigido
- **Tela:** `/rastreabilidade`, aba Quadro, em todas as larguras.
- **Observado:** "Etapas de produçãoUse as setas…" aparece grudado, o seletor "Ir para
  etapa" é o nativo do navegador, e "Voltar" e "Avançar" ficam soltos, com as setas em
  linhas separadas. As colunas também perdem a borda colorida de cada etapa.
- **Causa:** o redesenho `fec62f8d` trocou o contêiner `kanban-page` por
  `lf-kanban-workspace`. Com isso, todo o `src/styles/kanban-design.css` (escopado em
  `.kanban-page`) deixou de valer.
- **Correção:** `kanban-page` agora fica na raiz do quadro
  (`src/components/traceability/LotKanban.jsx`), o que reativa só as regras do quadro.

### A2 · Alto · Layout: Consulta no tablet: "Consultar" sobre o "Acesso rápido" ✓ corrigido
- **Tela:** `/consulta-pedidos`, entre 768 e 1100 px.
- **Observado:** o botão azul cobre o seletor "Selecione um lote do setor".
- **Causa:** a faixa de busca tem 2 colunas (1fr + 210px), mas o formulário exige cerca
  de 500 px (190 + 180 + botão) e transborda.
- **Correção:** nessa faixa de largura, tipo e número ficam lado a lado e "Consultar"
  vai para a linha de baixo (`consultationBlock1.css`).

### A3 · Alto · Visual: Painéis: "Sem registros" escondido atrás do ícone ✓ corrigido
- **Tela:** `/`, cards Produção, Meta e Atingimento, sempre que ainda não há apontamento.
- **Causa:** o recuo que tira o texto de baixo do ícone usava `> div:nth-child(2)`. Sem
  registros, o segundo filho é `p.report-metric-warning`, e o recuo não se aplicava.
- **Correção:** o seletor passou a ser `> :is(div, .report-metric-warning):nth-child(2)`,
  e o aviso ganhou altura mínima para a nota começar abaixo do ícone
  (`productivity-workspace.css`).

### M1 · Médio · Feedback: botão de entrada desabilitado sem motivo ✓ corrigido
- **Telas:** Coleta, Apontamento MES, Posto de Reposição (`OperationalLoginGate`).
- **Observado:** depois de digitar o nome, "Entrar na Produção" continua apagado e
  nada diz que falta a matrícula.
- **Correção:** uma linha abaixo do botão diz o que falta (nome, matrícula ou dados de
  um colaborador) e está ligada ao botão por `aria-describedby`. O campo de login também
  ficou com o corretor e a maiúscula automática desligados.

### M2 · Médio · Toque: caixas de seleção da Reposição com 16 px ✓ corrigido
- **Tela:** `/reposicao`, fila ativa (tabela e cartões).
- **Correção:** a área de toque foi ampliada para cerca de 36 px com um pseudo-elemento
  invisível, sem mudar o visual.

### M3 · Médio · Layout: Reposição no tablet: filtros empilhados empurram a fila ✓ corrigido (26/12/2026)
- **Tela:** `/reposicao` em 768 px.
- **Observado:** Status, Prioridade e Prazo ocupam uma linha inteira cada, e a primeira
  solicitação só aparece depois de mais de uma tela de rolagem.
- **Correção:** a partir de 640 px, a pesquisa fica numa linha e os filtros dividem a
  seguinte (3 na fila ativa, 4 no histórico). O bloco cai de 300 para 144 px de altura.

### M4 · Médio · Navegação: barra lateral empurra o conteúdo ao passar o mouse · revertido (28/12/2026)

Em 28/12/2026 o dono do sistema pediu de volta o comportamento antigo: ao abrir, o menu empurra a página para que todo o conteúdo continue visível, em vez de cobrir 232 px da esquerda. A mudança de 26/12 só no menu foi revertida; os filtros da Reposição (M3) continuam.
- **Tela:** todas, no desktop.
- **Observado:** a barra vai de 64 para 296 px e empurra a área principal (de 1376 para
  1144 px). Títulos quebram, cards se reorganizam e aparece uma barra de rolagem
  horizontal durante a animação.
- **Correção:** a barra abre **por cima** do conteúdo, com sombra, e o espaço reservado
  fica sempre em 64 px. Os testes e2e agora exigem que a página não se mova.

### B1 · Baixo · Visual: filtro de lote dos Alertas com fonte monoespaçada ✓ corrigido
- `OperationalAlertsPanel.jsx`: remove o `font-mono`, que destoava dos outros quatro
  filtros.

### B2 · Baixo · Descoberta: ajuda "Acesso à Produção" parecia um título solto ✓ corrigido
- O `<details>` com `display:flex` perdia a seta nativa. Agora mostra "Ver orientações"
  ou "Ocultar".

### B3 · Baixo · Fadiga de alerta: 1.100 alertas pendentes e selo "99+" fixo — pendente (processo)
- Com 1.100 pendentes em 28 páginas, o selo não sinaliza nada de novo. Sugestão:
  revisar regras de alerta ou separar "novos desde o meu último acesso".

## Observações de código (web-design-guidelines)
- A tela inicial já baixa o `jspdf` antes de alguém pedir um PDF. Vale carregar sob
  demanda, como foi feito com o Copilot.
- Escopos de CSS sem elemento vivo: `productivity-layout-support/extra` (janela
  Layout), `lf-consultation-target-panel`, `lf-shift-card`. Revisar na próxima rodada.

## Segure isto nas mãos
O Leo Flow passa a sensação de uma ferramenta séria e bem pensada para o chão de
fábrica: as telas de identificação são claras, o PCP guia por etapas numeradas e a
Consulta mostra o progresso de cada lote de forma escaneável. O que estraga a
experiência não são decisões ruins, e sim pontas soltas de redesenho (o Kanban que
perdeu o estilo, o card que esconde o próprio aviso, o botão que cobre o vizinho no
tablet). São coisas que um operador percebe como "o sistema está quebrado", mesmo
quando os dados estão certos. Com essas pontas presas, a próxima melhoria de conforto
é a barra lateral parar de empurrar a tela.

## Próxima rodada
1. Grupos Gestão, Pessoas e Admin.
2. axe-core por página e as 11 situações de estresse, num ambiente de teste
   (prévia da branch) para poder salvar e enviar sem tocar em dados reais.
