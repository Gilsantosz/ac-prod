# Programas de usinagem das colunas P e Q

O código da peça/Item (N) não é o programa de usinagem. P fornece o lado A,
Q fornece o lado B e O/Y continuam identificando a peça física. Quando A
está vazio, o código principal usa B; quando ambos estão vazios, não é criado
um código de barras de usinagem a partir do Item, módulo, imagem ou rastreio.

A importação CSV/Excel mantém o Item e a identidade interna anteriores, mas
envia os dois programas separadamente. Uma normalização no servidor protege
também importações retomadas por clientes antigos. Os programas ficam nos
campos `machining_side_a`, `machining_side_b`, `machining_code` e
`machining_source`. Alterações na origem se propagam às peças e reposições;
tentativas de sobrescrever o programa com N são corrigidas pela origem PCP.

A migração `20261020001236_pcp_machining_columns_pq` foi aplicada em transação
única e registrada no histórico. Foram reconciliadas 17.766 origens e 17.773
peças, incluindo sete reposições. Houve 15.206 diferenças no código principal
antigo. A conferência após a aplicação encontrou zero divergências de origem,
peça ou reposição. Os 24 registros legados sem origem PCP permanecem sem
programa inferido; precisam da origem original para validação.

Os valores anteriores estão em `private.pcp_machining_repair_v1`, protegidos
por RLS e sem concessões de acesso público. O aviso informativo de RLS sem
política é intencional: a tabela de auditoria usa negação por padrão. ACLs,
opções de segurança das views e permissões/configuração das funções existentes
foram preservadas. A transação verificou que nenhum campo operacional,
identificador físico, Item, roteiro, estado ou baixa foi alterado, exceto o
horário de atualização dos cadastros corrigidos.

Consulta, Integridade do Lote, busca de reposições, cards, desenhos, etiquetas
e relatório PDF usam os campos de programas. A busca considera A e B e
mantém códigos compartilhados entre peças sem tratá-los como etiqueta física.
O Item dos relatórios externos continua usando N para conciliação. Sua
apresentação foi separada da usinagem e a assinatura de equivalência passa
a considerar os dois lados, evitando equiparar peças com programas B distintos.

Quando há A e B, a etiqueta imprime um símbolo Code 128 por lado, com altura
de 12 mm, módulo de 0,254 mm e áreas de silêncio preservadas. O desenho é
acomodado acima da faixa dos programas. Rastreabilidade, tamanho físico,
Arial Black e campos simples continuam sendo usados. Com somente um programa,
o símbolo usa a faixa habitual. O relatório A4 também apresenta ambos os lados.

Validação: 115 testes de cliente/componentes e contrato de banco; 24 verificações
Postgres, incluindo idempotência, proteção de importação antiga, lado B isolado,
ausência de programas, reposições, permissões e manutenção das views. Leitura
dos três símbolos em seis combinações de PDF/DPI, incluindo 203 e 300 dpi,
alimentação horizontal e vertical e identificadores no limite de largura.
Os testes de impressão são de renderização, sem ensaio físico na Zebra.
