import { expect, test } from 'playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { localNetworkFence, pageInteractivityFixture, PAGE_ROUTES, PUBLIC_ROUTES, STANDBY_ROUTES, REDIRECT_ROUTES, SETTINGS_REDIRECT_ROUTES } from './page-interactivity-fixture';

test.use({ serviceWorkers:'block' });

async function navigateSidebar(page, group, label) {
  const sidebar=page.getByRole('complementary',{name:'Navegação principal'});
  // A completed navigation deliberately suppresses hover until the pointer
  // leaves. Each new choice starts with the same leave/re-enter gesture.
  await page.mouse.move(700,180);
  await sidebar.hover();
  const toggle=sidebar.getByRole('button',{name:group,exact:true});
  if(await toggle.getAttribute('aria-expanded')==='false') await toggle.click();
  await sidebar.getByRole('link',{name:label,exact:true}).click();
}

test('o catálogo smoke enumera todas as páginas reais do Router, sem substituir páginas por mocks', async () => {
  const source = await readFile(new URL('../../src/App.jsx',import.meta.url),'utf8');
  const paths = [...source.matchAll(/<Route path="([^"]+)" element=\{(.*?)\s*\/>/gs)]
    .filter(([,path,element]) => path !== '*' && !/<(?:Navigate|AcProdRedirect)\b/.test(element))
    .map(([,path]) => path).sort();
  expect([...PAGE_ROUTES.map(([path]) => path),...PUBLIC_ROUTES,...STANDBY_ROUTES,...SETTINGS_REDIRECT_ROUTES.map(([path])=>path)].sort()).toEqual(paths);
  expect(paths).toHaveLength(47);
  const redirects=[...source.matchAll(/<Route path="([^"]+)" element=\{<Navigate to="([^"]+)"/g)]
    .map(([,from,to])=>[from,to]);
  expect(redirects).toEqual(REDIRECT_ROUTES);
  const settingsRedirects=[...source.matchAll(/<Route path="([^"]+)" element=\{<SettingsPageRedirect tab="([^"]+)"/g)]
    .map(([,from,tab])=>[from,tab]);
  expect(settingsRedirects).toEqual(SETTINGS_REDIRECT_ROUTES);
  expect(source).toContain('<Route path="/ac-prod/*" element={<AcProdRedirect />} />');
});

