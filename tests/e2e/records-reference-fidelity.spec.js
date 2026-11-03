import { expect, test } from 'playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pcpFixture, choosePcpSector, LSM } from './pcp-fixture';

test.use({ serviceWorkers:'block', reducedMotion:'reduce' });
const cellNames=['Corte','Bordo','Furação','Usinagem','Marcenaria','Separação','Embalagem'];
const actions=['login','promob_xml_import','report_export','production_create','user_update','login_failed','shipment_dispatch','backup_download','promob_api_sync','lot_update'];
const files=['OP1234_Corte.xml','Resumo_producao.json','Manual_operacao.pdf','Planilha_producao.xlsx','Backup_semana.zip','Log_sistema.log'];
function fixtureDate(i) { const d=new Date();d.setHours(14,28-i,0,0);return d.toISOString(); }
const logs=Array.from({length:23},(_,i)=>({id:`audit-${i}`,created_at:fixtureDate(i),user_name:`Colaborador ${String(i+1).padStart(2,'0')}`,user_email:`fixture-${i}@example.invalid`,action:actions[i%10],entity:['Sistema','Pedidos','Produtividade','Ordem de produção','Usuários','Sistema','Lote','Sistema','ERP','Lote'][i%10],success:i%10!==5}));
const readings=Array.from({length:23},(_,i)=>({id:`reading-${i}`,created_at:fixtureDate(i),processed_at:fixtureDate(i),lot_code:`LT-2026-${1047-i}`,piece_code:`PC-${8842-i}`,cell_name:cellNames[i%cellNames.length],operator_name:`Colaborador ${String(i%5+1).padStart(2,'0')}`,shift:i%3?'A':'B',result_status:['approved','approved','duplicated','approved','approved','blocked'][i%6],reader_type:'keyboard_barcode',status:'synced'}));
const archives=files.map((name,i)=>({id:`backup-${i}`,file_name:name,file_type:name.split('.').pop(),file_size:[493568,1258291,3565158,876544,130023424,2202009][i],generated_at:fixtureDate(i),expires_at:'2028-10-31T14:00:00Z',status:i===2?'archived':'available',external_storage_provider:[1,2,3].includes(i)?'google_drive':null,external_sync_status:i===5?'error':[1,2,3].includes(i)?'synced':null,external_web_url:[1,2,3].includes(i)?`https://drive.google.com/file/d/synthetic-${i}/view`:null,production_orders:i<2?{order_code:'Pedido 1234',customer_name:'Cliente Alfa'}:null}));
async function install(page,baseURL,theme) {
  const local=new URL(baseURL).origin;
  await page.route('**/*',route=>new URL(route.request().url()).origin===local?route.continue():route.abort());
  await page.routeWebSocket('**/*',socket=>socket.close());
  await page.addInitScript(value=>localStorage.setItem('theme',value),theme);
  await pcpFixture(page);
  const writes=[];
  await page.route('**/rest/v1/**',route=>{
    const req=route.request(),url=new URL(req.url()),name=url.pathname.split('/').pop().replace(/^ws_data_/,'');
    const reply=(data,count,code=200)=>route.fulfill({status:code,contentType:'application/json',headers:count==null?{}:{'content-range':count?`0-${Math.max(0,(Array.isArray(data)?data.length:1)-1)}/${count}`:'*/0','access-control-expose-headers':'content-range'},body:req.method()==='HEAD'?'':JSON.stringify(data)});
    if(!url.pathname.includes('/rpc/') && !['GET','HEAD'].includes(req.method())){writes.push(name);return reply({message:'Fixture de leitura'},null,403);}
    if(name==='system_audit_logs'){
      if(url.searchParams.has('id')) return reply({id:'audit-2',page:'Relatórios de Produtividade',device_id:'Desktop · Windows',metadata:{message:'Relatório gerado com sucesso para o período selecionado.'}});
      return reply(logs.slice(Number(url.searchParams.get('offset'))||0));
    }
    if(name==='production_collection_events')return reply(readings.slice(Number(url.searchParams.get('offset'))||0));
    if(name==='backup_files'){
      const rows=archives.filter(row=>{
        for(const field of ['status','external_storage_provider','external_sync_status','file_type']){
          const filter=url.searchParams.get(field);
          if(filter?.startsWith('eq.')&&row[field]!==filter.slice(3))return false;
          if(filter?.startsWith('neq.')&&row[field]===filter.slice(4))return false;
        }return true;
      });
      return reply(rows,rows.length);
    }
    if(name==='pcp_integration_settings')return reply({id:'drive-setting',integration_type:'google_drive',enabled:false,folder_path:'LeoFlow / Backups',last_sync_at:null,last_sync_error:null});
    return route.fallback();
  });
  await choosePcpSector(page,LSM);
  return writes;
}
for(const [width,theme] of [[1440,'light'],[390,'dark']]){
  test(`referências de arquivos e auditoria · ${width}px · ${theme}`,async({page,baseURL},testInfo)=>{
    test.setTimeout(90000);await page.setViewportSize({width,height:900});
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    const writes=await install(page,baseURL,theme);
    const out=path.join(testInfo.project.outputDir,'reference-fidelity');await mkdir(out,{recursive:true});
    async function capture(name){const file=`records-${name}-${width}-${theme}.png`,dest=path.join(out,file);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
      await page.screenshot({path:dest,fullPage:true,animations:'disabled'});await testInfo.attach(file,{path:dest,contentType:'image/png'});}
    await page.goto('downloads-backups');await expect(page.getByRole('heading',{name:'Downloads & Backups',exact:true})).toBeVisible();
    await expect(page.getByText(files[0],{exact:true})).toBeVisible();await expect(page.getByText('Cota de armazenamento não informada')).toBeVisible();
    await expect(page.getByRole('link',{name:'Enviar arquivo pelo importador do PCP'})).toHaveAttribute('href',/\/pcp\/importar$/);
    await capture('backups');await page.getByRole('button',{name:`Detalhes de ${files[0]}`,exact:true}).click();
    await expect(page.getByRole('dialog',{name:'Detalhes do arquivo'})).toBeVisible();await page.keyboard.press('Escape');
    await page.goto('logs-sistema');await expect(page.getByText('Colaborador 03',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Detalhes do log de Colaborador 03',exact:true}).click();
    await expect(page.getByText('Relatório gerado com sucesso para o período selecionado.',{exact:true})).toBeVisible();
    await capture('logs-sistema');await page.getByRole('button',{name:'Página 2',exact:true}).click();await expect(page.getByText('Colaborador 11',{exact:true})).toBeVisible();
    await page.goto('logs-integridade');await expect(page.getByText('PC-8842',{exact:true})).toBeVisible();
    await capture('integridade');await page.getByRole('button',{name:'Detalhes da leitura PC-8842'}).click();
    await expect(page.getByRole('dialog',{name:'Detalhes da leitura'})).toBeVisible();expect(errors).toEqual([]);expect(writes).toEqual([]);
  });
}
