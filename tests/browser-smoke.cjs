// Run against a disposable browser context and a loopback-only HTTP server.
// npm install --no-save --package-lock=false playwright
// npx playwright install chromium
// node tests/browser-smoke.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const {chromium} = require('playwright');
const KEY = 'sports-day-scoreboard:v1';
const ANN = 'sports-day-scoreboard:announcement:v1';
const PRACTICE = 'sports-day-scoreboard:rehearsal:v1';
const PRACTICE_ANN = 'sports-day-scoreboard:rehearsal:announcement:v1';
const fixture = {
 schemaVersion:1,id:'qa-fixture',revision:'qa-initial',updatedAt:1760000000000,
 settings:{title:'QA用 架空の運動会',school:'QA用 架空の小学校',date:'2026-10-01',raceScored:true,racePoints:[6,5,4,3,2,1],raceTie:'same'},
 teams:[{id:'qa-red',name:'赤組',color:'#d74b42'},{id:'qa-white',name:'白組',color:'#dedede'},{id:'qa-blue',name:'青組',color:'#3474c7'}],
 events:[
  {id:'qa-rank',name:'玉入れ',grade:'練習',type:'rank',scored:true,tie:'same',points:[50,40,30],winPoints:{win:10,draw:5,loss:0},results:{'qa-red':1,'qa-white':2,'qa-blue':3},heats:[],note:''},
  {id:'qa-direct',name:'大玉送り',grade:'練習',type:'direct',scored:true,tie:'same',points:[6,5,4,3,2,1],winPoints:{win:10,draw:5,loss:0},results:{'qa-red':50,'qa-white':50,'qa-blue':46},heats:[],note:''}
 ],audit:[]
};
const outDir = process.env.QA_OUTPUT_DIR || path.join(os.tmpdir(),'scoreboard-qa-'+Date.now());
function action(page,a){return page.locator('[data-action="'+a+'"]');}
async function waitText(page,selector,expected){
 await page.waitForFunction(({selector,expected})=>document.querySelector(selector)?.textContent.includes(expected),{selector,expected});
}
async function pngInfo(download){
 const file=await download.path();assert(file,'PNG download did not complete');const b=await fs.readFile(file);
 assert.equal(b.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert.equal(b.toString('ascii',12,16),'IHDR');
 return [b.readUInt32BE(16),b.readUInt32BE(20)];
}
async function main(){
 await fs.mkdir(outDir,{recursive:true});
 const html=await fs.readFile(path.join(__dirname,'..','index.html'));
 const server=http.createServer((req,res)=>{if(req.url==='/'||req.url==='/index.html'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(html);}else{res.writeHead(404);res.end();}});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext({acceptDownloads:true,viewport:{width:1440,height:900},reducedMotion:'reduce'});
  await context.addInitScript(({origin,KEY,fixture})=>{if(location.origin===origin&&!localStorage.getItem(KEY))localStorage.setItem(KEY,JSON.stringify(fixture));},{origin,KEY,fixture});
  const errors=[];
  context.on('page',p=>{p.on('pageerror',e=>errors.push(e.message));p.on('dialog',dialog=>dialog.accept().catch(()=>{}));});
  const page=await context.newPage();await page.goto(origin+'/');await waitText(page,'#meeting-title',fixture.settings.title);
  const original=await page.evaluate(({KEY,ANN})=>[localStorage.getItem(KEY),localStorage.getItem(ANN)],{KEY,ANN});
  const widths=[320,375,390,768,1024,1440],report=[];
  for(const width of widths){
   await page.setViewportSize({width,height:width<768?800:900});
   await page.screenshot({path:path.join(outDir,'entry-'+width+'.png'),fullPage:true});
   const metrics=await page.evaluate(()=>({pageWidth:document.documentElement.scrollWidth,viewport:innerWidth,primary:[...document.querySelectorAll('#quick-actions .action-card')].map(e=>({width:e.getBoundingClientRect().width,height:e.getBoundingClientRect().height}))}));
   report.push({width,...metrics});
  }
  await fs.writeFile(path.join(outDir,'viewport-metrics.json'),JSON.stringify(report,null,2));
  for(const row of report){assert(row.pageWidth<=row.viewport+2,'horizontal page overflow at '+row.width);assert(row.primary.every(r=>r.width>=48&&r.height>=48),'undersized CTA at '+row.width);}
  await page.locator('#ops-strip [data-action="ops-ready"]').click();
  await page.locator('#ops-dialog [data-ops-check="rules"]').check();
  await waitText(page,'#ops-manual-count','1 / 5');
  await page.screenshot({path:path.join(outDir,'readiness-check.png'),fullPage:true});
  await page.locator('#ops-dialog .dialog-foot [data-action="ops-close"]').click();
  await page.locator('#ops-strip [data-action="ops-review"]').click();
  await waitText(page,'#ops-dialog','全得点種目の入力が完了');
  await page.locator('#ops-dialog [data-action="ops-filter"][data-value="all"]').click();
  assert.equal(await page.locator('#ops-dialog .ops-event').count(),fixture.events.length);
  await page.screenshot({path:path.join(outDir,'input-review.png'),fullPage:true});
  await page.locator('#ops-dialog .dialog-foot [data-action="ops-close"]').click();
  await page.locator('.nav [data-view="data"]').click();
  await action(page,'backup-check-open').click();
  const backupPayload=JSON.stringify({app:'sports-day-scoreboard',kind:'backup',schemaVersion:1,data:fixture});
  await page.locator('#backup-check-file').setInputFiles({name:'qa-backup.json',mimeType:'application/json',buffer:Buffer.from(backupPayload)});
  await waitText(page,'#backup-check-dialog','形式確認済み');
  await waitText(page,'#backup-check-dialog','現在のデータとの関係');
  await page.screenshot({path:path.join(outDir,'backup-check.png'),fullPage:true});
  assert.deepEqual(await page.evaluate(({KEY,ANN})=>[localStorage.getItem(KEY),localStorage.getItem(ANN)],{KEY,ANN}),original);
  await page.locator('#backup-check-dialog [data-action="backup-check-close"]').click();
  await page.locator('.nav [data-view="results"]').click();
  await action(page,'award-open').click();await page.locator('#award-dialog[open] #award-canvas').waitFor();
  const cert=await Promise.all([page.waitForEvent('download'),action(page,'award-png').click()]);
  assert.deepEqual(await pngInfo(cert[0]),[3508,2480]);
  await page.screenshot({path:path.join(outDir,'certificate-preview.png'),fullPage:true});
  await action(page,'award-kind').filter({hasText:'全組の結果画像'}).click();
  const poster=await Promise.all([page.waitForEvent('download'),action(page,'award-png').click()]);
  assert.deepEqual(await pngInfo(poster[0]),[1920,1080]);
  await page.screenshot({path:path.join(outDir,'poster-preview.png'),fullPage:true});
  await action(page,'award-close').click();
  assert.deepEqual(await page.evaluate(({KEY,ANN})=>[localStorage.getItem(KEY),localStorage.getItem(ANN)],{KEY,ANN}),original);
  // The production viewer must remain independent of practice mode.
  await page.locator('.nav [data-view="entry"]').click();
  const [liveViewer]=await Promise.all([context.waitForEvent('page'),page.locator('a[href="#scoreboard-display"]').click()]);
  await liveViewer.waitForLoadState();await waitText(liveViewer,'#presentation',fixture.settings.title);
  const [practice]=await Promise.all([context.waitForEvent('page'),page.locator('a[href="#scoreboard-rehearsal"]').click()]);
  await practice.waitForLoadState();await waitText(practice,'#practice-banner','リハーサル中');
  await practice.locator('[data-action="practice-reset"][data-sample="complete"]').click();
  await practice.waitForFunction(key=>JSON.parse(localStorage.getItem(key)).events.every(e=>e.type==='race'||Object.keys(e.results).length===3),PRACTICE);
  await practice.locator('#quick-actions [data-action="announce-open"]').click();
  await practice.locator('[data-action="effect-preset"][data-value="festive"]').click();
  await practice.locator('[data-action="effect-countdown"][data-value="3"]').click();
  await practice.locator('[data-action="announce-set"][data-mode="standby"]').click();
  const [practiceViewer]=await Promise.all([context.waitForEvent('page'),practice.locator('#announce-dialog a[href="#scoreboard-rehearsal-display"]').click()]);
  await practiceViewer.waitForLoadState();await waitText(practiceViewer,'#presentation','発表まで');
  await practice.locator('[data-action="announce-set"][data-mode="winner"]').click();
  await practiceViewer.locator('.countdown-number').waitFor({timeout:5000});
  assert.equal(await practiceViewer.locator('.winner-card').count(),0);
  await practiceViewer.locator('.winner-card').waitFor({timeout:8000});
  await waitText(practiceViewer,'#presentation','リハーサル中');
  await practiceViewer.screenshot({path:path.join(outDir,'rehearsal-winner.png'),fullPage:true});
  await waitText(liveViewer,'#presentation',fixture.settings.title);
  assert(!(await liveViewer.locator('#presentation').textContent()).includes('リハーサル中'));
  await practice.locator('[data-action="announce-close"]').click();
  await practice.locator('[data-action="practice-reset"][data-sample="tie"]').click();
  await practice.locator('#quick-actions [data-action="announce-open"]').click();
  await practice.locator('[data-action="effect-preset"][data-value="simple"]').click();
  await practice.locator('[data-action="announce-set"][data-mode="winner"]').click();
  await waitText(practiceViewer,'#presentation','同順位 優勝');
  assert.equal(await practiceViewer.locator('.winner-card').count(),2);
  await practice.locator('[data-action="announce-close"]').click();
  await practice.locator('.nav [data-view="results"]').click();
  assert.equal(await action(practice,'award-open').count(),0);
  assert.deepEqual(await page.evaluate(({KEY,ANN})=>[localStorage.getItem(KEY),localStorage.getItem(ANN)],{KEY,ANN}),original);
  assert(await practice.evaluate(k=>!!localStorage.getItem(k),PRACTICE_ANN));
  assert.deepEqual(errors,[],'browser page errors');
  console.log('PASS: viewport checks, actual PNG bytes, read-only exports, rehearsal audience and real audience isolation, countdown and tied winner');
  console.log('Screenshots and metrics: '+outDir);
 }finally{
  if(browser)await browser.close();
  await new Promise(resolve=>server.close(resolve));
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
