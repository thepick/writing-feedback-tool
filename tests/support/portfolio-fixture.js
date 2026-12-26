const {chromium}=require('./previous-workspace'), local=require('./local-app-route');
const fs=require('node:fs'),path=require('node:path'), assert=require('node:assert/strict');
const origin='http://127.0.0.1:8765/', app=path.resolve(__dirname,'../..');
async function open(b,root=app){
    const ctx=await b.newContext();
    await ctx.route('**/*',r=>local(r,root));
    ctx.on('page',p=>p.on('dialog',d=>d.dismiss()));
    const p=await ctx.newPage();
    p.on('pageerror',e=>console.error('Page error:',e.message.slice(0,150)));
    await p.goto(origin);
    return p;
}
async function seed(p,body){
    return p.evaluate(async body=>{
        addStudent('Robin');addStudent('Pip');
        const w=document.getElementById('studentWriting');
        w.value=body; w.dispatchEvent(new Event('input',{bubbles:true}));
        document.getElementById('apiKeyInput').value='synthetic-only';
        const report=[body,'**Quick Rubric:**\n'+CATEGORY_KEYS.map(key=>'- '+key+': 8/10 - Add one clear detail.').join('\n'),
            CATEGORY_KEYS.map((label,i)=>'**'+(i+1)+'. '+label+':** 8/10\n- Evidence: You describe the cold water and muddy shoes.\n- Growth Tip: Explain how the mud feels on your feet.').join('\n')];
        const transport=window.fetch;
        window.fetch=async(url,options)=>String(url).includes("googleapis.com") ? transport(url,options) : new Response(JSON.stringify({choices:[{message:{content:report.shift()}}]}));
        await requestWritingAnalysis();
        const sample=getPendingPortfolioSync().sessionData;
        for(let i=1;i<=25;i++)addStudent('Writer '+i);
        return sample;
    },body||Array(5).fill("I don't like cold water in my shoes. My sister likes to walk in the mud. We always wash our feet before we go inside the house and have a snack with Mom after we finish playing outside together.").join(' '));
}
async function setup(p,sample){
    await p.evaluate(sample=>{
        window.fixture=sample;
        window.names=Array.from({length:25},(_,i)=>'Writer '+(i+1));
        window.paper=(i,j)=>({...structuredClone(fixture),studentName:names[i],studentId:wftStudentId(names[i]),id:'record-'+i+'-'+j});
        window.bulk=n=>Object.fromEntries(names.map((name,i)=>[name,{studentId:wftStudentId(name),sessions:Array.from({length:n},(_,j)=>paper(i,j))}]));
        window.count=()=>Object.values(getPortfolioData()).reduce((s,v)=>s+v.sessions.length,0);
        window.stalls=[];
        if(PerformanceObserver.supportedEntryTypes.includes('longtask'))new PerformanceObserver(list=>stalls.push(...list.getEntries().map(e=>e.duration))).observe({type:'longtask'});
    },sample);
}
function finish(cases,info){
    const data={cases,info};
    if(process.env.WFT_TEST_REPORT)fs.writeFileSync(process.env.WFT_TEST_REPORT,JSON.stringify(data,null,2));
    console.log(cases.length+' checks',cases.filter(c=>!c.passed));
    if(cases.some(c=>!c.passed))process.exitCode=1;
}
module.exports={chromium,fs,path,assert,origin,app,open,seed,setup,finish};