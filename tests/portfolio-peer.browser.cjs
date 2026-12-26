const {chromium,open,seed,setup,finish,fs,path,assert}=require('./support/portfolio-fixture');
(async()=>{
 const b=await chromium.launch({channel:'msedge'}),cases=[],info={};
 function check(name,value){cases.push({name,passed:!!value});assert(value,name)}
 try{
 const p=await open(b);
 let file;
 if(process.env.WFT_RESTORE_FIXTURE) file=fs.readFileSync(process.env.WFT_RESTORE_FIXTURE,'utf8');
 else {
    const src=await open(b),sample=await seed(src);
    await setup(src,sample);
    file=await src.evaluate(async()=>{
        wftLocal.setItem('wft_portfolio',JSON.stringify(bulk(2)));
        return PortfolioConversion.backup();
    });
    await src.context().close();
 }
 const original=JSON.parse(file).content;
 info.inventory=original.counts;
 await p.evaluate(file=>PortfolioConversion.convert(file,{restore:true,closed:true}),file);
 await p.reload();
 check('offline profile recovered',await p.evaluate(()=>wftOpening));
 const proof=await p.evaluate(async file=>{
    const {data,tabs}=JSON.parse(file).content;
    const snap=await wftReports.snapshot();
    const diff=Object.keys({...snap.values,...data.values}).filter(k=>snap.values[k]!==data.values[k]);
    return {records:stableStringify(data.portfolio)===stableStringify(snap.portfolio),
        recovery:stableStringify(snap.extras)===stableStringify(data.extras),
        tabs:Object.entries(tabs).every(([k,v])=>wftTab.getItem(k)===v),diff};
 },file);
 info.proof=proof;
 console.log(proof);
 check('snapshot and recovery contents',proof.records&&proof.recovery&&proof.tabs&&proof.diff.length===0);
 await p.evaluate(()=>{
    window.sim={fileName:'wft-portfolio.json',version:1,account:'',copies:1,compatible:true,empty:true,portfolio:{},deletions:getEmptyDeletionsData()};
    window.uploads=0;
    window.peer={inspect:async()=>structuredClone(sim),publish:async(body,v)=>{
        if(sim.version!==v)throw Error('version');
        uploads++;Object.assign(sim,body,{empty:false});sim.version++;return sim.version;
    }};
    window.sync=()=>syncWftPortfolioIfNeeded('test',peer);
    window.refused=async fn=>{try{await fn();return false}catch{return true}};
    window.revise=async text=>{
        const entry=await wftReports.history('Writer 1');
        entry.sessions[0].originalText=text;
        await wftReports.commit({students:{'Writer 1':entry},values:{[WFT_UPLOAD]:JSON.stringify({revision:text})}},wftReports.revision);
    };
 });
 for(const [key,value] of [['copies',2],['account','other'],['compatible',false]]){
    check('reject '+key,await p.evaluate(async({key,value})=>{
        const old=sim[key];sim[key]=value;const rejected=await refused(sync);sim[key]=old;
        return rejected && uploads===0;
    },{key,value}));
 }
 const first=await p.evaluate(async()=>{
    const start=performance.now();
    const ok=await sync();
    return {ok,ms:performance.now()-start,uploads,exact:stableStringify(sim.portfolio)===stableStringify(wftReports.portfolio)};
 });
 info.peer=first;
 check('verified full sync',first.ok&&first.uploads===1&&first.exact);
 if(process.env.WFT_ARCHIVED_ROOT){
    const archived=await open(b,path.resolve(process.env.WFT_ARCHIVED_ROOT));
    info.legacy=await archived.evaluate(portfolio=>{
        const name='Writer 1',entry=portfolio[name],record=entry.sessions[0];
        const edit=text=>({[name]:{...entry,sessions:[{...record,originalText:text}]}});
        const t=performance.now();
        let error='';
        try{savePortfolioLocalOnly(portfolio,'cloud-merge')}catch(e){error=e.name}
        const ms=performance.now()-t;
        const merged=mergeWftPortfolios(edit('local'),edit('remote'));
        const rows=merged[name].sessions;
        const history=getEmptyDeletionsData();
        recordSessionDeletion(name,record.id,history,record);
        const result=applyDeletionsToPortfolio(edit('remote'),history);
        return {ms,error,after:Object.values(getPortfolioData()).reduce((n,x)=>n+x.sessions.length,0),
            tie:rows.map(s=>s.originalText),deleteEdit:result[name]?.sessions.length||0};
    },await p.evaluate(()=>sim.portfolio));
    console.log(info.legacy);
    check('archived client exercised',info.legacy.tie.length>0);
    await archived.context().close();
 }
 const retry=await p.evaluate(async()=>{
    const publish=peer.publish;
    await revise('version 2');
    peer.publish=async(...a)=>{await publish(...a);throw Error('lost reply')};
    const interrupted=await refused(sync) && !!wftLocal.getItem(WFT_UPLOAD);
    peer.publish=publish;
    return interrupted && await sync() && uploads===2 && !wftLocal.getItem(WFT_UPLOAD);
 });
 check('lost reply retries without duplicate',retry);
 check('newer edit survives confirmation',await p.evaluate(async()=>{
    await revise('version 3');
    const publish=peer.publish;
    peer.publish=async(...a)=>{const v=await publish(...a);await revise('version 4');return v};
    const ok=await refused(sync) && JSON.parse(wftLocal.getItem(WFT_UPLOAD)).revision==='version 4';
    peer.publish=publish;return ok;
 }));
 check('competing reassessments retained',await p.evaluate(async()=>{
    const ok=await sync();
    const c=wftReports.extras.conflicts[0];
    return !ok && c.local.originalText==='version 4' && c.remote.originalText==='version 3' && c.base.originalText==='version 2';
 }));
 await p.reload();
 check('conflict survives reboot',await p.evaluate(async()=>await wftOpening && wftReports.extras.conflicts.length===1));
 check('deletion versus edit, missing baseline',await p.evaluate(async()=>{
    const s=wftReports,base=s.extras.base;
    const incoming=structuredClone(base);
    const old=incoming.portfolio['Writer 1'].sessions.shift();
    recordSessionDeletion('Writer 1',old.id,incoming.deletions,old);
    const peer={inspect:async()=>({...incoming,fileName:'wft-portfolio.json',version:4,account:'',copies:1,compatible:true})};
    for(const extras of [{base},{}]){
        await s.commit({extras},await s.flush());
        if(await syncVerifiedPortfolio(s,peer))return false;
        const c=s.extras.conflicts[0];
        if(c.remote || !c.remoteDeletion || !c.local)return false;
    }
    return true;
 }));
 }finally{await b.close();finish(cases,info)}
})().catch(e=>{console.error(e);process.exitCode=1});
