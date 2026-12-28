// No Google traffic leaves these disposable contexts. Exercise the production
// folder lookup, multipart writer, conditional update, confirmation and reload.
const {chromium}=require('playwright');
const {assert,app,seed,setup,finish,origin}=require('./support/portfolio-fixture');
const local=require('./support/local-app-route');
const cases=[],errors=[],files=new Map(),book='wft-portfolio.json',folder='WritingFeedbackTool-v2';
let upload,uploadedBytes=0;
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
            return ok({files:file?(duplicate===name?[file.meta,file.meta]:[file.meta]):[]});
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
        if (method==='PUT'){
            assert.equal(u.searchParams.get('upload_id'),'session');
            uploadedBytes=req.postDataBuffer().length;
            assert.equal(upload.size,uploadedBytes);
            const meta={...upload.meta,modifiedTime:stamp()};
            files.set(meta.name,{meta,data:JSON.parse(req.postData())});
            return ok(meta);
        }
        if (u.searchParams.get('uploadType')==='resumable'){
            const meta=current?.meta || {...req.postDataJSON(),id:'large'};
            assert.equal(method,current?'PATCH':'POST');
            assert.equal(meta.name,book);
            if (current) assert.equal(req.headers()['if-match'],'"'+current.meta.modifiedTime+'"');
            upload={meta,size:Number(req.headers()['x-upload-content-length'])};
            return route.fulfill({status:200,headers:{'access-control-expose-headers':'Location',
                location:'https://www.googleapis.com/upload/drive/v3/files?upload_id=session'}});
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
        files.set(meta.name,{meta,data:parts[2].includes('Content-Type: image/')?null:JSON.parse(body(2))});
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
    p.on('dialog',async d=>{console.log('Dialog',d.message().slice(0,200));await d.dismiss()});
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(40000);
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
 // Isolate this attempt. A real online event would race the failed-readback fixture.
 const runOffline=()=>p.evaluate(async()=>{
    Object.defineProperty(navigator,'onLine',{value:false,configurable:true});
    try{return await syncWftNow('manual',{immediate:true});}
    finally{delete navigator.onLine;}
 });
 const stored=()=>p.evaluate(async()=>Object.values((await wftReports.snapshot()).portfolio).flatMap(s=>s.sessions).map(s=>s.originalText));
 try{
    await device();
    pass('Old Damien collision, stale token, receipt and owner ignored on startup and Google sign-in');
    await p.evaluate(()=>{window.transport=fetch;window.messages=[];const issue=reportAnalysisIssue;window.reportAnalysisIssue=(m,s)=>{messages.push(m);return issue(m,s)}});
    const sample=await seed(p);
    const banner=()=>p.locator('#portfolioStorageStatus');
    assert.equal(await runOffline(),false);
    assert(await banner().isHidden(), 'An unsaved analysis is not a failed upload');
    await p.evaluate(()=>{window.fetch=transport;manualSaveToDrive()});
    await p.waitForFunction(()=>!manualSyncInProgress&&!wftSyncState.isSyncing);
    const first=await stored();
    assert(await p.evaluate(async()=>!!(await PortfolioConversion.verify(await PortfolioConversion.backup())).counts.reports));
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
    // Reset collides with newer work on another device. Preserve it only
    // after explicit review, then verify the empty class on a fresh device.
    const savedFiles=structuredClone(files);
    const reset=()=>p.evaluate(async()=>{
        const original=wftConfirm;
        window.wftConfirm=async()=>true;
        try { await resetCurrentClassData(); } finally { window.wftConfirm=original; }
        if(wftSyncState.currentSyncPromise)await wftSyncState.currentSyncPromise;
    });
    const review=async()=>{
        await p.click('#reviewReset');
        await p.waitForSelector('.wft-confirm-ok');
    };
    const done=()=>p.waitForFunction(()=>!reviewingClassReset&&!wftSyncState.isSyncing);
    const stranded=files.get(book);
    const [writer]=Object.keys(stranded.data);
    const incoming=stranded.data[writer].sessions[0];
    incoming.originalText='A report revised on another device.';
    stranded.meta.modifiedTime=stamp();
    await reset();
    assert.match(await p.innerText('#driveSyncTextHeader'),/Student ID conflict/);
    assert(await p.isVisible('#reviewReset'));
    await p.click('#portfolioDismiss');
    assert(await banner().isHidden());
    await p.click('#syncClass');await done();
    assert(await p.isVisible('#reviewReset'));
    const blocked=structuredClone(files);
    await p.evaluate(()=>Object.defineProperty(navigator,'onLine',{value:false,configurable:true}));
    await p.click('#reviewReset');await done();
    assert.deepEqual(files,blocked);
    await p.evaluate(()=>delete navigator.onLine);
    const originalId=stranded.data[writer].studentId;
    stranded.data[writer].studentId=incoming.studentId='another-student';
    await p.click('#reviewReset');await done();
    assert.equal(await p.locator('.wft-confirm-ok').count(),0);
    assert.equal(files.get(book).data[writer].studentId,'another-student');
    stranded.data[writer].studentId=incoming.studentId=originalId;
    pass('Offline and mismatched IDs refuse the reset, manual sync restores a dismissed warning');
    await p.evaluate(()=>window.scrollTo(0,0));
    await p.setViewportSize({width:320,height:720});
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await review();
    assert.match(await p.innerText('.wft-confirm-body'),/1 report/);
    await p.keyboard.press('Escape');await done();
    assert.deepEqual(files,blocked);
    assert.equal(await p.locator('#recoveredList details').count(),0);
    await review();
    incoming.originalText='A second revision during review.';
    stranded.meta.modifiedTime=stamp();
    await p.click('.wft-confirm-ok');await done();
    assert.deepEqual(files.get(book),stranded);
    assert(await p.isVisible('#reviewReset'));
    assert.equal(await p.locator('#recoveredList details').count(),0);
    pass('Cancel and changed Drive version leave the reset blocked and the newer paper untouched');
    await review();
    await p.evaluate(async()=>{await wftReports.commit({values:{wft_selectedStudent:''}},await wftReports.flush())});
    await p.click('.wft-confirm-ok');await done();
    assert.equal(await p.locator('#recoveredList details').count(),0);
    assert.equal(files.get(book).data[writer].sessions[0].originalText,incoming.originalText);
    pass('New local edit invalidates reset approval');
    await review();
    await p.click('.wft-confirm-ok');await done();
    assert.deepEqual(files.get(book).data,{});
    assert(await banner().isHidden());
    const copy=async()=>p.evaluate(()=>wftLocal.keys().filter(k=>k.startsWith(WFT_RECOVERED_PREFIX)).flatMap(k=>readRecoveryBatch(wftLocal.getItem(k)).work.flatMap(row=>row.sessions)));
    assert.deepEqual(await copy(),[incoming]);
    await p.reload();await connected();
    assert.deepEqual(await copy(),[incoming]);
    await p.click('#syncClass');await done();
    assert.deepEqual(await copy(),[incoming]);
    await p.context().close();await device();
    assert.deepEqual(await stored(),[]);
    assert.deepEqual(await copy(),[]);
    pass('Reviewed reset preserves exact changed report locally, survives reload and leaves another device empty');
    await p.evaluate(async()=>{
        await wftReports.commit({values:{[WFT_UPLOAD]:JSON.stringify({revision:'offline',disconnected:true})}},await wftReports.flush());
    });
    await p.click('#syncClass');
    await p.waitForSelector('.wft-confirm-ok');
    assert.match(await p.innerText('.wft-confirm-body'),/test@example.test/);
    await p.keyboard.press('Escape');
    assert(!await p.evaluate(()=>JSON.parse(wftLocal.getItem(WFT_UPLOAD)).account));
    await p.click('#syncClass');await p.click('.wft-confirm-ok');
    await p.waitForFunction(()=>!syncClass.disabled);
    assert(await p.evaluate(()=>!wftLocal.getItem(WFT_UPLOAD)));
    pass('Sync saved work checks the account before sending disconnected changes');
    await p.context().close();
    files.clear();
    await device();
    await p.evaluate(async()=>{addStudent('Pip');await wftReports.flush()});
    files.clear();
    for(const [key,file] of savedFiles)files.set(key,file);
    await reset();
    assert(await p.isVisible('#reviewReset'));
    await review();
    assert.equal(await p.innerText('.wft-confirm-ok'),'Use Drive class');
    const download=p.waitForEvent('download');
    const reload=p.waitForEvent('load');
    await p.click('.wft-confirm-ok');
    assert.equal((await download).suggestedFilename(),'before-undoing-reset.json');
    await reload;await connected();
    assert.deepEqual(await stored(),first);
    assert.equal(await p.evaluate(name=>wftStudentId(name),writer),savedFiles.get(book).data[writer].studentId);
    assert.deepEqual(files.get(book),savedFiles.get(book));
    pass('Different same-name ID offers to undo the local reset and restore the intact Drive class');
    const revise=text=>p.evaluate(async text=>{
        await wftReports.flush();
        const [name]=Object.keys(wftReports.portfolio);
        const record=await wftReports.history(name);
        record.sessions[0].originalText=text;
        await wftReports.commit({students:{[name]:record}},wftReports.revision);
        markWftPortfolioDirty('explicit-sync-to-portfolio');
        return {name,id:record.sessions[0].id};
    },text);
    await revise('A revised essay.');
    assert.equal(await runOffline(),false);
    assert.match(await banner().innerText(), /Download a recovery copy/);
    lose=true;
    assert.equal(await run(),false);
    assert(await p.evaluate(()=>!!wftLocal.getItem(WFT_UPLOAD)));
    assert(await banner().isVisible());
    assert(patch);assert(await run());
    assert(await banner().isHidden(), 'Verified recovery clears the sync warning');
    assert.deepEqual(await stored(),['A revised essay.']);
    pass('Conditional write with failed readback keeps a retry and never duplicates a paper');
    duplicate=folder;assert.equal(await run(),false);
    pass('Duplicate folders stop a device with a cached folder ID');
    duplicate=book;assert.equal(await run(),false);duplicate=false;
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
    await p.evaluate(async()=>{
        const [name]=Object.keys(wftReports.portfolio);
        if (!removeStudentSession(name,wftReports.portfolio[name].sessions[0].id)) throw Error('Removal failed');
        await wftReports.flush();
    });
    assert(await run());
    assert.equal((await stored()).length,1);
    pass('Report removal syncs with an existing Drive history');
    await p.evaluate(async()=>{
        window.wftTextInput=async()=>'Corrected Name';
        window.wftConfirm=async()=>true;
        await renameStudent(Object.keys(wftReports.portfolio)[0]);
        await wftReports.flush();
    });
    assert(await run());
    assert.deepEqual(Object.keys(files.get(book).data),['Corrected Name']);
    pass('Rename keeps the same immutable report owner');
    await p.evaluate(async()=>{await removeStudent('Corrected Name');await wftReports.flush()});
    assert(await run());
    assert.deepEqual(Object.keys(files.get(book).data),[]);
    pass('Class removal leaves no orphaned Drive report');
    await setup(p,sample);
    await p.evaluate(async()=>{
        const roster=bulk(1);
        const one=roster[names[0]];
        // A saved local photo must also travel on the next online sync.
        const canvas=document.createElement('canvas');
        canvas.width=canvas.height=10;
        one.sessions[0].images=[{name:'work.png',mimeType:'image/png',dataUrl:canvas.toDataURL()}];
        await wftReports.commit({students:roster},await wftReports.flush());
        markWftPortfolioDirty('explicit-sync-to-portfolio');
    });
    assert(await run());
    assert(files.get(book).data['Writer 1'].sessions[0].images[0].driveFileId);
    pass('Queued local photo is uploaded before Drive confirms the report');
    await p.evaluate(async()=>{
        const name=names[0],one=await wftReports.history(name);
        const row=one.sessions[0];
        const replacement={...row,id:'replacement',originalText:'A second version.'};
        pendingPortfolioSync={studentName:name,ownerConfirmedAt:new Date().toISOString(),ownerGeneration:writingOwnerGeneration(name),
            studentId:row.studentId,signature:replacement.id,sessionData:replacement,
            replaceSource:{sourceStudentName:name,sourceSessionId:row.id,sourceStudentId:row.studentId}};
        persistPendingPortfolioSync();
        if (!await commitPendingPortfolioSync(pendingPortfolioSync))throw Error('Replacement failed');
        if (!JSON.parse(wftLocal.getItem(WFT_UPLOAD)).deletions)throw Error('Missing history retry');
    });
    assert(await run());
    assert.deepEqual(files.get(book).data['Writer 1'].sessions.map(s=>s.id),['replacement']);
    pass('Replacement stores and publishes the deletion receipt with an existing history');
    await p.evaluate(async()=>{
        const name=names[1],row=paper(1,99);
        pendingPortfolioSync={studentName:name,ownerConfirmedAt:new Date().toISOString(),
            ownerGeneration:writingOwnerGeneration(name),studentId:row.studentId,signature:row.id,sessionData:row};
        persistPendingPortfolioSync();
        await removeStudent(name);
        await wftReports.flush();
    });
    await p.reload();await p.waitForFunction(()=>!!window.wftWritingDraft && !wftWorkspaceLocked);
    assert(await p.evaluate(()=>getPendingPortfolioSync()?.detached && pendingNeedsRecovery(getPendingPortfolioSync())));
    pass('Removing a student leaves the pending paper detached and the class usable on reload');
    await p.context().close();
    files.clear();
    await device();
    await p.evaluate(()=>{window.transport=fetch});
    await setup(p,await seed(p));
    await p.evaluate(async()=>{
        window.fetch=transport;
        clearPendingPortfolioSync();
        await wftReports.flush();
        markWftPortfolioDirty('explicit-sync-to-portfolio');
    });
    assert(await run());
    await p.evaluate(async()=>{
        const roster=bulk(20);
        roster[names[0]].sessions=Array.from({length:76},(_,j)=>paper(0,j));
        for(const record of Object.values(roster)) for(const row of record.sessions)
            row.notebookPrintHtml='<p>'+('My writing. '.repeat(900))+'</p>';
        await wftReports.commit({students:roster},await wftReports.flush());
        markWftPortfolioDirty('explicit-sync-to-portfolio');
    });
    assert(await run());
    assert(uploadedBytes>5000000);
    const edited=await revise('Revised in a large class.');
    assert(await run());
    assert.equal(files.get(book).data[edited.name].sessions.find(s=>s.id===edited.id).originalText,'Revised in a large class.');
    await p.context().close();
    await device();
    assert.equal((await stored()).length,556);
    assert((await stored()).includes('Revised in a large class.'));
    assert(await p.evaluate(async()=>{
        const records=(await wftReports.snapshot()).portfolio;
        const ids=new Set(records['Writer 1'].sessions.map(row=>row.id));
        return Array.from({length:76},(_,i)=>'record-0-'+i).every(id=>ids.has(id)) &&
            Object.entries(records).every(([name,s])=>s.sessions.length===(name==='Writer 1'?76:20) &&
                s.sessions.every(row=>row.notebookPrintHtml.length>10000));
    }));
    pass('Large resumable upload preserves all 76 reports for one writer and every notebook on a new device');
    finish(cases,{uploadedBytes});
 }catch(e){
    console.error(errors,e.message.slice(0,260),e.stack?.split('\n')[1]);
    console.error(await p.evaluate(()=>[window.messages,window.activeStudent,window.wftIdentityFailure?.message,wftSyncState.lastError?.message,wftSyncState.lastError?.stack?.slice(0,440),portfolioStorageStatus.innerText,!!wftReports,wftReports?.owner,!!pendingPortfolioSync,wftSyncState.lastPollAt,document.querySelector('.wft-confirm-ok')?.innerText,students.length,document.getElementById('driveSyncStatus')?.innerText]).catch(()=>null),[...files.keys()]);
    process.exitCode=1;
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
