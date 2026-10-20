# Interatividade das páginas — 20/10/2026

Repositório: `Gilsantosz/ac-prod`, produto LeoFlow, domínio `leoflow.net`.
Base verificada: `c7ef5799e79333256f80e4954efcca354ee6bf88`.

## Causas e correções

1. O aplicativo importava quase todas as páginas no módulo inicial. Agora cada
   página tem importação dinâmica estável, com fronteira de carregamento e erro
   dentro do layout. O menu e o workspace permanecem montados durante a espera.
   Mudar apenas filtros na URL não remonta a página. RBAC, setores e aliases
   continuam na mesma ordem de validação.
2. Na Consulta, o estado de rede `isFetching` também bloqueava seleção, detalhes,
   paginação e documentos. Leituras normais de fundo agora preservam o snapshot
   completo do mesmo lote/filtro, sua seleção e o horário confirmado. Alterações
   reais exigem nova composição; negação de acesso, alvo diferente e erro na
   reconfirmação do CSV continuam impedindo documentos inconsistentes.
3. Relatórios de Produção podem exportar o objeto confirmado enquanto atualizam
   em segundo plano. O PDF de Tendência ainda aguarda atualização, porque seu
   exportador usa captura do DOM. Trocar filtros não reutiliza o relatório anterior.
4. CSV e XLS/XLSX PCP eram decodificados no processo da página. A leitura passa
   para worker de módulo; a validação restante cede a interface a cada 250 linhas,
   identifica cada linha uma vez e agrega totais na mesma passagem. Cancelamento
   e identidade da sessão impedem resultado tardio em outro setor. O runner de
   importação já confirmado continua independente da tela.
5. O primeiro `SUBSCRIBED` do Realtime invalidava consultas recém-carregadas.
   Essa segunda leitura desnecessária foi removida. Reconexão e recuperação por
   foco/rede/watchdog permanecem ativas.
6. O PWA podia ativar atualização e recarregar telas em uso. Atualizações aguardam
   o fechamento das abas anteriores, preservando estado e chunks do release.
   Recuperação automática permanece restrita a boot falho/vazio e não interrompe
   outra aba saudável.
7. Ao expandir a sidebar desktop, títulos e controles mudavam a altura dos
   grupos e o alvo sob o cursor: o centro do ícone Reposição passava a apontar
   para Alertas MES. Títulos usam o intervalo entre grupos e setor/rodapé mantêm
   alturas estáveis. A largura expandida e a navegação móvel são preservadas.

## JavaScript inicial

Build local de produção com os mesmos parâmetros, antes e depois das mudanças.
Tamanhos em MB decimais, sem compressão:

| Medida | Base | Correção |
| --- | ---: | ---: |
| Módulo de entrada | aproximadamente 4,21 MB | aproximadamente 0,70 MB |
| Grafo estático inicial, incluindo dependências | aproximadamente 5,05 MB | aproximadamente 1,54 MB |

Isso representa aproximadamente 83% a menos no módulo de entrada e 70% a menos
no JavaScript inicial a analisar. São tamanhos de build, não uma medição de tempo
de resposta ou capacidade de produção. O precache offline baixa módulos de fundo
e não faz parte da medida de parsing inicial.

Reprodução e orçamento de regressão:

```sh
npm run build -- --manifest
npm run check:page-loading
```

O orçamento percorre imports estáticos do manifesto e falha acima de 800.000
bytes no módulo inicial ou 1.700.000 bytes no grafo inicial. Bibliotecas de
planilhas e documentos continuam disponíveis por carregamento sob demanda.

## Evidência e limites

- [Matriz de páginas, aliases, worker PCP e controles locais](page-interactivity-validation.md).
- [Ciclo real do PWA e recuperação Realtime](page-interactivity-pwa-validation.md).
- Testes de Consulta exercitam espera de rede, seleção/detalhes/documentos,
  mudança de alvo/filtro, falha transitória, aplicação de CSV e acesso negado.
- Testes de PCP verificam CSV/Windows-1252/XLSX, limites, cancelamento, troca de
  setor, substituição de fonte e retomada. Worker e caminho alternativo usam o
  mesmo parser protegido. Sem suporte a Worker, a compatibilidade ainda lê no
  processo da página e não oferece a mesma garantia de isolamento de CPU.
- A execução completa inicial revelou 14 expectativas antigas em oito arquivos,
  reproduzidas também numa extração limpa da base `c7ef5799`. Somente esses
  contratos de testes foram atualizados: Item N separado de P/Q, rótulos atuais
  e uma atualização para cada projeção CSV ativa (dia e histórico). As regras
  de negócio não foram alteradas para satisfazer os testes.
- Os testes de navegador usam identidades e dados sintéticos, bloqueiam rede
  externa e não confirmam importações nem outras alterações em produção.

As correções não alteram regras de conciliação, leituras de produção, RLS,
credenciais, esquema do banco ou plano de infraestrutura. Não constituem teste
de carga ou promessa de latência constante sob qualquer volume. Impressão física
na Zebra e integrações externas exigem validação no equipamento/serviço próprio.
