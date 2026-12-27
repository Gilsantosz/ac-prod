import {test,expect} from 'playwright/test';
import {pcpFixture,choosePcpSector,LSM} from './pcp-fixture';
test.use({serviceWorkers:'block'});

for(const width of [390,1280])test(`logs e Drive abrem dentro de Configurações com as áreas sempre no topo em ${width}px`,async({page})=>{
 await page.setViewportSize({width,height:900});
 await page.routeWebSocket('**supabase.co**',socket=>socket.close());
 const state=await pcpFixture(page);await choosePcpSector(page,LSM);
 await page.goto('logs-sistema');
 await expect(page).toHaveURL(/\/configuracoes\?tab=system-logs$/);
 await expect(page.getByRole('heading',{name:'Logs do Sistema',exact:true})).toBeVisible();
 const areas=page.getByRole('tablist',{name:'Áreas de configuração'});
 await expect(areas.getByRole('tab',{name:'Logs do Sistema',exact:true})).toHaveAttribute('data-state','active');
 // The areas sit above the page content on every tab.
 const areasBox=await areas.boundingBox(),panelBox=await page.getByRole('tabpanel').first().boundingBox();
 expect(areasBox.y+areasBox.height).toBeLessThanOrEqual(panelBox.y+1);
 expect(state.requests.some(request=>request.path.endsWith('/backup_files'))).toBe(false);
 const nav=width===1280?page.getByRole('complementary',{name:'Navegação principal'}):null;
 if(nav){
  await nav.hover();
  const administration=nav.getByRole('button',{name:'Administração',exact:true});
  if(await administration.getAttribute('aria-expanded')!=='true') await administration.click();
  await expect(nav.getByRole('link',{name:'Configurações',exact:true})).toHaveAttribute('aria-current','page');
  for(const route of ['automacoes','logs-sistema','downloads-backups','logs-integridade']){
   await expect(nav.locator(`a[href$="/${route}"]`)).toHaveCount(0);
  }
  await page.mouse.move(700,170);
 }
 // These embedded settings URLs still work for bookmarks and operator guides.
 await page.goto('configuracoes?tab=system-logs');
 await expect(page.getByRole('tab',{name:'Alertas e automações',exact:true})).toBeVisible();
 await expect(page.getByRole('tab',{name:'Logs do Sistema',exact:true})).toHaveAttribute('data-state','active');
 await page.getByRole('tab',{name:'Logs de Integridade',exact:true}).click();
 await expect(page.getByRole('link',{name:'Consultar histórico dos lotes'})).toBeVisible();
 await page.goto('logs-integridade');
 await expect(page).toHaveURL(/\/configuracoes\?tab=integrity-logs$/);
 await expect(areas.getByRole('tab',{name:'Logs de Integridade',exact:true})).toHaveAttribute('data-state','active');
 await expect(page.getByRole('heading',{name:'Logs de Integridade e Rastreabilidade',exact:true})).toBeVisible();
 await expect(page.getByRole('link',{name:'Consultar histórico dos lotes'})).toBeVisible();

 const standalone=width===390?'downloads-backups':'backups';
 await page.goto(standalone+'?tab=drive');
 await expect(page).toHaveURL(/\/configuracoes\?tab=backups&backupTab=drive$/);
 await expect(areas.getByRole('tab',{name:'Backups & Drive',exact:true})).toHaveAttribute('data-state','active');
 await expect(page.getByRole('tab',{name:'Google Drive',exact:true})).toHaveAttribute('data-state','active');
 await expect(page.getByRole('button',{name:'Conectar Drive',exact:true})).toBeVisible();
 await page.getByRole('tab',{name:'Políticas',exact:true}).click();
 await expect(page.getByRole('button',{name:'Gerar Backup Agora',exact:true})).toBeVisible();
 await page.getByRole('tab',{name:'Arquivos',exact:true}).click();
 await expect(page).toHaveURL(/\/configuracoes\?tab=backups$/);
 // Scrolling the content keeps the settings areas visible at the top.
 await page.getByTestId('app-content').evaluate(element=>{element.scrollTop=element.scrollHeight;});
 await expect(areas).toBeInViewport();
 const pinned=await areas.boundingBox(),content=await page.getByTestId('app-content').boundingBox();
 expect(Math.abs(pinned.y-(content.y+8))).toBeLessThanOrEqual(2);
 await page.getByTestId('app-content').evaluate(element=>{element.scrollTop=0;});
 await expect(page.getByRole('tab',{name:'Arquivos',exact:true})).toHaveAttribute('data-state','active');
 // The embedded Drive subtab keeps the independent backupTab parameter.
 await page.goto('configuracoes?tab=backups&backupTab=drive');
 await expect(page.getByRole('tab',{name:'Backups & Drive',exact:true})).toHaveAttribute('data-state','active');
 await expect(page.getByRole('tab',{name:'Google Drive',exact:true})).toHaveAttribute('data-state','active');
 await page.getByRole('tab',{name:'Arquivos',exact:true}).click();
 await expect(page).toHaveURL(/configuracoes\?tab=backups$/);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
 await page.screenshot({path:`tmp/settings-diagnostics-${width}.png`,fullPage:true});
 expect(state.mutations).toHaveLength(0);
});
