const {chromium}=require('playwright');
const {open,seed,setup,finish,fs,assert}=require('./support/portfolio-fixture');
(async()=>{
 const b=await chromium.launch({channel:'msedge'}),cases=[],info={browser:b.version()};
 function check(name,value){cases.push({name,passed:!!value});assert(value,name)}
 try{
 const p=await open(b);
 await p.waitForFunction(()=>window.wftWritingDraft && window.wftReports);
 const generated=await seed(p);
 const fixture=process.env.WFT_CAPACITY_FIXTURE?JSON.parse(fs.readFileSync(process.env.WFT_CAPACITY_FIXTURE)):generated;
 info.words=fixture.actualWords;
 await setup(p,fixture);
 await p.evaluate(async()=>{
    clearPendingPortfolioSync();
    await wftReports.flush();
 });
 await p.reload();
 check('default database active without conversion',await p.evaluate(async()=>await wftOpening && !!wftReports));
 await setup(p,fixture);
 info.bulk=await p.evaluate(async()=>{
    const sizes=[];
    for(const n of [5,10,0]){
        const rev=await wftReports.flush();
        await wftReports.commit({students:wftReports.delta(n?bulk(n):{})},rev);
        sizes.push(Object.values((await wftReports.snapshot()).portfolio).reduce((sum,s)=>sum+s.sessions.length,0));
    }
    return sizes;
 });
 check('bulk 125, 250, reset',info.bulk.join()==='125,250,0');
 info.timings={};
 const reads=await p.evaluate(()=>wftReports.fullReads);
 for(let base=0;base<500;base+=25){
    const sample=await p.evaluate(async base=>{
        const times=[],commits=[];
        for(let i=0;i<25;i++){
            const name=names[i],row=paper(i,base/25);
            const t=performance.now();
            pendingPortfolioSync={studentName:name,ownerConfirmedAt:new Date().toISOString(),ownerGeneration:writingOwnerGeneration(name),studentId:row.studentId,signature:row.id,sessionData:row};
            persistPendingPortfolioSync();
            await wftReports.flush();
            const start=performance.now();
            if(!await commitPendingPortfolioSync(pendingPortfolioSync))throw Error('Report could not be saved '+row.id+pendingRecoveryReason(pendingPortfolioSync));
            commits.push(performance.now()-start);
            times.push(performance.now()-t);
        }
        return {times,commits,fullReads:wftReports.fullReads};
    },base);
    info.timings[base]=sample;
    check('no class serialization through '+(base+25),sample.fullReads===reads);
 }
 info.stalls=await p.evaluate(()=>stalls);
 const cold=performance.now();
 await p.reload();
 check('cold open',await p.evaluate(()=>wftOpening));
 info.coldMs=performance.now()-cold;
 await setup(p,fixture);
 info.full=await p.evaluate(async()=>{
    const t=performance.now(),early=await wftReports.history(names[0]),late=await wftReports.history(names[24]);
    const historyMs=performance.now()-t;
    const start=performance.now(),snapshot=await wftReports.snapshot(),snapshotMs=performance.now()-start;
    const exportStart=performance.now(),csv=buildClassSummaryCsv(snapshot.portfolio,'2026'),exportMs=performance.now()-exportStart;
    const rows=Object.values(snapshot.portfolio).flatMap(s=>s.sessions);
    const complete=names.every((n,i)=>snapshot.portfolio[n].sessions.length===20 &&
        snapshot.portfolio[n].sessions.every(s=>stableStringify(s)===stableStringify(paper(i,Number(s.id.split('-').at(-1))))));
    return {historyMs,snapshotMs,exportMs,rows:rows.length,ids:new Set(rows.map(s=>s.id)).size,complete,
        first:early.sessions.some(x=>x.id==='record-0-0'),last:late.sessions.some(x=>x.id==='record-24-19'),
        exported:names.every(n=>csv.includes(n)),pending:!!getPendingPortfolioSync()};
 });
 const f=info.full;
 check('all 500 reports, early and late, exact contents and export',f.rows===500&&f.ids===500&&f.first&&f.last&&f.exported&&!f.pending&&f.complete);
 if(process.env.WFT_CAPACITY_OUTPUT){
    fs.writeFileSync(process.env.WFT_CAPACITY_OUTPUT,await p.evaluate(()=>PortfolioConversion.backup()));
 }
 const changed=await p.evaluate(async()=>{
    const name=names[0], source=paper(0,0),replacement={...source,originalText:'Revised text.'};
    pendingPortfolioSync={studentName:name,ownerConfirmedAt:new Date().toISOString(),ownerGeneration:writingOwnerGeneration(name),studentId:source.studentId,sessionData:replacement,signature:'changed',replaceSource:{sourceStudentName:name,sourceSessionId:source.id,sourceStudentId:source.studentId}};
    persistPendingPortfolioSync();
    if(!await commitPendingPortfolioSync(pendingPortfolioSync)) return false;
    const next=await wftReports.history(name);
    if(next.sessions.find(s=>s.id===source.id)?.originalText!=='Revised text.')return false;
    const old=next.sessions.pop(),history=getDeletionsData();
    recordSessionDeletion(name,old.id,history,old);
    await wftReports.commit({students:{[name]:next},values:{wft_deletions:JSON.stringify(history)}},wftReports.revision);
    return count()===499 && !!getDeletionsData().deletedSessions[getDeletedSessionKey(name,old.id)];
 });
 check('reassessment replaces in place, remove with deletion history',changed);
 }finally{await b.close();finish(cases,info)}
})().catch(e=>{console.error(e);process.exitCode=1});
