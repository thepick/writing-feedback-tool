// No Google traffic leaves these disposable contexts. Exercise the production
// folder lookup, multipart writer, conditional update, confirmation and reload.
const {chromium}=require('playwright');
const {assert,app,seed,setup,finish,origin}=require('./support/portfolio-fixture');
const local=require('./support/local-app-route');
const cases=[],errors=[],files=new Map(),book='wft-portfolio.json',folder='WritingFeedbackTool-v2';
let counter=0,duplicate=false,lose=false,patch=false;
const pass=name=>{assert.deepEqual(errors,[]);cases.push({name,passed:true});console.log('PASS',name)};
const stamp=()=>new Date(1790000000000+(++counter)*1000).toISOString();
const old={'wft:primary-owner':'old','wft:reports:expected':'old','wft:reports:receipt':'invalid',
    wft_settings:'{"studentIdMap":{"Damien":"other"}}',wft_students:'["Damien"]',
    wft_portfolio:'{"Damien":{"studentId":"mismatch","sessions":[]}}',wft_drive_folder_id:'old'};
async function drive(route){
    const req=route.request(),u=new URL(req.url()),q=u.searchParams.get('q'),method=req.method();
    const ok=json=>route.fulfill({json});
    try {
        assert.equal(req.headers().authorization,'Bearer teacher');
        if(u.pathname.endsWith('/userinfo'))return ok({id:'teacher',name:'Test Teacher',email:'test@example.test'});
        const id=u.pathname.split('/').at(-1);
        if(q){
            const name=q.match(/name='([^']+)'/)?.[1];
            if(name!==folder)assert(q.includes("'class' in parents"),q);
            const file=files.get(name);
            return ok({files:file?(duplicate&&name===book?[file.meta,file.meta]:[file.meta]):[]});
        }
        if(method==='POST'&&!u.pathname.startsWith('/upload/')){
            const meta={...req.postDataJSON(),id:'class',trashed:false};
            assert.equal(meta.name,folder);files.set(folder,{meta});return ok(meta);
        }
        const current=[...files.values()].find(x=>x.meta.id===id);
        if(method==='GET'){
            assert(current,'Unknown file '+id);
            if(lose==='read'&&current.meta.name===book&&u.searchParams.has('alt')){
                lose=false;return ok({});
            }
            return route.fulfill({json:u.searchParams.has('alt')?current.data:current.meta,headers:{'access-control-expose-headers':'ETag',etag:'"'+current.meta.modifiedTime+'"'}});
        }
        const text=req.postData(),parts=text.split(text.split('\r\n')[0]);
        const body=i=>parts[i].split('\r\n\r\n').slice(1).join('\r\n\r\n').trim();
        const meta=method==='PATCH'?{...current.meta}:JSON.parse(body(1));
        if(method==='PATCH'&&meta.name===book){
            assert.equal(req.headers()['if-match'],'"'+meta.modifiedTime+'"');patch=true;
        }
        assert.deepEqual(meta.parents,['class']);
        meta.id=meta.id||'file'+(++counter);
        meta.modifiedTime=stamp();
        files.set(meta.name,{meta,data:meta.mimeType?.startsWith('image/')?null:JSON.parse(body(2))});
        if(lose===true&&meta.name===book)lose='read';
        return ok(meta);
    }catch(e){errors.push(e.message.slice(0,160));console.error(errors.at(-1));return route.abort()}
}
(async()=>{
 const browser=await chromium.launch({channel:'msedge'});
 let p;
 async function device(){
    const ctx=await browser.newContext({viewport:{width:390,height:840},serviceWorkers:'block'});
    await ctx.route('**/*',r=>new URL(r.request().url()).hostname==='www.googleapis.com'?drive(r):local(r,app));
    await ctx.addInitScript(old=>{
        if(location.origin!=='http://127.0.0.1:8765')return;
        if(!localStorage.getItem('wft_students'))Object.assign(localStorage,old);
        sessionStorage.setItem('wft:workspace','{"id":"old"}');
    },old);
    p=await ctx.newPage();
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(13000);
    await p.goto(origin);
    await p.waitForFunction(()=>window.wftWritingDraft);
    assert(await p.evaluate(()=>!!wftReports&&!wftWorkspaceLocked&&!students.length&&!driveAccessToken));
    await p.evaluate(()=>{window.startWftSyncPolling=window.scheduleWftCloudSync=()=>{};finishWftGoogleSignInWithAccessToken('teacher',3600,'','test')});
    await connected();
 }
 async function connected(){
    await p.waitForFunction(()=>window.wftReports?.owner==='teacher' && wftSyncState.lastPollAt && !wftSyncState.isSyncing);
 }
 const run=()=>p.evaluate(()=>syncWftNow('manual',{immediate:true}));
 const stored=()=>p.evaluate(async()=>Object.values((await wftReports.snapshot()).portfolio).flatMap(s=>s.sessions).map(s=>s.originalText));
 try{
    await device();
    pass('Old Damien collision, stale token, receipt and owner ignored on startup and Google sign-in');
    await p.evaluate(()=>{window.transport=fetch;window.messages=[];const issue=reportAnalysisIssue;window.reportAnalysisIssue=(m,s)=>{messages.push(m);return issue(m,s)}});
    const sample=await seed(p);
    await p.evaluate(()=>{window.fetch=transport;manualSaveToDrive()});
    await p.waitForFunction(()=>!manualSyncInProgress&&!wftSyncState.isSyncing);
    const first=await stored();
    assert.equal(first.length,1);
    assert.equal(Object.values(files.get(book).data)[0].sessions[0].originalText,first[0]);
    assert(await p.evaluate(()=>!wftLocal.getItem(WFT_UPLOAD)));
    pass('Manual save commits the exact report and verifies Drive content');
    await p.reload();await connected();
    assert.deepEqual(await stored(),first);
    assert.deepEqual(await p.evaluate(keys=>Object.fromEntries(keys.map(k=>[k,localStorage.getItem(k)])),Object.keys(old)),old);
    pass('Reload resumes verified account without touching earlier records');
    await p.context().close();
    await device();
    assert.deepEqual(await stored(),first);
    pass('A new device pulls the roster and saved report from the new folder');
    const revise=text=>p.evaluate(async text=>{
        await wftReports.flush();
        const [name]=Object.keys(wftReports.portfolio);
        const record=await wftReports.history(name);
        record.sessions[0].originalText=text;
        await wftReports.commit({students:{[name]:record}},wftReports.revision);
        markWftPortfolioDirty('explicit-sync-to-portfolio');
    },text);
    await revise('A revised essay.');lose=true;
    assert.equal(await run(),false);
    assert(await p.evaluate(()=>!!wftLocal.getItem(WFT_UPLOAD)));
    assert(patch);assert(await run());
    assert.deepEqual(await stored(),['A revised essay.']);
    pass('Conditional write with failed readback keeps a retry and never duplicates a paper');
    duplicate=true;assert.equal(await run(),false);duplicate=false;
    pass('Duplicate portfolios stop synchronization');
    await revise('My version.');
    const remote=files.get(book);Object.values(remote.data)[0].sessions[0].originalText='Other version.';remote.meta.modifiedTime=stamp();
    assert.equal(await run(),false);
    assert(await p.evaluate(()=>wftReports.extras.conflicts.length===1&&!!wftLocal.getItem(WFT_UPLOAD)));
    pass('Conflicting revisions retained on device without publishing');
    await p.click('#portfolioConflictReview');
    await p.click('.wft-confirm-ok');
    await p.waitForFunction(()=>!wftSyncState.isSyncing && !wftReports.extras.conflicts?.length && !wftLocal.getItem(WFT_UPLOAD));
    assert.deepEqual((await stored()).sort(),['My version.','Other version.']);
    assert(await run());
    assert.equal((await stored()).length,2);
    pass('Explicit review keeps both versions exactly once');
    finish(cases,{});
 }catch(e){
    console.error(errors,e.message.slice(0,260),e.stack?.split('\n')[1]);
    console.error(await p.evaluate(()=>[window.messages,window.activeStudent,window.wftIdentityFailure?.message,wftSyncState.lastError?.message,wftSyncState.lastError?.stack?.slice(0,440),portfolioStorageStatus.innerText,!!wftReports,wftReports?.owner,!!pendingPortfolioSync,wftSyncState.lastPollAt,document.querySelector('.wft-confirm-ok')?.innerText,students.length,document.getElementById('driveSyncStatus')?.innerText]).catch(()=>null),[...files.keys()]);
    process.exitCode=1;
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
