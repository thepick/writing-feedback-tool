const { chromium } = require('./support/previous-workspace');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const localApp = require('./support/local-app-route');
const root = path.resolve(__dirname, '..');
const url = 'http://127.0.0.1:8765/';
const cases = [], errors = [];
function pass(name) {
    assert.deepEqual(errors, []);
    cases.push({name, passed:true});
    console.log('PASS', name);
}
(async () => {
    const browser = await chromium.launch({ channel:'msedge', headless:true });
    const context = await browser.newContext({viewport:{width:390,height:844}, reducedMotion:'reduce'});
    let charts = false;
    await context.route('**/*', route => {
        if (charts && route.request().url().includes('chart.js@')) return route.fulfill({contentType:'application/javascript',
            body:'window.Chart=function(){ this.update=this.destroy=this.setDatasetVisibility=function(){}; };'});
        return localApp(route,root);
    });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(20000);
    const el = id => page.locator('#'+id);
    const key = k => page.keyboard.press(k);
    const text = 'The moon is bright. It shines on our garden. I can see the path.';
    const story = 'Last week we visited the old forest. I saw three owls and a little mouse. Each owl had brown feathers and bright yellow eyes. We sat under a tree and drew them in our books. '.repeat(5);
    const snap = async name => {
        if (process.env.WFT_AUDIT_IMAGES) await page.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES,name+'.png')});
    };
    const pending = () => page.evaluate(() => localStorage.getItem(PENDING_PORTFOLIO_SYNC_KEY));
    const analyze = async () => { await el('analyzeBtn').click(); await page.waitForFunction(()=> !reportContent.hidden && !isAnalyzing); };
    try {
        await page.goto(url);
        await snap('welcome');
        await el('setupStudentAction').click();
        for (const name of ['Kai Rivers','Lina Silver']) {
            await el('studentNameInput').fill(name);
            await key('Enter');
        }
        await el('toolTabBtn').click();
        await page.getByRole('button',{name:'Open settings'}).click();
        await el('gradeLevelSelect').selectOption('4');
        await key('Escape');
        await el('studentWriting').fill(text);
        await analyze();
        const before = await pending(), session = JSON.parse(before).sessionData;
        assert.equal(session.gradeLevel,4);
        assert.equal(session.sampleStatus.status,'limited');
        assert.equal(session.overall,null);
        assert.ok(Object.keys(session.categoryScores).length>=6 && Object.values(session.categoryScores).every(v=>v===null));
        assert.equal(await page.evaluate(s=>getCategoryAverageMap([s,{categoryScores:{Grammar:8}}]).Grammar,session),8);
        assert.doesNotMatch(await el('growGoalBox').innerText(),/bright\.\.|second sentence|full sentence/i);
        assert.match(await el('gradeLevelResultNote').innerText(),/practice/);
        assert.equal(await page.evaluate(()=>document.activeElement.id),'reviewHeading');
        await snap('coaching');
        await page.locator('#reportTools a').click();
        assert.equal(await page.evaluate(()=>document.activeElement.id),'resultActions');
        await page.goBack();
        pass('4, 6, 9 · coaching, category average and keyboard path');
        await el('studentSelect').selectOption({label:'Kai Rivers'});
        assert.equal(await el('gradeLevelSelect').inputValue(),'5');
        assert.equal(await pending(),before);
        await el('studentWriting').fill('I found a small blue egg.');
        await page.reload();
        assert.equal(await el('gradeLevelSelect').inputValue(),'5');
        assert.equal(await el('studentWriting').inputValue(),'I found a small blue egg.');
        assert.equal(await pending(),before);
        assert.match(await el('pendingOwner').innerText(),/Lina Silver/);
        await snap('pending');
        const popup = page.waitForEvent('popup');
        await page.getByRole('button',{name:'Review pending report'}).click();
        const pp=await popup;
        assert.match(await pp.locator('body').innerText(),/Pending report.*Lina Silver.*Grade 4/);
        await pp.close();
        pass('2 · override resets and historical grade survives preview');
        await el('analyzeBtn').click();
        await page.locator('.wft-confirm-cancel').click();
        assert.equal(await pending(),before);
        await page.evaluate(()=>{requestDriveAccess=callback=>{window.lateAuth=callback;};});
        await el('analyzeBtn').click();
        await page.locator('.wft-confirm-alternative').click();
        assert.equal(await pending(),before);
        await page.evaluate(()=>{
            window.realSetItem=Storage.prototype.setItem;
            Storage.prototype.setItem=function(k,v){
                if(k===PENDING_PORTFOLIO_SYNC_KEY) throw new DOMException('Full','QuotaExceededError');
                return realSetItem.call(this,k,v);
            };
        });
        await el('analyzeBtn').click();
        await page.locator('.wft-confirm-ok').click();
        await el('analysisError').waitFor();
        assert.match(await el('analysisError').innerText(),/Print it/);
        assert.equal(await pending(),before);
        assert.equal(await page.evaluate(()=>{
            Storage.prototype.setItem=realSetItem;
            const p=getPendingPortfolioSync(); assertPendingOwner(p); return p.studentName;
        }),'Lina Silver');
        pass('1 · failed replacement keeps the first report available');
        await el('analyzeBtn').click();
        await page.locator('.wft-confirm-ok').click();
        await page.waitForFunction(()=>!isAnalyzing && getPendingPortfolioSync().studentName==='Kai Rivers');
        assert.equal(JSON.parse(await pending()).studentName,'Kai Rivers');
        assert.doesNotMatch(await el('growGoalBox').innerText(),/full sentence|about I found/);
        assert.equal(await page.evaluate(()=>{
            const save=manualSaveToDrive; let calls=0;
            try {manualSaveToDrive=()=>{calls++;}; window.lateAuth();} finally {manualSaveToDrive=save;}
            return calls;
        }),0);
        const notebook=page.waitForEvent('popup');
        await el('printNotebookBtnBottom').click();
        const egg=await notebook;
        assert.doesNotMatch(await egg.locator('body').innerText(),/turn it into one full sentence/i);
        await egg.close();
        pass('1 · cancel, interrupted Drive connection, explicit replacement');
        const other=await context.newPage(); await other.goto(url);
        await other.evaluate(()=>new Promise(resolve=>{
            navigator.locks.request('wft-report-analysis',()=>new Promise(release=>{window.releaseLock=release; resolve();}));
        }));
        await el('studentWriting').focus();
        await key('Control+Enter');
        await el('analysisError').waitFor();
        assert.match(await el('analysisError').innerText(),/in progress/);
        await other.evaluate(()=>window.releaseLock());
        await el('studentWriting').fill(story);
        await el('analyzeBtn').click();
        await page.locator('.wft-confirm-ok').click();
        await el('analysisError').waitFor();
        assert.match(await el('analysisError').innerText(),/key/i);
        assert.equal(await el('studentWriting').inputValue(),story);
        await snap('error');
        await el('analysisSettings').click();
        await el('apiKeyInput').fill('synthetic-credential');
        await key('Tab'); await key('Escape');
        await page.evaluate(()=> {
            let step=0;
            callOpenRouter=async()=> {
                if (++step===1) return '# Corrected Story\n'+studentWriting.value;
                if (step===2) return '**Quick Rubric:**\n'+CATEGORY_KEYS.map(k=>'- '+k+': 8/10 - Add one detail.').join('\n');
                return ['Clear Ideas & Details','Grammar','Word Choice','Organization','Flow','Spelling & Punctuation'].map((k,i)=>'**'+(i+1)+'. '+k+':** 8/10\n- Teacher Comment: A forest adventure.\n- Growth Tip: Add a detail.').join('\n');
            };
        });
        await el('analyzeBtn').click();
        await page.locator('.wft-confirm-ok').click();
        await page.waitForFunction(()=>!reportContent.hidden);
        await snap('result');
        for (const width of [320,640,1280,390]) {
            await page.setViewportSize({width,height:844});
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
            if(width===1280) { await page.evaluate(()=>window.scrollTo(0,0)); await snap('desktop'); }
        }
        assert.match(await el('grammarCalc').textContent(),/Weighted score.*÷ 100/);
        assert.match(await el('debugRaw').textContent(),/sum of included weights/);
        assert.equal(await page.evaluate(()=>computeOverallScore({'Ideas & Details':9,Grammar:10,'Word Choice':7,Organization:8,Flow:6,'Spelling & Punctuation':4})),74);
        const partial=await page.evaluate(()=>{
            const assess=shouldAssessNeatness, terms=[];
            try {
                shouldAssessNeatness=()=>true;
                const score=computeOverallScore({Grammar:8,Flow:null,Neatness:10},{weights:{Grammar:0.2,Flow:0.8},neatnessWeight:0.1},terms);
                return {terms:[...terms],total:terms.total,score};
            } finally {shouldAssessNeatness=assess;}
        });
        assert.deepEqual(partial,{terms:['Grammar 80 × 18','Neatness 100 × 10'],total:28,score:Math.round((80*18+100*10)/28)});
        pass('7 · scored report and weighted calculation');
        const next = await pending();
        await other.locator('#studentWriting').fill('A rabbit sat in the grass.');
        await other.locator('#analyzeBtn').click();
        await other.locator('#analysisError').waitFor();
        assert.equal(await pending(),next);
        await other.close();
        pass('1 · stale tab cannot replace newer report');
        await el('studentSelect').selectOption({label:'Lina Silver'});
        await el('studentWriting').fill(story.replaceAll('forest','school'));
        await page.evaluate(()=>{callOpenRouter=async()=>{throw Error('OpenRouter error 401: rejected');};});
        await el('analyzeBtn').click(); await page.locator('.wft-confirm-ok').click();
        await el('analysisError').waitFor();
        assert.match(await el('analysisError').innerText(),/rejected/);
        assert.equal(await page.evaluate(()=>teacherReviewDetails.open),false);
        assert.doesNotMatch(await el('teacherReviewDetails').textContent(),/forest/);
        assert.equal(await pending(),next);
        for(const [failure,expected] of [['OpenRouter error 402',/credit balance/],['OpenRouter request timed out',/connection/]]) {
            await page.evaluate(message=>{callOpenRouter=async()=>{throw Error(message);};}, failure);
            await el('analyzeBtn').click(); await page.locator('.wft-confirm-ok').click();
            await page.waitForFunction(()=>!isAnalyzing && !analysisIssue.hidden);
            assert.match(await el('analysisError').innerText(),expected);
            assert.equal(await el('analysisSettings').isVisible(),false);
            assert.equal(await pending(),next);
        }
        pass('3, 8 · missing key and 401 preserve report without stale diagnostics');
        await el('studentSelect').selectOption('');
        await el('studentWriting').fill('An unassigned sample.');
        await el('assignWriting').click();
        await page.locator('.wft-confirm-cancel').click();
        assert.equal(await el('studentWriting').inputValue(),'An unassigned sample.');
        assert.equal(await el('studentSelect').inputValue(),'');
        await el('assignWriting').click();
        await el('wftManageStudentSelect').selectOption({label:'Kai Rivers'});
        await page.locator('.wft-confirm-ok').click();
        assert.equal(await el('studentWriting').inputValue(),'An unassigned sample.');
        assert.match(await el('analysisError').innerText(),/already has a draft/);
        await el('adminTabBtn').click();
        if(!await el('studentNameInput').isVisible()) await el('toggleRosterBtn').click();
        await el('studentNameInput').fill('Nora Hill'); await key('Enter');
        await el('toolTabBtn').click(); await el('studentSelect').selectOption('');
        await el('assignWriting').click();
        await el('wftManageStudentSelect').selectOption({label:'Nora Hill'});
        await page.locator('.wft-confirm-ok').click();
        assert.equal(await el('studentSelect').inputValue(),'Nora Hill');
        assert.equal(await el('studentWriting').inputValue(),'An unassigned sample.');
        await page.reload();
        assert.equal(await el('studentWriting').inputValue(),'An unassigned sample.');
        pass('5 · copy to empty draft and refuse overwrite');
        const counts = await page.evaluate(()=>{
            const calls={};
            for(const k of ['detectWritingGenreInfo','countWords','updateAnalyzeBtnState']) {
                const fn=window[k]; window[k]=function(...a){calls[k]=(calls[k]||0)+1;return fn(...a);};
            }
            const save=Storage.prototype.setItem;
            Storage.prototype.setItem=function(k,v){if(k==='wft_selectedStudent') calls.writes=true;return save.call(this,k,v);};
            try { studentWriting.value+='a'; studentWriting.dispatchEvent(new Event('input',{bubbles:true})); }
            finally {Storage.prototype.setItem=save;}
            return calls;
        });
        assert.deepEqual(counts,{detectWritingGenreInfo:1,countWords:1,updateAnalyzeBtnState:1});
        pass('11 · one count, genre detection and button update per edit');
        // A practice-only portfolio omits charts. Exercise chart fallback on mixed work.
        await page.evaluate(s=>localStorage.setItem('wft_portfolio', JSON.stringify({'Lina Silver':{sessions:[
            s,{id:'scored',title:'Lina’s letter',createdAt:'2026-01-03T12:00:00Z',overall:85,categoryScores:{Grammar:8}}
        ]}})),session);
        await el('portfolioTabBtn').click(); await el('portfolioStudentSelect').selectOption({label:'Lina Silver'});
        await page.locator('.chart-fallback').waitFor();
        assert.equal(await page.locator('.portfolio-chart-legend').count(),0);
        await page.locator('.chart-fallback a').click();
        assert.equal(await page.evaluate(()=>document.activeElement.id),'portfolioHistory');
        charts=true;
        await page.locator('.chart-fallback button').click();
        await page.waitForFunction(()=>document.querySelector('.portfolio-chart-legend input:enabled'));
        pass('10 · unavailable charts collapse to table link, retry restores controls');
        await el('toolTabBtn').click();
        await el('analyzeBtn').click();
        await page.locator('.wft-confirm-ok').click();
        await page.waitForFunction(()=>!isAnalyzing && getPendingPortfolioSync().studentName==='Nora Hill');
        const originalGrade=JSON.parse(await pending()).sessionData.gradeLevel;
        await page.getByRole('button',{name:'Open settings'}).click();
        await el('gradeLevelSelect').selectOption(originalGrade===4?'5':'4');
        await key('Escape');
        await page.evaluate(()=>{
            window.realSetItem=Storage.prototype.setItem;
            Storage.prototype.setItem=function(k,v) {
                if(k===PENDING_PORTFOLIO_SYNC_KEY) throw Error('Storage full');
                return realSetItem.call(this,k,v);
            };
        });
        await el('analyzeBtn').click();
        await page.locator('.wft-confirm-ok').click();
        await el('analysisError').waitFor();
        assert.equal(await el('pendingReview').isVisible(),true);
        assert.equal(JSON.parse(await pending()).sessionData.gradeLevel,originalGrade);
        assert.equal(await page.evaluate(()=>{
            Storage.prototype.setItem=realSetItem;
            return commitPendingPortfolioSync() && lastSyncedPortfolioSessionSignature!==getCurrentPortfolioSessionSignature()
                && prepareCurrentAnalysisForPortfolioSync();
        }),true);
        assert.notEqual(JSON.parse(await pending()).sessionData.gradeLevel,originalGrade);
        pass('1, 2 · same student and text, different grade, failed replacement and retry');
    } finally {
        if(process.env.WFT_TEST_REPORT) fs.writeFileSync(process.env.WFT_TEST_REPORT, JSON.stringify({cases}));
        await browser.close();
    }
})().catch(e=>{console.error(e);process.exitCode=1;});