test('as três páginas públicas abrem e permitem editar campos sem transmitir recuperação ou nova senha', async ({page,baseURL}) => {
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await localNetworkFence(page,baseURL);
  await page.route('**://*.supabase.co/**',route => route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({ready:true})}));
  await page.goto('login');
  await page.getByLabel(/E-mail Corporativo/i).fill('route.fixture@example.test');
  await expect(page.getByLabel(/E-mail Corporativo/i)).toHaveValue('route.fixture@example.test');
  await expect(page.getByRole('button',{name:/Entrar no Leo Flow/})).toBeEnabled();
  await page.goto('forgot-password');
  await expect(page.getByRole('heading',{name:'Recuperar senha',exact:true})).toBeVisible();
  await page.getByRole('textbox',{name:'E-mail',exact:true}).fill('route.fixture@example.test');
  await expect(page.getByRole('button',{name:'Enviar link',exact:true})).toBeEnabled();
  await page.goto('reset-password');
  await expect(page.getByRole('heading',{name:'Nova Senha',exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Link inválido ou expirado',exact:true})).toBeVisible();
  expect(errors).toEqual([]);
});

test('todas as páginas operacionais e administrativas renderizam o componente real e mantêm controles locais disponíveis', async ({page,baseURL},testInfo) => {
  test.setTimeout(480_000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const state=await pageInteractivityFixture(page,baseURL);
  const evidence=[],failures=[];
  for(const [path,heading] of PAGE_ROUTES) {
    try { await test.step(path,async()=>{
      const started=Date.now();
      await page.goto(path.slice(1)||'./',{waitUntil:'domcontentloaded'});
      await expect(page.getByRole('heading',{name:heading,exact:typeof heading==='string'}).first()).toBeVisible({timeout:12_000});
      await expect(page.getByText('Acesso Restrito',{exact:true})).toHaveCount(0);
      if(path!=='/quiosque') await expect(page.getByRole('complementary',{name:'Navegação principal'})).toBeVisible();
      // Exercise a real text field where the page has one. No submit, barcode
      // collection, approval, send, delete or production mutation is triggered.
      const field=page.locator('main input:is([type="text"],[type="search"],:not([type])):enabled:visible:not([readonly])').first();
      let typed=false;
      const fieldExists=await field.count();
      const placeholder=fieldExists?await field.getAttribute('placeholder'):null;
      const isScanner=['/coleta','/reposicao/posto','/entrada'].includes(path)
        || /bipa|leitura|etiqueta|código de barras|barcode|rastreabilidade/i.test(placeholder||'');
      if(fieldExists && await field.isVisible() && !isScanner) {
        await field.fill('smoke-local');
        await expect(field).toHaveValue('smoke-local');
        await field.fill('');typed=true;
      }
      evidence.push({path,rendered:true,localTextControlChecked:typed,elapsedMs:Date.now()-started});
    }); } catch(error) {
      failures.push({path,message:error.message});
      evidence.push({path,rendered:false,error:error.message});
    }
  }
  for(const path of STANDBY_ROUTES) {
    await test.step(`${path} continua em standby`,async()=>{
      await page.goto(path.slice(1));
      await expect(page.getByRole('heading',{name:'Painéis de Produtividade',exact:true})).toBeVisible();
      await expect(page).toHaveURL(new RegExp('/ac-prod/?$'));
      evidence.push({path,standbyRedirectVerified:true});
    });
  }
  for(const [path,tab] of SETTINGS_REDIRECT_ROUTES) {
    await test.step(`${path} abre a aba de configurações`,async()=>{
      await page.goto(`${path.slice(1)}?source=route-smoke`);
      const titles = { 'integrity-logs': 'Logs de Integridade e Rastreabilidade', 'system-logs': 'Logs do Sistema', backups: 'Downloads & Backups' };
      await expect(page.getByRole('heading',{name:titles[tab],exact:true})).toBeVisible();
      await expect(page).toHaveURL(url=>url.pathname==='/ac-prod/configuracoes'
        && url.searchParams.get('tab')===tab && url.searchParams.get('source')==='route-smoke');
      evidence.push({path,settingsRedirectVerified:true,tab});
    });
  }
  const evidencePath=testInfo.outputPath('all-route-smoke.json');
  await writeFile(evidencePath,JSON.stringify({routes:evidence,notes:'Local synthetic read-only opening/control smoke; not production capacity or complete business-flow verification.'},null,2));
  await testInfo.attach('all-route-smoke.json',{path:evidencePath,contentType:'application/json'});
  expect(state.businessWrites).toEqual([]);
  expect(errors).toEqual([]);
  expect(failures).toEqual([]);
});

test('lazy navigation continua subordinada à autorização explícita da página', async ({page,baseURL}) => {
  await pageInteractivityFixture(page,baseURL);
  await page.route('**/rest/v1/profiles*',route=>{
    const profile={id:'00000000-0000-4000-8000-000000000001',name:'Operador de smoke',role:'operator',active:true,
      permissions:{view_users:false,view_dashboards:true},email:'admin.fixture@example.test'};
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(route.request().headers().accept?.includes('object+json')?profile:[profile])});
  });
  await page.goto('usuarios');
  await expect(page.getByRole('heading',{name:'Acesso Restrito',exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Controle Operacional & Acessos',exact:true})).toHaveCount(0);
});

test('menu continua utilizável e permite sair enquanto o módulo real de outra página aguarda download', async ({page,baseURL}) => {
  const state=await pageInteractivityFixture(page,baseURL);
  await expect(page.getByRole('heading',{name:'Painéis de Produtividade',exact:true})).toBeVisible();
  let requested=false,releaseModule;
  const moduleGate=new Promise(resolve=>{releaseModule=resolve;});
  await page.route(/\/src\/pages\/Operators\.jsx(?:\?|$)/,async route=>{
    requested=true;
    await moduleGate;
    await route.continue();
  });
  try {
    const sidebar=page.getByRole('complementary',{name:'Navegação principal'});
    await navigateSidebar(page,'Pessoas e capacidade','Operadores');
    await expect.poll(()=>requested).toBe(true);
    await expect(page.getByText('Carregando página…',{exact:true})).toBeVisible();
    await expect(sidebar).toBeVisible();
    await navigateSidebar(page,'Administração','Setores');
    await expect(page).toHaveURL(/\/setores$/);
    await expect(page.getByRole('heading',{name:'Setores',exact:true})).toBeVisible();
    // Operators remains blocked here: Setores must be usable before release.
    await expect(page.getByText('Carregando página…',{exact:true})).toHaveCount(0);
    releaseModule();
    await navigateSidebar(page,'Pessoas e capacidade','Operadores');
    await expect(page.getByRole('heading',{name:'Gestão de Operadores',exact:true})).toBeVisible();
    await page.getByPlaceholder('Buscar por nome, login ou matrícula...').fill('exclusivo');
    await expect(page.getByPlaceholder('Buscar por nome, login ou matrícula...')).toHaveValue('exclusivo');
    expect(state.businessWrites).toEqual([]);
  } finally {
    releaseModule();
  }
});

test('prévia PCP de 30.000 peças usa Worker real, libera a navegação e retoma ao voltar sem importar', async ({page,baseURL},testInfo) => {
  test.setTimeout(120_000);
  const state=await pageInteractivityFixture(page,baseURL);
  const errors=[],workers=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('worker',worker=>workers.push(worker.url()));
  await page.goto('pcp');
  await expect(page.getByRole('button',{name:'Selecionar arquivos',exact:true})).toBeVisible();
  let workerRequests=0,releaseWorker;
  const workerGate=new Promise(resolve=>{releaseWorker=resolve;});
  await page.route(/\/src\/lib\/pcpFileParserWorker\.js(?:\?|$)/,async route=>{
    workerRequests++;
    if(workerRequests===1) await workerGate;
    await route.continue().catch(()=>{}); // A revoked scope can cancel the request; SPA navigation preserves it.
  });
  const rows=Array.from({length:30_000},(_,index)=>{
    const row=Array(33).fill('');
    Object.assign(row,{0:'PCP',1:'AMBIENTE SINTETICO',2:'CLIENTE SINTETICO',5:'560',6:'169',7:'18',
      11:'Painel sintético 560X169X18MM',12:String(index+1),13:'000123.USI',25:'15921',26:'CORTAR-BORDEAR-USINAR',28:'146390'});
    return row.join('\t');
  }).join('\n');
  await page.evaluate(()=>{
    window.__pcpSmokeTicks=0;
    window.__pcpSmokeTicker=setInterval(()=>{window.__pcpSmokeTicks++;},10);
  });
  try {
    await page.getByLabel('Selecionar plano e imagens',{exact:true})
      .setInputFiles({name:'PCP_SINTETICO_30000.tsv',mimeType:'text/tab-separated-values',buffer:Buffer.from(rows)});
    await expect.poll(()=>workerRequests).toBe(1);
    await expect(page.getByRole('progressbar',{name:'Preparando arquivos',exact:true})).toBeVisible();
    const ticksBefore=await page.evaluate(()=>window.__pcpSmokeTicks);
    await expect.poll(()=>page.evaluate(()=>window.__pcpSmokeTicks)).toBeGreaterThan(ticksBefore+2);
    await navigateSidebar(page,'Pessoas e capacidade','Operadores');
    await expect(page.getByRole('heading',{name:'Gestão de Operadores',exact:true})).toBeVisible();
    await page.getByPlaceholder('Buscar por nome, login ou matrícula...').fill('exclusivo');
    await expect(page.getByText('Operador exclusivo LSM',{exact:true})).toBeVisible();
    await expect(page.getByPlaceholder('Buscar por nome, login ou matrícula...')).toHaveValue('exclusivo');
    // The first worker is still gated: navigation and editing did not await it.
    expect(workerRequests).toBe(1);
    releaseWorker();
    await navigateSidebar(page,'Operação','PCP / Retaguarda');
    const importButton=page.getByRole('button',{name:/Importar 1 Arquivo\(s\) \(30000 Peças\) para Produção/});
    await expect(importButton).toBeVisible({timeout:60_000});
    await expect(importButton).toBeEnabled();
    // Preparation belongs to the session and survives route changes: no second parse.
    expect(workerRequests).toBe(1);
    expect(workers.filter(url=>url.includes('pcpFileParserWorker.js'))).toHaveLength(1);
    expect(state.businessWrites).toEqual([]);
    expect(errors).toEqual([]);
    const workerEvidence=testInfo.outputPath('pcp-worker-navigation.json');
    await writeFile(workerEvidence,JSON.stringify({lines:30_000,workerRequests,
      workers:workers.filter(url=>url.includes('pcpFileParserWorker.js')),ticks:await page.evaluate(()=>window.__pcpSmokeTicks),
      previewReady:true,productionImportConfirmed:false},null,2));
    await testInfo.attach('pcp-worker-navigation.json',{path:workerEvidence,contentType:'application/json'});
  } finally {
    releaseWorker();
    await page.evaluate(()=>clearInterval(window.__pcpSmokeTicker)).catch(()=>{});
  }
});


