const {chromium,open,setup,seed,finish,assert}=require('./support/portfolio-fixture');
(async()=>{
 const b=await chromium.launch({channel:'msedge'}),cases=[];
 function check(name,value){cases.push({name,passed:!!value});assert(value,name)}
 try{
 const p=await open(b),fixture=await seed(p);
 await setup(p,fixture);
 const old=await p.evaluate(async()=>{
    const book=bulk(1);
    book['Writer 1'].sessions=Array.from({length:49},(_,i)=>paper(0,i));
    book['Writer 2'].sessions[0].images=[{dataUrl:'data:image/png;base64,AAAA'},{driveFileId:'image-ref'}];
    wftLocal.setItem('wft_portfolio',JSON.stringify(book));
    const file=await PortfolioConversion.backup();
    await PortfolioConversion.convert(file,{closed:true});
    return JSON.parse(file).content;
 });
 await p.reload();
 check('pending and media converted',await p.evaluate(async()=>await wftOpening && !!getPendingPortfolioSync()));
 await setup(p,fixture);
 const btn=p.locator('#portfolioLocalCommit');
 check('visible Save on this device control',await btn.isVisible());
 await btn.press('Enter');
 await p.waitForFunction(()=>!pendingPortfolioSync && wftReports.portfolio.Pip);
 await p.waitForFunction(()=>!document.getElementById('portfolioLocalCommit').hasAttribute('aria-busy'));
 check('keyboard save moves focus to the receipt',await p.evaluate(()=>document.activeElement.id==='portfolioSaveStatus'));
 check('saved receipt stays accurate on repeated save',await p.evaluate(async()=>{
    await commitLocalReport();
    return /Saved on this device/.test(document.getElementById('portfolioSaveStatus').textContent);
 }));
 check('local save confirmed, upload not confirmed',await p.evaluate(()=>!!wftLocal.getItem(WFT_UPLOAD)&&!wftLocal.getItem(WFT_PENDING)));
 check('local save is unavailable without a pending report',await btn.isDisabled());
 await p.reload();
 check('after commit crash, only one copy',await p.evaluate(async()=>await wftOpening && !getPendingPortfolioSync() && (await wftReports.history('Pip')).sessions.length===1));
 await setup(p,fixture);
 check('cache clear keeps reports, photos and receipts',await p.evaluate(async old=>{
    wftConfirm=async()=>true;
    const saved=wftLocal.getItem(WFT_UPLOAD);
    const result=await clearWftLocalCache();
    return result && wftLocal.getItem(WFT_UPLOAD)===saved && stableStringify(await wftReports.history('Writer 2'))===stableStringify(old);
 },old.data.portfolio['Writer 2']));
 check('missing photo blocks completion and keeps pending',await p.evaluate(async()=>{
    window.hold=row=>{
        const name=row.studentName;
        pendingPortfolioSync={studentName:name,studentId:row.studentId,signature:row.id,sessionData:row,
            ownerGeneration:writingOwnerGeneration(name),ownerConfirmedAt:new Date().toISOString()};
        persistPendingPortfolioSync();
        return pendingPortfolioSync;
    };
    const missing=hold({...paper(0,49),images:[{dataUrlRemovedForStorage:true}]});
    return !await commitPendingPortfolioSync(missing) && getPendingPortfolioSync()===missing && !!wftLocal.getItem(WFT_PENDING);
 }));
 check('injected transaction failure preserves pending, retry exactly once',await p.evaluate(async()=>{
    const item=hold(paper(0,49));
    await wftReports.flush();
    const db=wftReports.db,write=db.write;
    db.write=function(id,v,op){return write.call(db,id,v,op,()=>{throw new DOMException('Full','QuotaExceededError')})};
    let blocked=false;
    try{await commitPendingPortfolioSync(item)}catch(e){blocked=e.name==='QuotaExceededError'}
    db.write=write;
    const copy=await wftReports.snapshot();
    return blocked && copy.portfolio['Writer 1'].sessions.length===49 && !!copy.values[WFT_PENDING] &&
        await commitPendingPortfolioSync(item) && (await wftReports.history('Writer 1')).sessions.length===50;
 }));
 check('51st paper, clock rollback, same dates and other owners',await p.evaluate(async()=>{
    const second=await wftReports.history('Writer 2');
    const before=await wftReports.history('Writer 1');
    const deletions=stableStringify(getDeletionsData().deletedSessions);
    const row={...paper(0,50),createdAt:'2000-01-01T00:00:00Z'};
    if(!await commitPendingPortfolioSync(hold(row)))return false;
    const next=await wftReports.history('Writer 1');
    return next.sessions.length===51 && next.sessions.some(x=>x.id===row.id) &&
        before.sessions.every(old=>next.sessions.some(s=>s.id===old.id && stableStringify(s)===stableStringify(old))) &&
        stableStringify(getDeletionsData().deletedSessions)===deletions &&
        stableStringify(second)===stableStringify(await wftReports.history('Writer 2'));
 }));
 check('charts and individual exports',await p.evaluate(async()=>{
    const s=await wftReports.history('Writer 1');
    return !!portfolioScoreHistory(s.sessions) && buildStudentSessionsCsv('Writer 1',s).includes('Writer 1') &&
        buildStudentPortfolioHtml('Writer 1',s,'2026',new Map()).includes('Writer 1');
 }));
 check('stale archive cannot clear work',await p.evaluate(async()=>{
    const s=captureWftArchiveClassState();
    await commitPendingPortfolioSync(hold(paper(2,1)));
    return clearCurrentClassAfterSuccessfulArchive(s)===false && (await wftReports.history('Writer 3')).sessions.length===2;
 }));
 check('large photo fallback retains live attachment, saves it in IndexedDB',await p.evaluate(async()=>{
    const persist=wftReports.persist.bind(wftReports);
    wftReports.persist=q=>{
        if(JSON.stringify(q).includes('AAAA-photo'))throw new DOMException('full','QuotaExceededError');
        persist(q);
    };
    const item=hold({...paper(3,1),images:[{dataUrl:'data:image/png;base64,AAAA-photo'}]});
    wftReports.persist=persist;
    const fallback=pendingPortfolioSyncPersistence;
    let refused=false;
    try { await PortfolioConversion.backup(); } catch {refused=true}
    return fallback==='photos-in-tab' && refused && await commitPendingPortfolioSync(item) &&
        (await wftReports.history('Writer 4')).sessions.some(x=>x.images[0]?.dataUrl?.includes('AAAA-photo'));
 }));
 check('reassessment cannot overwrite changed source',await p.evaluate(async()=>{
    const student=await wftReports.history('Writer 5');
    const item=hold({...paper(4,0),originalText:'revised'});
    item.replaceSource={sourceStudentName:'Writer 5',sourceSessionId:item.sessionData.id,
        sourceVersion:stableStringify(student.sessions[0])};
    persistPendingPortfolioSync();await wftReports.flush();
    student.sessions[0].originalText='competing version';
    await wftReports.commit({students:{'Writer 5':student}},wftReports.revision);
    try{await commitPendingPortfolioSync(item)}catch(e){
        if(!e.message.includes('edited'))throw e;
        clearPendingPortfolioSync();await wftReports.flush();
        return (await wftReports.history('Writer 5')).sessions[0].originalText==='competing version';
    }
    return false;
 }));
 const rename=await p.evaluate(async()=>{
    const id=wftStudentId('Writer 3');
    renderStudentList();
    wftTextInput=async()=>'River';
    const warnings=[];window.alert=msg=>warnings.push(msg);
    await renameStudent('Writer 3');
    await wftReports.flush();
    return {ok:(await wftReports.history('River'))?.studentId===id && !(await wftReports.history('Writer 3')),warnings};
 });
 if(!rename.ok)console.log(rename);
 check('rename keeps owner',rename.ok);
 await p.reload();
 check('reopen renamed class and reuse the old name safely',await p.evaluate(async()=>{
    if(!await wftOpening)return false;
    const prior=wftStudentId('River');
    addStudent('Writer 3');
    await wftReports.flush();
    const now=wftStudentId('Writer 3');
    return !!now && now!==prior && (await wftReports.history('River')).sessions.length===2 &&
        !(await wftReports.history('Writer 3'))?.sessions.length;
 }));
 check('after reload the older-dated 51st report and the original 50 are exportable',await p.evaluate(async()=>{
    const record=await wftReports.history('Writer 1');
    const ids=new Set(record.sessions.map(s=>s.id));
    const exported=new Set(buildStudentSessionsCsv('Writer 1',record).split('\r\n').slice(1).map(line=>line.split(',').at(-1)));
    return record.sessions.length===51 && Array.from({length:51},(_,i)=>'record-0-'+i)
        .every(id=>ids.has(id) && exported.has(id));
 }));
 check('verified revision allows synthetic archive reset',await p.evaluate(async()=>{
    await wftReports.flush();
    const ok=clearCurrentClassAfterSuccessfulArchive(captureWftArchiveClassState());
    const snapshot=await wftReports.snapshot();
    return ok!==false && !Object.keys(snapshot.portfolio).length && !JSON.parse(snapshot.values.wft_students||'[]').length;
 }));
 check('sign-out during transaction blocks commit',await p.evaluate(async()=>{
    const s=wftReports,v=await s.flush();
    try{await s.commit({values:{wft_selectedStudent:'wrong'}},v,()=>{
        localStorage.setItem(wftSignOutKey(wftWorkspaceId),'ended');s.guard();
    })}catch{return (await s.db.read()).revision===v}
    return false;
 }));
 }finally{await b.close();finish(cases)}
})().catch(e=>{console.error(e);process.exitCode=1});
