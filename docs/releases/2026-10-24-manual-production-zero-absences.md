# Relatório manual: mensagem sem faltas

O print de 19/10/2026, 2º turno, supervisor Cristiano, mostrava `Confira o Absenteísmo: Nenhuma falta registrada`. O parser exigia que toda linha do bloco tivesse pessoa, célula e tipo, rejeitando a frase que o relatório anterior gera quando não existem faltas. Isso bloqueava também as quantidades válidas e o registro automático da imagem.

O parser reconhece a declaração explícita de ausência zero, inclusive `Sem faltas`, pontuação e acentos, sem criar uma pessoa fictícia. Totais são conferidos dentro de cada bloco de absenteísmo, para que um turno sem faltas não seja comparado com as faltas de outro turno. Declarações contraditórias, totais divergentes e ocorrências não reconhecidas continuam exigindo correção.

A importação preserva ausências e afastamentos já salvos, turnos registrados, valores zero e supervisores históricos. O reenvio não soma produção nem repete ocorrências. Não há migração, mudança de permissões ou lançamento de exemplos na base de produção.

## Evidências

- O caso do print falhou antes da alteração e passou depois. A fixture contém somente o trecho visível: data, 2º turno, Cristiano, ATR Sec. Matic com 72 peças, lote 15940 e zero faltas. Outros valores do relatório não foram inferidos.
- 114 verificações locais de parser, mensagem, formulário, serviço de importação, revisão/mesclagem, exportação, leitura de imagem, sessão PCP e notificação. Inclui o relatório completo de Ricardo, com 20 quantidades, sobras, Leroy, ATR e três faltas.
- 23 verificações em PostgreSQL isolado, usando a função de salvamento com o mesmo hash da produção (`dd039d92995ae41f941e0b35ce3ffd20`): ATR no 2º turno persistido, três ausências anteriores mantidas, reenvio sem gravação e nenhum detalhe ATR convertido em produção adicional.
- ESLint dos arquivos alterados e verificação de sintaxe aprovados. A suíte local usa dependências isoladas, sem credenciais, com o setup de DOM/limpeza necessário aos testes; o workflow do repositório mantém seu setup completo e inclui a nova regressão.
- O carregamento PCP em segundo plano, a conclusão notificada uma única vez e a preparação do formulário para a próxima importação já existem no código atual. A suíte da sessão confirma continuidade após desmontar a página, retomada e prevenção de execuções duplicadas.

O GitHub Actions da versão de referência falhava antes de iniciar qualquer passo/runner. Isso é separado do build da Cloudflare, que publicou a versão anterior com sucesso. A confirmação deste release deve usar o SHA do build da Cloudflare e a versão efetivamente servida no domínio.
