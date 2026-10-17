# Exclusão de lotes PCP e arquivos

## Comportamento

- O histórico mostra uma ação textual “Excluir lote”. Continua ativa apenas para administradores/gestores com edição do PCP. Outros perfis veem a ação desabilitada com o motivo; `manage_pcp` sozinho não amplia a autorização.
- Sem produção registrada, a RPC exclui os dados e grava, na mesma transação, um recibo e um manifesto com bucket, caminho exato e UUID de cada objeto. Inclui imagens ainda sem metadados sob o UUID exato do lote e arquivos locais explicitamente associados.
- Com produção registrada, o resultado continua sendo cancelamento com preservação das coletas, original e imagens. A interface explica essa diferença antes de confirmar e após a resposta.
- Storage é removido pela API autenticada, depois do commit, em grupos de até 100. Não há `DELETE FROM storage.objects` na migração. Cada grupo é confirmado no catálogo do servidor antes de ser considerado concluído.
- Falha de rede, sessão, RLS ou remoção mantém o manifesto pendente. A ação “Concluir limpeza de arquivos” reaparece após recarregar a página. Não há limpeza automática de lotes históricos nem uso de credenciais privilegiadas no navegador.
- Arquivos compartilhados continuam preservados; UUID do objeto, autorização e setor são revalidados. Caminhos registrados pelo manifesto não podem ser reutilizados por um novo upload/importação.
- Vínculos mistos, mudança de pais durante bloqueio, setor incorreto, retenção legal e metadados compartilhados falham sem exclusão parcial. O fallback destrutivo do navegador foi removido.
- A retenção de backups existente também continua valendo: gestores não podem excluir backups antes de `expires_at`; a exceção administrativa já existente permanece. O erro explica o prazo e confirma que o lote, os dados e os arquivos foram mantidos, sem remover Storage nem contornar a regra.

## Estruturas e limites operacionais

A migração cria três tabelas privadas: `pcp_batch_deletions` (recibos), `pcp_storage_cleanup_files` (objetos e confirmação), `pcp_delete_call_scope` (autoridade transitória da chamada, esvaziada antes de retornar e revertida em falhas). Nenhuma concede acesso direto a anon/authenticated.

A implementação anterior de exclusão é movida para função privada sem acesso de clientes. Seu corpo implantado está fixado por MD5 de `prosrc`; qualquer divergência aborta a migração para revisão. Os novos endpoints públicos autenticados só permitem consultar/concluir os manifestos do setor autorizado. As políticas Storage mantêm as restrições de objeto mesmo diante das políticas administrativas antigas.

São utilizados bloqueios de linhas e advisory locks por caminho exato. Não há bloqueio de escrita de tabelas inteiras. O wrapper, a proteção de referências e o bloqueio do pai de uploads usam `lock_timeout=2s`: contenção resulta em erro/reversão, sem fallback. Esse limite vale por espera por bloqueio, não é promessa de tempo máximo total. Os registros auxiliares têm guarda BEFORE DELETE contra vínculos mistos tardios, por contexto privado da transação.

A própria transação de instalação usa `SET LOCAL lock_timeout='2s'` e `statement_timeout='30s'` para limitar espera dos comandos DDL; falhas abortam a migração inteira. Esses limites locais não alteram configurações permanentes do banco.

Não há limpeza remota de arquivos externos no Google Drive, alteração de histórico produtivo, purga do lote de teste de 40 peças, nem migração de dados de futuros CSVs pendentes. Não se deve remover as tabelas de manifesto durante um rollback de frontend: manifestos pendentes precisam continuar disponíveis até sua conclusão.

## Validação local

```sh
node tests/pcp-deletion/database.mjs
node --test tests/pcp-deletion/service.test.mjs
npm run typecheck
npm run build
```

O teste PostgreSQL usa PGlite descartável e o corpo real da RPC capturado apenas por leitura em 17/10/2026. Fixtures sintéticas cobrem cascata/manifesto, paginação, autorização/setor, cancelamento, histórico, original compartilhado, imagens homônimas entre lotes, ausência de objeto, no-op RLS, erro transacional, identidade substituída, vínculo misto e guarda tardia de exclusão. O trigger real de retenção de backups também é reproduzido: rejeição atômica do gestor com backup vigente, exceção administrativa existente e exclusão permitida após vencimento. A fixture não reproduz todos os triggers e tabelas de produção. Execução concorrente entre transações de um PostgreSQL real continua sendo um gate separado antes do release.

`tests/e2e/pcp-deletion.spec.js` prepara três cenários inteiramente mockados: cancelamento, falha da RPC e retomada de Storage depois de recarregar. Nenhuma requisição Supabase real é permitida. No executor de elaboração, Chromium não chegou a abrir por restrição de IPC, e a escalada falhou na preparação do ambiente. Esses três testes de navegador estão preparados, mas não foram executados com sucesso.

Aplicar a migração e publicar o frontend requerem autorização e revisão próprias. Este patch não executa essas ações.
