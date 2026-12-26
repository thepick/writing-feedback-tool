// Exercise the browser's real HTTP cache. Playwright routing would disable it.
const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const root=path.resolve(__dirname,'..');
const index=fs.readFileSync(path.join(root,'index.html'),'utf8');
const js=[...index.matchAll(/<script [^>]*src="((?:js\/app\/|google-drive-migration\.js)[^"]*)"/g)].map(m=>m[1]);
const assets=['google-drive-migration.js',...fs.readdirSync(path.join(root,'js/app')).filter(f=>f.endsWith('.js')).map(f=>'js/app/'+f)];
assert(js.at(-1).startsWith('js/app/10-main-app.js?'), 'Load all application dependencies before starting a class');
assert.deepEqual(js.map(url=>url.split('?')[0]).sort(),assets.sort());
assert(js.every(url=>/\?v=[a-f0-9]{12}$/.test(url)),'Every local script needs a content version');
let mode='previous',previousLoads=0;
const server=http.createServer((req,res)=>{
    const url=req.url.slice(1);
    res.setHeader('Content-Security-Policy',"default-src 'self' data: blob: 'unsafe-inline'");
    if(!url){
        res.setHeader('Content-Type','text/html');
        res.setHeader('Cache-Control','no-cache');
        return res.end(mode==='previous'?'<script src="js/app/10-main-app.js?v=student-identity-v2-6"></script>':index);
    }
    if(url==='js/app/10-main-app.js?v=student-identity-v2-6'){
        previousLoads++;
        res.setHeader('Cache-Control','public,max-age=86400');
        res.setHeader('Content-Type','application/javascript');
        return res.end('window.previousWriter=true');
    }
    if(!js.includes(url)){res.writeHead(404);return res.end()}
    res.setHeader('Content-Type','application/javascript');
    if(mode.startsWith('mixed:') && url.split('?')[0]==='js/app/'+mode.slice(6))return res.end("localStorage.setItem('wrong-build','ran')");
    res.end(fs.readFileSync(path.join(root,url.split('?')[0])));
});
(async()=>{
 const browser=await chromium.launch({channel:'msedge'}),cases=[];
 try{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const origin='http://127.0.0.1:'+server.address().port+'/';
    for(const scenario of ['cached','clean','mixed:assessment.js','mixed:photo-crop.js','mixed:99-lightbox.js','mixed:10-main-app.js']){
        const p=await browser.newPage();
        const errors=[];
        p.on('pageerror',e=>errors.push(e.message));
        mode='previous';
        if(scenario!=='clean'){
            await p.goto(origin);await p.goto(origin);
            assert(await p.evaluate(()=>window.previousWriter));
            if(scenario==='cached')assert.equal(previousLoads,1);
            await p.evaluate(()=>{
                localStorage.setItem('wft_students','["Robin"]');
                localStorage.setItem('wft_portfolio','{"Robin":{"sessions":[]}}');
                localStorage.setItem('wft_settings','{"students":["Robin"]}');
            });
        }
        mode=scenario;
        await p.goto(origin);
        await p.evaluate(()=>window.wftOpening);
        const state=await p.evaluate(async()=>({
            old:!!window.previousWriter,db:(await indexedDB.databases()).some(d=>d.name.startsWith('wft-reports-v1:')),
            receipt:localStorage.getItem('wft:v2:local:wft:reports:receipt'),stale:localStorage.getItem('wrong-build'),
            ready:!!window.wftWritingDraft,blocked:!!document.querySelector('[data-release-error]'),
            portfolio:localStorage.getItem('wft_portfolio'),settings:localStorage.getItem('wft_settings'),
            flags:[window.WFT_PROACTIVE_STRIP_V1,window.WFT_IMAGE_COMPRESSION_V1,window.WFT_PORTFOLIO_INDEX_V1,window.WFT_STORAGE_HEALTH_UI_V1,window.WFT_SPLIT_STUDENT_FILES_V1,window.WFT_ASYNC_PORTFOLIO_ACCESS_V1,window.WFT_INDEXEDDB_CACHE_V1,window.WFT_STUDENT_ID_MAP_V1,window.WFT_LAZY_PORTFOLIO_LOAD_V1]
        }));
        assert(!state.old&&!state.stale,scenario);
        assert.equal(!!state.db,!scenario.startsWith('mixed:'));
        assert.equal(!!state.receipt,!!state.db);
        if(scenario.startsWith('mixed:')){
            assert(state.blocked&&!state.ready,scenario);
            assert.equal(state.portfolio,'{"Robin":{"sessions":[]}}');
            assert.equal(state.settings,'{"students":["Robin"]}');
        }else{
            assert.deepEqual(errors,[]);
            assert(state.ready&&!state.blocked);
            assert.deepEqual(state.flags,[true,true,true,true,true,false,false,false,false]);
            assert(await p.evaluate(()=>!!wftReports && students.length===0));
            if(scenario==='cached')assert.equal(state.portfolio,'{"Robin":{"sessions":[]}}');
        }
        cases.push({name:scenario,passed:true});
        await p.close();
    }
    if(process.env.WFT_TEST_REPORT)fs.writeFileSync(process.env.WFT_TEST_REPORT,JSON.stringify({cases}));
    console.log('Version checks passed',cases);
 }finally{server.close();await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
