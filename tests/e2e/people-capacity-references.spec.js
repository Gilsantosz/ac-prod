import { test, expect } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { capacityReferenceFixture, CAPACITY_REFERENCE_QUERY } from './people-capacity-reference-fixture';

test.use({serviceWorkers:'block'});
for(const config of [{width:1440,height:1000,theme:'light'},{width:1440,height:1000,theme:'dark'},{width:390,height:844,theme:'light'},{width:390,height:844,theme:'dark'},{width:1288,height:744,theme:'light'}]) {
  test(`referências de pessoas e capacidade ${config.width} ${config.theme}`,async({page})=>{
    test.setTimeout(90000);
    await page.setViewportSize({width:config.width,height:config.height});
    await page.clock.setFixedTime(new Date('2026-11-02T12:00:00Z'));
    const {writes,state,engine}=await capacityReferenceFixture(page,config.theme);
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    const phase=process.env.DESIGN_BLOCK3_PHASE||'after';
    const path=`docs/design-block3/capacity/${phase}`;await mkdir(path,{recursive:true});
    const referenceOnly=process.env.DESIGN_BLOCK3_REFERENCE;
    const routes=[['reference-3',`pessoas-capacidade?${CAPACITY_REFERENCE_QUERY}`],['reference-1',`pessoas-analise?${CAPACITY_REFERENCE_QUERY}`],['reference-11',`capacidade-turno?${CAPACITY_REFERENCE_QUERY}`]].filter(([id])=>!referenceOnly || id===`reference-${referenceOnly}`);
    const receipt=[];
    for(const[id,route]of routes){
      if(config.width===1288)await page.setViewportSize({width:1288,height:id==='reference-11'?750:744});
      await page.goto(route);
      await expect(page.locator('main.people-page')).toBeVisible();
      await expect(page.getByText('Carregando a base autorizada do setor...', {exact:true})).toHaveCount(0);
      if(id==='reference-11'){
        // Página Capacidade: painel do turno calculado pelo motor (dia e turno atuais do relógio fixo).
        await expect(page.getByRole('heading',{level:1,name:'Capacidade',exact:true})).toBeVisible();
        await expect(page.getByText('Gargalo: Corte',{exact:true})).toBeVisible();
        await expect(page.getByRole('table',{name:'Máquinas do turno'}).getByRole('row')).toHaveCount(2);
        await expect(page.getByRole('table',{name:'Máquinas do turno'})).toContainText('Máquina sintética de corte');
        await expect(page.getByRole('button',{name:/Exportar/})).toBeEnabled();
      }
      if(id==='reference-1'){
        await expect(page.getByRole('img',{name:'Gráfico de rosca das situações de férias'})).toBeVisible();
        if(phase!=='before'){
          await expect(page.getByRole('link',{name:'realocações: ver registros'})).toContainText('—');
          const legend=page.locator('.people-status-legend');
          await expect(legend.getByRole('link')).toHaveCount(3);
          await expect(legend.getByRole('link',{name:'Confirmadas: 1',exact:true})).toBeVisible();
          await expect(legend.getByRole('link',{name:'Em análise: 1',exact:true})).toBeVisible();
          await expect(legend.getByRole('link',{name:'Indisponíveis: 0',exact:true})).toBeVisible();
          const decisions=page.getByRole('region',{name:'Decisões do período',exact:true});
          for(const [label,count]of [['férias confirmadas','1'],['em análise','1'],['indisponibilidades','0']])await expect(decisions.getByRole('link',{name:`${label}: ver registros`,exact:true}).locator('strong')).toHaveText(count);
          const monthly=page.locator('section.people-panel').filter({has:page.getByRole('heading',{name:'Férias ao longo dos meses',exact:true})});
          await expect(monthly.locator('.recharts-legend-item-text')).toHaveText(['Confirmadas','Em análise','Indisponíveis']);
          await expect(monthly.getByRole('link',{name:'11/2026: 1 confirmadas · 1 em análise · 0 indisponíveis',exact:true})).toHaveAttribute('href',/from=2026-11-02/);
        }
        if(phase!=='before' && config.width>1100){
          const employee=await page.getByLabel('Colaborador',{exact:true}).boundingBox();
          const refresh=await page.locator('.lf-reference-actions').getByRole('button',{name:'Atualizar',exact:true}).boundingBox();
          expect(employee.x+employee.width).toBeLessThanOrEqual(refresh.x);
        }
      }
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),id).toBe(true);
      await page.screenshot({path:`${path}/${id}-${config.width}-${config.theme}.png`,fullPage:true});
      await page.screenshot({path:`${path}/${id}-viewport-${config.width}-${config.theme}.png`});
      await page.locator('main.people-page').screenshot({path:`${path}/${id}-surface-${config.width}-${config.theme}.png`});
      receipt.push({id,url:page.url(),viewport:page.viewportSize(),theme:config.theme});
    }
    if(phase!=='before' && !referenceOnly){
      // Produção real por máquina e configuração ficam em abas da mesma página.
      await page.getByRole('tab',{name:'Produção por máquina',exact:true}).click();
      await expect(page).toHaveURL(/aba=maquinas/);
      await expect(page.getByRole('heading',{name:'Capacidade real por máquina',exact:true})).toBeVisible();
      await page.getByRole('tab',{name:'Configurar',exact:true}).click();
      await expect(page).toHaveURL(/aba=configurar/);
      await expect(page.getByRole('list',{name:'Passos'})).toContainText('Escala padrão');
      await expect(page.getByRole('button',{name:'Salvar configuração',exact:true})).toBeVisible();
      // Os editores antigos de jornada e alocação viram a configuração da página Capacidade.
      await page.goto(`capacidade-pessoas?${CAPACITY_REFERENCE_QUERY}&tab=coverage&editor=schedule`);
      await expect(page).toHaveURL(/\/capacidade-turno\?aba=configurar$/);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.getByRole('tab',{name:'Configurar',exact:true})).toHaveAttribute('aria-selected','true');
      if(config.width===1440 && config.theme==='light'){
        engine.setup.permissions.configure=false;engine.setup.permissions.manage=false;
        await page.goto(`capacidade-pessoas?${CAPACITY_REFERENCE_QUERY}&tab=models`);
        await expect(page.getByRole('heading',{level:1,name:'Capacidade',exact:true})).toBeVisible();
        await expect(page.getByRole('note')).toContainText('só quem configura pessoas no setor pode salvar');
        await expect(page.getByRole('button',{name:'Salvar configuração',exact:true})).toBeDisabled();
      }
    }
    if(phase!=='before' && referenceOnly==='1'){
      await page.getByText('Conferir origem e situações',{exact:true}).click();
      await expect(page.locator('.people-reference-status-origins').getByRole('link',{name:'Concluídas: 0',exact:true})).toBeVisible();
      await expect(page.locator('.people-reference-status-origins').getByRole('link',{name:'Planejadas: 1',exact:true})).toBeVisible();
      await page.getByText('Conferir contagem mensal e origem',{exact:true}).click();
      await expect(page.getByText('Série detalhada anterior, por pessoas distintas em cada mês:',{exact:true})).toBeVisible();
      await page.getByRole('link',{name:'realocações: ver registros'}).click();
      await expect(page).toHaveURL(/\/capacidade-turno\?.*aba=configurar/);
      await expect(page.getByRole('heading',{level:1,name:'Capacidade',exact:true})).toBeVisible();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    expect(writes).toEqual([]);expect(state.mutations).toEqual([]);expect(errors).toEqual([]);
    const receiptPath=referenceOnly?`docs/design-block3/capacity/refinements/reference-${referenceOnly}-coherence`:path;
    await mkdir(receiptPath,{recursive:true});
    await writeFile(`${receiptPath}/receipt-${config.width}-${config.theme}.json`,JSON.stringify({contexts:receipt,writes,mutations:state.mutations,errors},null,2)+'\n');
  });
}
