import {test,expect} from 'playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
import {vacationReferencesFixture} from './block3-vacation-references-fixture';
const phase=process.env.BLOCK3_REFERENCE_PHASE||'after';
const approvalOnly=process.env.BLOCK3_REFERENCE_ONLY==='approval';
const output=process.env.BLOCK3_REFERENCE_OUTPUT||'docs/design-block3/vacations';
test.use({serviceWorkers:'block'});
for(const [width,height,theme] of [[1440,1000,'light'],[1440,1000,'dark'],[390,844,'light'],[390,844,'dark']]){
 test(`vacation references ${phase} ${width} ${theme}`,async({page})=>{
  test.setTimeout(120000);await page.setViewportSize({width,height});await page.clock.setFixedTime(new Date('2026-11-02T12:00:00Z'));
  const {writes,data}=await vacationReferencesFixture(page,theme),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const directory=`${output}/${phase}`;await mkdir(directory,{recursive:true});const shots=[];
  const capture=async name=>{expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);const filename=`${name}-${width}-${theme}.png`;await page.screenshot({path:`${directory}/${filename}`,fullPage:true,animations:'disabled'});shots.push(filename);};
  await page.goto('ferias?from=2026-11-01&to=2026-12-31&tab=planning');
  await expect(page.getByRole('heading',{name:'Férias e planejamento',exact:true})).toBeVisible();
  await expect(page.getByText('Colaborador sintético 01',{exact:true}).filter({visible:true}).first()).toBeVisible();
  if(!approvalOnly)await capture('reference-6-vacation-planning');
  if(!approvalOnly&&width===390){await page.getByText('Gerador automático de férias',{exact:true}).scrollIntoViewIfNeeded();await capture('reference-6-secondary-controls');}

  await page.getByRole('button',{name:'Aprovar e lançar',exact:true}).first().click();
  const dialog=page.getByRole('dialog',{name:'Aprovar e lançar férias',exact:true});await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Primeiro dia de férias',{exact:true})).toHaveValue(data.vacations[0].start_date);
  await expect(dialog.getByRole('button',{name:'Continuar para confirmação',exact:true})).toBeEnabled();
  if(phase==='after'){
   const start=dialog.getByLabel('Primeiro dia de férias',{exact:true});await start.fill('2026-11-11');await expect(dialog.getByLabel('Último dia de gozo',{exact:true})).toHaveValue('2026-11-25');
   await start.fill(data.vacations[0].start_date);await start.focus();await expect(start).toBeFocused();
   await dialog.getByRole('heading',{name:'Aprovar e lançar férias',exact:true}).click();
  }
  if(phase==='after'){
   await expect(dialog.locator('form >footer button')).toHaveCount(2);
   await expect(dialog.locator('.people-vacation-more-actions')).not.toHaveAttribute('open');
   await expect(page.locator('[data-ui-layer="modal"]:not([role="dialog"]):has(+ .people-vacation-workflow-reference)')).toHaveCSS('backdrop-filter','none');
  }
  expect(writes).toEqual([]);await capture('reference-8-vacation-review');
  if(width===390){await dialog.getByRole('button',{name:'Continuar para confirmação',exact:true}).scrollIntoViewIfNeeded();await capture('reference-8-confirmation-control');}

  if(approvalOnly){
   await dialog.getByText('Mais ações',{exact:true,selector:'summary'}).click();
   await expect(dialog.getByRole('button',{name:'Ver / compartilhar calendário',exact:true})).toBeVisible();
   await expect(dialog.getByRole('button',{name:'Simular período sem gravar',exact:true})).toBeVisible();
   await expect(dialog.getByRole('button',{name:'Voltar ao planejamento',exact:true})).toBeVisible();
   await dialog.getByText('Período aquisitivo e documentos',{exact:true,selector:'summary'}).click();
   await expect(dialog.getByLabel('Data do aviso escrito',{exact:true})).toBeVisible();
   await expect(dialog.getByLabel('Data do pagamento realizado',{exact:true})).toBeVisible();
   await expect(dialog.getByText('Regras de férias individuais CLT verificadas',{exact:true,selector:'summary'})).toBeVisible();
   await dialog.getByRole('button',{name:'Fechar',exact:true}).click();
   expect(writes).toEqual([]);expect(errors).toEqual([]);
   await writeFile(`${directory}/results-approval-${width}-${theme}.json`,JSON.stringify({phase,width,height,theme,screenshots:shots,synthetic_backend:true,business_writes:writes,page_errors:errors,normal_clicks:true,approval_preserved:true,auxiliary_controls_accessible:true,overlay_without_blur:true},null,2));
   return;
  }
  await dialog.getByRole('button',{name:'Fechar',exact:true}).click();
  await page.goto('ausencias?from=2026-11-01&to=2026-12-31');await expect(page.getByRole('heading',{name:'Ausências',exact:true})).toBeVisible();
  if(phase==='before')await page.getByRole('button',{name:'Calcular impacto em horas',exact:true}).click();else await page.getByRole('switch',{name:'Calcular impacto em horas',exact:true}).click();
  if(phase==='after')await expect(page.getByRole('switch',{name:'Calcular impacto em horas',exact:true})).toHaveAttribute('aria-checked','true');
  await expect(page.getByRole('link',{name:phase==='before'?'Abrir relatório de origem':'Relatório manual',exact:true}).first()).toHaveAttribute('href',/manual=1/);await capture('reference-7-absences');
  if(width===390){await page.getByRole('link',{name:phase==='before'?'Abrir relatório de origem':'Relatório manual',exact:true}).first().scrollIntoViewIfNeeded();await capture('reference-7-source-control');}

  const hr=data.absences.find(row=>row.source!=='manual_daily_report');
  if(phase==='after'){
   await page.goto(`ausencias?from=2026-11-01&to=2026-12-31&absence=${hr.id}`);await expect(page.getByRole('region',{name:'Ausência selecionada',exact:true})).toContainText('Colaborador sintético 09');
   await page.getByRole('button',{name:'Editar registro selecionado',exact:true}).click();await expect(page.getByRole('dialog')).toBeVisible();await page.getByRole('button',{name:'Cancelar',exact:true}).click();
  }
  await page.goto(`ferias?from=2026-11-01&to=2026-12-31&tab=${phase==='before'?'planning':'generator'}`);
  if(phase==='before')await page.getByText('Gerador automático de férias',{exact:true}).click();
  await page.getByLabel('Dias por colaborador',{exact:true}).fill('15');await page.getByRole('button',{name:'Gerar melhores datas',exact:true}).click();
  await expect(page.getByText(/\d+ sugestões geradas/).first()).toBeVisible();
  await expect(page.getByRole('button',{name:'Revisar para salvar',exact:true}).first()).toBeVisible();
  if(phase==='after')await expect(page.getByText(/Comparação produtiva pendente/)).toBeVisible();
  await capture('reference-10-vacation-generator');
  if(width===390){
   await page.getByText('Impacto previsto por célula e turno',{exact:true}).evaluate(element=>element.scrollIntoView({block:'start'}));await capture('reference-10-results');
   if(phase==='after'){
    await page.getByRole('heading',{name:/^Sugestões de férias/}).evaluate(element=>element.scrollIntoView({block:'start'}));await capture('reference-10-suggestions');
    await page.getByRole('button',{name:'Revisar para salvar',exact:true}).first().click();
    const proposal=page.getByRole('dialog',{name:'Simular e planejar férias',exact:true});await expect(proposal).toBeVisible();
    await expect(proposal.getByLabel('Primeiro dia de férias',{exact:true})).not.toHaveValue('');expect(writes).toEqual([]);
    await proposal.getByRole('button',{name:'Fechar',exact:true}).click();
   }
  }

  if(phase==='after'&&width===1440&&theme==='light'){
   await page.getByRole('link',{name:'Configurar jornadas',exact:true}).click();
   await expect(page).toHaveURL(/editor=schedule/);await expect(page.getByRole('dialog')).toBeVisible();
   await expect(page.getByRole('dialog').getByRole('button',{name:/Salvar cadastro/})).toBeVisible();
   await page.getByRole('dialog').getByRole('button',{name:'Cancelar',exact:true}).click();
  }
  expect(writes).toEqual([]);expect(errors).toEqual([]);
  await writeFile(`${directory}/results-${width}-${theme}.json`,JSON.stringify({phase,width,height,theme,screenshots:shots,synthetic_backend:true,business_writes:writes,page_errors:errors,normal_clicks:true,approval_preserved:true,production_fallback_honest:true},null,2));
 });
}

