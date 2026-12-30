# Assistência técnica, complemento, trava das etapas e carregamento

## Carregar assistência ou complemento (PCP / Retaguarda → Importar arquivos)

1. Escolha **Assistência técnica** ou **Complemento** e selecione o mesmo arquivo do lote original, com os mesmos códigos.
2. A prévia mostra o lote original, sua situação e o nome da ordem nova (`90001-AT1`, `90001-CP1`; a segunda vira `-AT2`).
3. Confirme. Só a identificação gravada (lote, pedido, código da peça) recebe o sufixo. Desenho, usinagem e imagem ficam iguais.

O lote original não é reaberto nem alterado. A etiqueta física continua com o código de 8 dígitos: a leitura desse código vai para a peça refeita que está em aberto. Sem nenhuma em aberto, vai para a refeita mais recente, que já consta como coletada. A Consulta mostra a original e a refeita ao buscar o mesmo código.

O CSV da Embalagem pode trazer o lote original; o servidor vincula à ordem que está aberta na tela.

## Trava das etapas (Configurações → Trava das etapas)

| Situação do lote | Lote comum | Assistência / complemento |
| --- | --- | --- |
| Padrão | Etapas obrigatórias | Sem trava |
| Pode mudar? | Sim, com motivo | Sim |

Em um lote **sem trava**:

- a coleta na **Embalagem** é aceita e dá baixa automática nas etapas anteriores que faltam;
- a coleta em outro posto também é aceita, e as etapas anteriores continuam pendentes;
- a baixa automática não conta como produção de Corte, Bordo, Furação ou outro posto, porque ninguém coletou ali;
- voltar para **Etapas obrigatórias** vale para as próximas leituras e não desfaz baixas já feitas.

Cada mudança fica registrada em Logs do Sistema com quem mudou, quando e o motivo.

## Carregamento (Operação → Carregamento)

1. Escolha o lote e a carga. A tela separa o que já foi carregado, o que está embalado na doca e o que falta embalar.
2. **Concluir carregamento** grava as peças embaladas como carregadas e baixa o PDF. Uma carga incompleta pode sair em mais de uma viagem; só entra o que ainda não saiu.
3. **Reabrir** exige motivo e devolve as peças daquela viagem para a doca.

### Relatório de embalagem

**Relatório de embalagem**, em cada carga, e **Relatório de embalagem do lote**, no topo, trazem tudo o que já foi embalado, tenha saído no caminhão ou não. Só consultam: não concluem nem mudam a carga, e servem também para quem tem apenas permissão de consulta.

O cabeçalho é da embalagem: situação (em andamento ou concluída), peças embaladas do total, início e última embalagem e quem embalou. Volumes fechados, local de armazenagem e conferência saem em branco para preencher à mão. Depois vêm os totais, o resumo por carga (no lote), por operador e por pedido, a etapa em que estão as peças que faltam, as peças embaladas com campo de conferência e as assinaturas.

"Embalagem concluída" só aparece quando todas as peças foram embaladas. Peça que saiu no caminhão sem leitura na Embalagem conta como não embalada, com aviso no relatório.

### Compartilhar sem baixar

**Compartilhar**, ao lado do relatório de embalagem (carga e lote) e do relatório de carregamento de cada viagem, abre a lista de aplicativos do aparelho (WhatsApp, e-mail, Drive) com o PDF, sem baixar. Depois de concluir uma carga, o aviso na tela também traz Compartilhar.

O navegador só aceita o envio até 5 segundos depois do toque. Por isso a tela já deixa o gerador de PDF carregado; se mesmo assim o arquivo demorar, aparece "Relatório pronto para enviar" para tocar de novo. Se o aparelho recusar o PDF com um toque válido, a tela mostra o motivo que ele deu, com o navegador e a versão, e oferece as páginas em imagens (até 10; acima disso não envia, para o relatório não ir pela metade).

O Samsung Internet recusa PDF: visto na versão 31, com "Permission denied". Nele a tela também oferece **Abrir no Chrome**, que abre o mesmo lote; na primeira vez a pessoa entra com o usuário dela. Onde o navegador não envia arquivos, como o Firefox no computador, a tela explica e oferece baixar. O LeoFlow não cria link público nem guarda cópia do PDF, e não sabe para quem o arquivo foi enviado. A prévia do carregamento só pode ser baixada, para não circular como se fosse o relatório da carga concluída.

### Relatório de carregamento

O PDF traz carga, lote, viagem, data e responsável, totais, resumo por pedido, peças por pedido com campo de conferência, peças que faltaram, observações e assinaturas. Transportadora, motorista, placa, lacre, volumes e peso saem em branco para preencher à mão quando não forem informados na conclusão. O destino só aparece se estiver cadastrado no pedido.

## Banco

- `20261229180000_pcp_rework_batches_and_stage_release_v1.sql`
- `20261229181000_packaging_load_completion_v1.sql`
- `20261229220000_packaging_packed_report_v1.sql` (só consulta)

Ensaios (tudo dentro de uma transação desfeita no fim): `supabase/tests/pcp_rework_stage_release.sql`, `packaging_load_completion.sql`, `packaging_packed_report.sql` e `pcp_rework_real_collection.sql`.

Para desfazer, volte a versão do site e rode os arquivos de mesmo nome em `supabase/rollbacks/`, do mais novo para o mais antigo: relatório de embalagem, carregamento e assistência. Leia o início de cada arquivo antes: ele diz o que acontece com assistências já carregadas.
