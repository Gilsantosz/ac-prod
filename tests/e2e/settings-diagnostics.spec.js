import {test,expect} from 'playwright/test';
import {pcpFixture,choosePcpSector,LSM} from './pcp-fixture';
test.use({serviceWorkers:'block'});

for(const width of [390,1280])test(`configurações centralizam logs e Drive em ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:900});
 await page.routeWebSocket('**supabase.co**',socket=>socket.close());
 const state=await pcpFixture(page);await choosePcpSector(page,LSM);
 await page.goto('logs-sistema');
 await expect(page).toHaveURL(/configuracoes\?tab=system-logs$/);
 await expect(page.getByRole('tab',{name:'Logs do Sistema',exact:true})).toHaveAttribute('data-state','active');
 await expect(page.getByRole('heading',{name:'Logs do Sistema',exact:true})).toBeVisible();
 expect(state.requests.some(request=>request.path.endsWith('/backup_files'))).toBe(false);
 const nav=width===1280?page.getByRole('complementary',{name:'Navegação principal'}):null;
 if(nav){
  await nav.hover();
  await expect(nav.getByRole('link',{name:'Configurações',exact:true})).toHaveCount(1);
  for(const name of ['Logs do Sistema','Backups & Drive','Logs de Integridade'])await expect(nav.getByRole('link',{name,exact:true})).toHaveCount(0);
  await page.mouse.move(700,170);
 }
 await page.getByRole('tab',{name:'Logs de Integridade',exact:true}).click();
 await expect(page.getByRole('link',{name:'Consultar histórico dos lotes'})).toBeVisible();
 await page.goto(width===390?'downloads-backups?tab=drive':'backups?tab=drive');
 await expect(page).toHaveURL(/configuracoes\?tab=backups&backupTab=drive$/);
 await expect(page.getByRole('tab',{name:'Google Drive',exact:true})).toHaveAttribute('data-state','active');
 await expect(page.getByRole('button',{name:'Gerar Backup Agora'})).toBeVisible();
 await page.getByRole('tab',{name:'Arquivos',exact:true}).click();
 await expect(page).toHaveURL(/configuracoes\?tab=backups$/);
 await expect(page.getByRole('tab',{name:'Backups & Drive',exact:true})).toHaveAttribute('data-state','active');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
 await page.screenshot({path:`tmp/settings-diagnostics-${width}.png`,fullPage:true});
 expect(state.mutations).toHaveLength(0);
});