for(const mixedBasis of [false,true])if(phase==='after'&&!approvalOnly)test(mixedBasis?'vacation generator preserves staffing fallback when candidate score bases differ':'vacation generator uses a real calibrated model and observed sample in the Worker without saving',async({page})=>{
 test.setTimeout(120000);await page.setViewportSize({width:1440,height:1000});await page.clock.setFixedTime(new Date('2026-11-02T12:00:00Z'));
 const {writes,data,cells}=await vacationReferencesFixture(page,'light'),errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/rest/v1/production_entries*',route=>route.fulfill({contentType:'application/json',body:JSON.stringify([{id:'30000000-0000-4000-8000-000000009999',sector_id:data.sector_id,date:'2026-10-30',cell:cells[0].name,shift:'1º Turno',hour:'09:00',source:'collector',approval_status:'valid',entry_mode:'scan',metric_unit:'pieces',produced:180,pieces_quantity:180,realized_quantity:180,updated_at:'2026-10-30T15:00:00Z'}])}));
 // This case intentionally compares a calibrated model without goal demand.
 // The shared visual fixture otherwise supplies weekday goals, mixing score bases across weekends.
 if(!mixedBasis)await page.route('**/rest/v1/production_daily_goals*',route=>route.fulfill({contentType:'application/json',body:'[]'}));
 await page.goto('ferias?from=2026-11-01&to=2026-12-31&tab=generator');
 await page.getByLabel('Dias por colaborador',{exact:true}).fill('3');await page.getByRole('radio',{name:'Um colaborador',exact:true}).check();
 await page.getByLabel('Colaborador da proposta',{exact:true}).selectOption(data.employees[18].id);
 await expect(page.getByRole('button',{name:'Gerar melhores datas',exact:true})).toBeEnabled();await page.getByRole('button',{name:'Gerar melhores datas',exact:true}).click();
 if(mixedBasis){
  await expect(page.getByText('1 sugestões geradas',{exact:true})).toBeVisible();
  await expect(page.getByText('1 proposta com comparação produtiva completa.',{exact:false})).not.toBeVisible();
  await expect(page.getByText(/Comparação produtiva pendente/)).toBeVisible();
 }else await expect(page.getByText('1 proposta com comparação produtiva completa.',{exact:false})).toBeVisible({timeout:50000});
 await page.getByText('Conferir modelos, amostra e impacto por recurso',{exact:true}).click();
 const details=page.locator('.people-planner-production-details');
 if(mixedBasis)await expect(details).toContainText('As janelas avaliadas usam bases produtivas diferentes; a sugestão mantém a cobertura da equipe.');
 await expect(details).toContainText('180');await expect(details).toContainText('8 janelas produtivas avaliadas');await expect(details).toContainText('Perda pelo modelo · meta/carga não comparável');
 await expect(details.locator('tbody tr')).toHaveCount(3);
 const quantity=await details.locator('tbody tr').first().locator('td').allTextContents();expect(quantity[3]).not.toBe('—');expect(quantity[4]).not.toBe('—');
 await expect(page.getByRole('button',{name:'Revisar para salvar',exact:true})).toBeEnabled();
 const directory=`${output}/${phase}`;await mkdir(directory,{recursive:true});await page.screenshot({path:`${directory}/${mixedBasis?'generator-mixed-bases':'generator-calibrated-model'}-1440-light.png`,fullPage:true});
 expect(writes).toEqual([]);expect(errors).toEqual([]);
 await writeFile(`${directory}/${mixedBasis?'results-worker-mixed-bases':'results-calibrated-worker'}.json`,JSON.stringify({passed:true,synthetic_backend:true,actual_model_contract:'linear / validated',observed_sample:180,physical_unit:'pieces',productive_rows:3,production_ranked:!mixedBasis,mixed_bases_fallback:mixedBasis,business_writes:writes,page_errors:errors},null,2));
});
