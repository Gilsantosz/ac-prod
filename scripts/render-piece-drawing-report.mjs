// Local export of engineering evidence; no external service or production session.
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
const directory=resolve(process.argv[2]);
const records=JSON.parse(await readFile(join(directory,'results.json'),'utf8'));
const browser=await chromium.launch({headless:true});
try {
  const page=await browser.newPage({viewport:{width:1440,height:1000},deviceScaleFactor:1});
  await page.goto(pathToFileURL(join(directory,'index.html')).href);
  for(const record of records) {
    const img=page.locator(`[id="${record.name}"] img`);
    await img.screenshot({path:join(directory,`${record.name}.png`)});
  }
  await page.screenshot({path:join(directory,'gallery.png'),fullPage:true});
  await page.addStyleTag({content:'body{padding:18px}section{grid-template-columns:repeat(3,1fr);gap:12px}article{padding:12px}article>p,article>details{display:none}article img{height:210px}h2{font-size:16px;margin:6px 0}h2 small{display:block;font-size:12px}main>p{font-size:12px}h1{font-size:24px}'});
  await page.screenshot({path:join(directory,'contact-sheet.png'),fullPage:true});
} finally {await browser.close();}
