# Painel de baixas por CSV e etiquetas

O painel falhava ao consultar `get_dashboard_external_completion_metrics_v1`, deixando os indicadores em “Base indisponível”. O plano real cruzava raízes do mesmo pedido antes de restringir a decisão à peça. No diagnóstico de 18/10, 2.096 decisões provocaram 134.709 combinações descartadas e 1.270.802 acessos a blocos somente no acesso às raízes; a consulta completa levou 21.004 ms.

A migração `20261019011500_dashboard_external_completion_metrics_bounded.sql` materializa as peças autorizadas, as decisões processadas e a associação por ID antes de validar os snapshots e vincular a raiz. A projeção intermediária das quantidades carrega somente os campos usados nas agregações. Os controles de perfil, setor, lote, célula, evidência, sobreposição manual e leitura real continuam ativos. Não há alteração de limites de tempo, compute ou plano.

A resposta anterior e a otimizada foram comparadas com os mesmos dados reais e contexto autenticado LSM: JSON idêntico, MD5 `48c17a33b77ff51f2bc17435e50a9471`. O plano otimizado levou 1.738 ms; a chamada autenticada da função aplicada levou 1.650 ms. São medições de uma consulta de painel com a base atual, não um teste de capacidade ou uma homologação do tempo das coletas.

O lote 15921 tem 2.096 peças finalizadas e 7 faltantes. As 9.480 operações aditivas se distribuem em Corte 2.096, Bordo 1.797, Furação 1.283, Usinagem CNC 96, Marcenaria 16, Separação 2.096 e Embalagem 2.096. Uma peça pode concluir várias operações. Metros B1 conhecidos somam 1.617,20997 m em 903 peças; 894 peças de Bordo permanecem sem metragem comprovada. As demais bases somente em prévia não geram baixa nem volume produtivo.

As etiquetas de reposição usam o mesmo PDF vetorial de 105 × 90 mm da consulta. A prévia e a impressão deixam de acrescentar `REPOSIÇÃO`, o identificador REP e a via às observações. Os recibos de impressão e motivos de reimpressão continuam no histórico interno. Avisos reais de bloqueio, códigos, data/hora e advertência de desenho não oficial permanecem.

O aviso de origem dos dados fica em uma linha neutra, “Informações das baixas por CSV”, com explicações, cobertura B1 e área de corte recolhidas. O usuário pode abrir e fechar os detalhes. O aviso inteiro, inclusive seus estados de carregamento e erro, não é renderizado no modo TV; os dados de baixas continuam alimentando os cards e gráficos.

Validação: regressões SQL da projeção e rollback; cenários de permissões e raiz de outro setor; testes do modelo, prévia, PDF real e auditoria da impressão; regressões operacionais e de progresso parcial; lint, tipos e build. A migração verifica o corpo, dono, configuração e ACL existentes e inclui rollback protegido que restaura a função anterior sem excluir dados.

Produção: projeto `ac-prod` / `uozuzdfvnufsjsonswag`, migração registrada `20261019004355`, função otimizada com MD5 do corpo `85632dd452e4f318db944d762b76b862`. O wrapper público e os grants continuam idênticos. A tela em produção foi atualizada e voltou a mostrar as operações por célula e a cobertura B1.
