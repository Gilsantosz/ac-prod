# Importação PCP e atualização de imagens

A importação do perfil Embalagem tinha chamadas reais de 50 linhas demorando
41–53 segundos e duas falhas por timeout em aproximadamente 55 segundos.

## Correções

- A variável de trigger `TG_TABLE_NAME` mantém a collation C mesmo após `::text`.
  Ao propagar essa collation para consultas de propriedade do setor, a busca
  deixava de usar a primeira chave do índice composto. A trigger agora usa a
  collation declarada dos identificadores. As regras de autorização são iguais.
- A RPC reutiliza pedidos/lotes já validados e bloqueados dentro da mesma chamada.
  Clientes/projetos diferentes continuam passando pelas verificações originais.
- Um índice cobre a busca da peça por sua origem PCP, incluindo a ordenação usada
  pelo sincronizador e pelo importador.
- Alterar apenas `edge_meters`/`updated_at` não sincroniza o estado produtivo da
  peça. Antes, calcular B1 transformava peças planejadas em `in_progress` e
  recalculava o lote para cada peça. Transições produtivas continuam sincronizadas.
- O painel de imagens usa uma coleção vazia estável. Antes de selecionar um CSV,
  uma nova coleção em cada renderização realimentava o efeito da galeria.
- Erros de leitura/verificação aparecem no arquivo correspondente; um arquivo
  rejeitado não recebe a mensagem de leitura concluída.

## Evidência de produção

Os ensaios funcionais criaram dados sintéticos em transações desfeitas ao final,
com a identidade/permissões do perfil Embalagem e o setor LSM. Não houve alteração
de plano ou compute, envio de mensagens, coleta real ou dados sintéticos persistidos.

| Operação SQL | Antes | Depois |
| --- | ---: | ---: |
| Importar 10 linhas com o mesmo contexto | 9.726 ms | 679 ms |
| Importar/finalizar 50 linhas | erros reais em ~55 s; sucessos reais em 41–53 s | 1.620–1.744 ms no ensaio controlado |
| Aplicar B1 a uma imagem com 50 peças | 5.909 ms; nenhuma peça preservada como planejada | 203 ms; 50 planejadas preservadas |

A comparação de 10 linhas usa o mesmo ensaio antes/depois. O histórico real de
50 linhas tem dados distintos e não constitui comparação idêntica. Estes são
tempos SQL, sem upload de bytes, latência de rede ou renderização do navegador.
Não demonstram SLO de coleta nem homologação de concorrência.

Leitura autenticada do lote 15855: 37 pedidos, 2.676 peças e 2.676 códigos de
usinagem; hash da identificação igual ao resultado administrativo. Consulta SQL
completa em 962 ms nessa medição, sem afirmar latência total da página.

Cada migração tem guarda de fonte/metadados, é reaplicável e tem rollback exato.
As permissões dos cadastros não foram ampliadas. Os testes cobrem isolamento de
setores, usuário inativo, contexto sem seleção/forjado, conflitos de cliente,
reenvio idempotente, dados das peças, atualização B1 e transições produtivas.

Referências: [collations e índices no PostgreSQL 17](https://www.postgresql.org/docs/17/indexes-collations.html)
e [collations em variáveis PL/pgSQL](https://www.postgresql.org/docs/17/plpgsql-declarations.html#PLPGSQL-DECLARATION-COLLATION).
