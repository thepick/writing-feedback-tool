const {chromium,open,assert,finish}=require('./support/portfolio-fixture');
(async()=>{
 const b=await chromium.launch({channel:'msedge'});
 try{
 const page=await open(b);
 const cases=await page.evaluate(async()=>{
    const results=[];
    function check(name,ok){results.push({name,passed:!!ok})}
    async function refused(run){try{await run();return false}catch{return true}}
    const db=await PortfolioStore.open('rehearsal',true);
    const s={id:'r1',studentId:'p1',originalText:'I wrote.',overall:0,images:[{dataUrl:'data:image/jpeg;base64,AA=='}],notebookPrintHtml:'<p>Exact copy</p>'};
    const alice={studentId:'p1',sessions:[s]};
    const id=await db.prepare({Pip:alice},{pending:'draft'},'legacy');
    check('inactive stage cannot be read as current', await refused(()=>db.read()));
    await db.activate(id);
    const a=await db.read();
    check('exact student, attachment and print snapshot',JSON.stringify(a.portfolio.Pip.sessions[0])===JSON.stringify(s));
    const next={...s,id:'r2',originalText:'I wrote more.'};
    const change={students:{Pip:{...alice,sessions:[s,next]}},values:{pending:null}};
    check('abort rolls back pending and writing',await refused(()=>db.write(id,0,change,()=>{throw new DOMException('test','QuotaExceededError')}))&&(await db.read()).values.pending==='draft');
    await db.write(id,0,change);
    check('revision mismatch rejects stale writer',await refused(()=>db.write(id,0,change)));
    check('wrong owner rejected',await refused(()=>db.write(id,1,{students:{Pip:{...alice,sessions:[{...s,studentId:'wrong'}]}}})));
    check('workspace changed during transaction',await refused(()=>db.write(id,1,change,()=>{throw Error('signed out')})));
    db.close();
    const reopened=await PortfolioStore.open('rehearsal');
    const saved=await reopened.read();
    check('reopen yields one commit',saved.revision===1&&!saved.values.pending&&saved.portfolio.Pip.sessions.length===2);
    check('isolated history', (await reopened.history(id,1,'Pip')).sessions.length===2);
    reopened.close();
    const other=await PortfolioStore.open(wftWorkspacePrefix('second-account'),true);
    const otherId=await other.prepare({}, {}, 'second');
    await other.activate(otherId);
    check('second account has separate data and cannot write first generation',
      !Object.keys((await other.read()).portfolio).length && await refused(()=>other.write(id,0,change)));
    other.close();
    check('missing database never initialized by a read',await refused(()=>PortfolioStore.open('missing')));
    return results;
 });
 finish(cases,{});
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
