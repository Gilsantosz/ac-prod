import { test, expect } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { capacityReferenceFixture, CAPACITY_REFERENCE_QUERY } from './people-capacity-reference-fixture';

test.use({serviceWorkers:'block'});
for(const config of [{width:1440,height:1000,theme:'light'},{width:1440,height:1000,theme:'dark'},{width:390,height:844,theme:'light'},{width:390,height:844,theme:'dark'},{width:1288,height:744,theme:'light'}]) {
  test(`referências de pessoas e capacidade ${config.width} ${config.theme}`,async({page})=>{
    test.setTimeout(90000);
    await page.setViewportSize({width:config.width,height:config.height});
    await page.clock.setFixedTime(new Date('2026-11-02T12:00:00Z'));
    const {writes,state,snapshot}=await capacityReferenceFixture(page,config.theme);
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    const phase=process.env.DESIGN_BLOCK3_PHASE||'after';
    const path=`docs/design-block3/capacity/${phase}`;await mkdir(path,{recursive:true});
    const referenceOnly=process.env.DESIGN_BLOCK3_REFERENCE;
    const routes=[['reference-3',`pessoas-capacidade?${CAPACITY_REFERENCE_QUERY}`],['reference-1',`pessoas-capacidade?${CAPACITY_REFERENCE_QUERY}&view=analysis`],['reference-11',`capacidade-pessoas?${CAPACITY_REFERENCE_QUERY}&tab=coverage`]].filter(([id])=>!referenceOnly || id===`reference-${referenceOnly}`);
    const receipt=[];
    for(const[id,route]of routes){
      if(config.width===1288)await page.setViewportSize({width:1288,height:id==='reference-11'?750:744});
      await page.goto(route);
      await expect(page.locator('main.people-page')).toBeVisible();
      await expect(page.getByText('Carregando a base autorizada do setor...', {exact:true})).toHaveCount(0);
      if(id==='reference-11'){
        await expect(page.getByText(/Calculando capacidade em segundo plano/)).toHaveCount(0);
        await expect(page.getByText('Horas da equipe base',{exact:true}).locator('..').locator('strong')).toContainText('616');
        if(phase!=='before')await expect(page.locator('section.people-panel').filter({has:page.getByRole('heading',{name:'Capacidade por célula e turno',exact:true})}).locator('thead th')).toHaveCount(11);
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
      await page.getByRole('tab',{name:'Modelos de capacidade',exact:true}).click();
      await expect(page).toHaveURL(/tab=models/);
      await page.getByRole('button',{name:'Novo modelo',exact:true}).click();
      const dialog=page.getByRole('dialog');
      await dialog.getByLabel('Célula *',{exact:true}).selectOption('10000000-0000-4000-8000-000000000001');
      const machine=dialog.getByLabel('Máquina ou posto',{exact:true});
      await expect(machine).toBeEnabled();await machine.selectOption('44444444-4444-4444-8444-444444444444');
      await expect(machine).toHaveValue('44444444-4444-4444-8444-444444444444');
      await dialog.getByRole('button',{name:'Cancelar',exact:true}).click();
      await page.getByRole('tab',{name:'Capacidade',exact:true}).click();
      const coverage=page.locator('section.people-panel').filter({has:page.getByRole('heading',{name:'Capacidade por célula e turno',exact:true})});
      const next=coverage.getByRole('button',{name:'Próxima página',exact:true});
      while(await next.isEnabled())await next.click();
      await expect(coverage.locator('.people-capacity-resource-chip:visible').first()).toContainText('Máquina sintética de corte');
      const projectedIndex=config.width===1440 && config.theme==='light' ? await coverage.getByRole('columnheader',{name:'Prevista',exact:true}).evaluate(element=>element.cellIndex) : null;
      const machineProjection=projectedIndex!=null ? await coverage.locator('.people-capacity-resource-chip:visible').first().locator('xpath=ancestor::tr').getByRole('cell').nth(projectedIndex).innerText() : null;
      await page.locator('.people-production-evidence > summary').click();
      await expect(page.getByRole('region',{name:'Produção observada para referência'})).toContainText('200');
      await expect(page.getByLabel('Observado até',{exact:true})).toHaveValue('2026-11-01');
      await page.goto(`capacidade-pessoas?${CAPACITY_REFERENCE_QUERY}&tab=coverage&editor=schedule`);
      const schedule=page.getByRole('dialog');
      await expect(schedule.getByLabel('Colaborador e vínculo *',{exact:true})).toBeVisible();
      await schedule.getByRole('button',{name:'Cancelar',exact:true}).click();
      await expect(page).not.toHaveURL(/editor=/);
      await page.getByLabel('De',{exact:true}).fill('2026-11-03');
      await expect(page).toHaveURL(/from=2026-11-03/);
      await page.getByLabel('De',{exact:true}).fill('2026-11-02');
      await expect(page).toHaveURL(/from=2026-11-02/);
      if(config.width===1440 && config.theme==='light'){
        await page.route('**/rest/v1/production_machines?*',route=>route.fulfill({contentType:'application/json',body:JSON.stringify([{id:'44444444-4444-4444-8444-444444444444',name:'Máquina sintética de corte',cell_name:'Corte LSM',metric_unit:'pieces',active:false,shifts:['1º Turno']}])}));
        await page.goto(`capacidade-pessoas?${CAPACITY_REFERENCE_QUERY}&tab=coverage`);
        await expect(page.getByText(/Calculando capacidade em segundo plano/)).toHaveCount(0);
        while(await next.isEnabled())await next.click();
        const inactive=coverage.locator('.people-capacity-resource-chip:visible').first();
        await expect(inactive).toContainText('Inativa no cadastro atual');
        expect(machineProjection).not.toBe('—');expect(machineProjection).not.toBe('0');
        await expect(inactive.locator('xpath=ancestor::tr').getByRole('cell').nth(projectedIndex)).toHaveText(machineProjection);
        await expect(inactive.locator('xpath=ancestor::tr').locator('.people-reference-confidence')).toHaveAttribute('title','Previsão condicional à jornada e ao modelo; recurso inativo no cadastro atual.');
        snapshot.permissions.manage_hr_records=false;snapshot.permissions.manage_schedules=false;
        await page.goto(`capacidade-pessoas?${CAPACITY_REFERENCE_QUERY}&tab=coverage&editor=schedule`);
        await expect(page.getByRole('heading',{name:'Capacidade — horas, metas e modelos',exact:true})).toBeVisible();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(page.getByRole('button',{name:'Cadastrar jornada',exact:true})).toHaveCount(0);
      }
    }
    if(phase!=='before' && referenceOnly==='1'){
      await page.getByText('Conferir origem e situações',{exact:true}).click();
      await expect(page.locator('.people-reference-status-origins').getByRole('link',{name:'Concluídas: 0',exact:true})).toBeVisible();
      await expect(page.locator('.people-reference-status-origins').getByRole('link',{name:'Planejadas: 1',exact:true})).toBeVisible();
      await page.getByText('Conferir contagem mensal e origem',{exact:true}).click();
      await expect(page.getByText('Série detalhada anterior, por pessoas distintas em cada mês:',{exact:true})).toBeVisible();
      await page.getByRole('link',{name:'realocações: ver registros'}).click();
      await expect(page).toHaveURL(/editor=allocation/);
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.getByRole('dialog').getByRole('button',{name:'Cancelar',exact:true}).click();
      await expect(page).not.toHaveURL(/editor=/);
    }
    expect(writes).toEqual([]);expect(state.mutations).toEqual([]);expect(errors).toEqual([]);
    const receiptPath=referenceOnly?`docs/design-block3/capacity/refinements/reference-${referenceOnly}-coherence`:path;
    await mkdir(receiptPath,{recursive:true});
    await writeFile(`${receiptPath}/receipt-${config.width}-${config.theme}.json`,JSON.stringify({contexts:receipt,writes,mutations:state.mutations,errors},null,2)+'\n');
  });
}
