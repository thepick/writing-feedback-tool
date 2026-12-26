const {chromium,open,finish,assert,origin}=require('./support/portfolio-fixture');
(async()=>{
 const b=await chromium.launch({channel:'msedge'}),cases=[];
 function check(name,value){cases.push({name,passed:!!value});assert(value,name)}
 async function example(p,n=1){
    return p.evaluate(async n=>{
        addStudent('Pip');
        const studentId=wftStudentId('Pip');
        const sessions=Array.from({length:n},(_,i)=>({id:'id-'+i,studentId,createdAt:'2024-05-01T09:00:00Z',
            originalText:i?'The yellow kite.':'A very long story. '.repeat(3000),
            notebookPrintHtml:'<p>Paper '+i+'</p>',images:[{dataUrl:'data:image/jpeg;base64,AAAA'}, {driveFileId:'file-2'}]}));
        wftLocal.setItem('wft_portfolio',JSON.stringify({Pip:{studentId,sessions}}));
        return PortfolioConversion.backup();
    },n);
 }
 async function reload(p){
    await p.reload();
    return p.evaluate(async()=>await wftOpening ? (await wftReports.snapshot()).portfolio.Pip.sessions.length :
        wftOpening===null ? 'legacy' : 'blocked');
 }
 try{
 for(const step of ['inspect','copy','verify','receipt','activate','complete']){
    for(let trial=1;trial<=2;trial++){
        const p=await open(b);
        const file=await example(p,51);
        const hit=await p.evaluate(async({file,step})=>{
            try{await PortfolioConversion.convert(file,{closed:true,checkpoint:s=>{if(s===step)throw Error('stop')}})}
            catch(e){return e.message}
        },{file,step});
        assert.equal(hit,'stop');
        let result=await reload(p);
        if(['inspect','copy','verify'].includes(step)){
            assert.equal(result,'legacy');
            assert.equal(await p.evaluate(()=>JSON.parse(wftLocal.getItem('wft_portfolio')).Pip.sessions.length),51);
            await p.evaluate(async()=>PortfolioConversion.convert(await PortfolioConversion.backup(),{closed:true}));
            result=await reload(p);
        }
        check(step+' interruption '+trial,result===51 && await p.evaluate(async file=>{
            const old=JSON.parse(file).content;
            return stableStringify((await wftReports.snapshot()).portfolio)===stableStringify(old.data.portfolio) &&
                localStorage.getItem('wft_portfolio')===old.raw.wft_portfolio;
        },file));
        await p.context().close();
    }
 }
 const p=await open(b);
 const file=await example(p);
 const guards=await p.evaluate(async file=>{
    async function error(fn){try{await fn();return ''}catch(e){return e.name+' '+e.message}}
    const result=[];
    result.push(await error(()=>PortfolioConversion.convert(file)));
    result.push(await error(()=>PortfolioConversion.convert(file.replace('yellow','green').replace('very','really'),{closed:true})));
    const bytes=localStorage.getItem('wft_portfolio');
    result.push(await error(()=>PortfolioConversion.convert(file,{closed:true,checkpoint:s=>{
        if(s==='copy')localStorage.setItem('wft_portfolio','{}');
    }})));
    localStorage.setItem('wft_portfolio',bytes);
    let filler='';
    try{for(let i=0;i<180;i++){filler+='x'.repeat(32768);localStorage.setItem('filler',filler)}}catch{}
    result.push(await error(()=>PortfolioConversion.convert(file,{closed:true})));
    localStorage.removeItem('filler');
    return result;
 },file);
 ['old editors','damaged file','stale writer during copy','near quota'].forEach((n,i)=>check(n,[/editors/,/damaged/,/changed/,/Quota/][i].test(guards[i])));
 await p.evaluate(file=>PortfolioConversion.convert(file,{closed:true}),file);
 check('switched',await reload(p)===1);
 const other=await p.context().newPage();
 await other.goto(origin);
 check('other tab cannot become writer',await other.evaluate(async()=>!(await wftOpening)&&document.querySelector('#portfolioStorageStatus').textContent.includes('Another tab')));
 await other.close();
 await p.evaluate(async()=>{
    await wftReports.flush();
    const op={operation:'intent-demo',revision:wftReports.revision,generation:wftReports.generation,values:{wft_selectedStudent:'Pip',wft_students:JSON.stringify(['Pip','Robin','May'])}};
    wftReports.persist([op]);
    wftReports.failure=Error('simulated stop');
 });
 // Navigate away from the editor to simulate a process exit with a durable journal.
 await p.goto('about:blank');await p.goto(origin);
 check('unfinished journal replayed',await p.evaluate(async()=>await wftOpening && await wftReports.flush()>=1 && !localStorage.getItem(portfolioKey('intent')) && wftLocal.getItem('wft_selectedStudent')==='Pip' && JSON.parse(wftLocal.getItem('wft_students')).join()==='Pip,Robin,May'));
 await p.evaluate(async()=>{
    await wftReports.flush();
    localStorage.setItem('wft_portfolio','{}');
    try{await wftReports.recheck()}catch(e){wftReports.block(e)}
 });
 check('stale legacy writer blocks both save and restart',await p.evaluate(()=>!!wftReports.failure) && await reload(p)==='blocked');
 await p.context().close();
 const z=await open(b);
 await example(z);
 await z.evaluate(async()=>PortfolioConversion.convert(await PortfolioConversion.backup(),{closed:true}));
 await z.evaluate(()=>new Promise((res,rej)=>{const r=indexedDB.deleteDatabase('wft-reports-v1:');r.onsuccess=()=>res(true);r.onerror=()=>rej(r.error)}));
 check('missing database stays closed',await reload(z)==='blocked');
 check('missing database cannot certify frozen source',await z.evaluate(async()=>{
    try{await PortfolioConversion.backup();return false}catch{return true}
 }));
 await z.context().close();
 }finally{await b.close();finish(cases)}
})().catch(e=>{console.error(e);process.exitCode=1});
