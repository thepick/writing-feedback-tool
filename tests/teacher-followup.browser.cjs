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
const story = 'Last week we visited the old forest. I saw three owls and a little mouse. Each owl had brown feathers and bright yellow eyes. We sat under a tree and drew them in our books. '.repeat(5);
(async () => {
    const browser = await chromium.launch({ channel:'msedge', headless:true });
    const context = await browser.newContext({viewport:{width:390,height:844}, reducedMotion:'reduce'});
    await context.route('**/*', route => localApp(route,root));
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(20000);
    const el = id => page.locator('#'+id), click = id => el(id).click(), key = k => page.keyboard.press(k);
    const settings = () => page.locator('.settings-gear-btn').click();
    const select = n => el('studentSelect').selectOption(n);
    const write = s => el('studentWriting').fill(s);
    const done = () => page.waitForFunction(()=> !isAnalyzing && latestAnalysisData && !reportContent.hidden);
    const pending = () => page.evaluate(()=>localStorage.getItem(PENDING_PORTFOLIO_SYNC_KEY));
    const fresh = async () => {
        await page.evaluate(()=>{localStorage.clear();sessionStorage.clear();});
        await page.reload();
        await page.waitForFunction(()=>window.wftWritingDraft);
    };
    const snap = async name => {
        if (process.env.WFT_AUDIT_IMAGES) await page.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES,name+'.png')});
    };
    try {
        await page.goto(url);
        await click('setupStudentAction');
        for (const n of ['Ada Reed','Bo White']) {
            await el('studentNameInput').fill(n);
            await key('Enter');
        }
        await click('toolTabBtn');
        await select('Ada Reed');
        await settings();
        await el('gradeLevelSelect').selectOption('12');
        await el('targetWordCount').fill('1200');
        await key('Tab');
        await key('Escape');
        assert.match(await el('assessmentContext').innerText(),/1200 words/);
        await select('Bo White');
        await write(story);
        await el('targetWarning').waitFor();
        await page.reload();
        await el('targetWarning').waitFor();
        assert.match(await el('targetProblem').innerText(),/1200.*Grade 5.*50.*800/);
        await page.evaluate(()=>{
            window.calls = 0;
            callOpenRouter = async () => {
                if (++window.calls===1) return '# Corrected Story\n'+studentWriting.value;
                if (window.calls===2) return '**Quick Rubric:**\n'+CATEGORY_KEYS.map(k=>'- '+k+': 8/10 - Add one detail.').join('\n');
                return ['Clear Ideas & Details','Grammar','Word Choice','Organization','Flow','Spelling & Punctuation'].map((k,i)=>
                    '**'+(i+1)+'. '+k+':** 8/10\n- Teacher Comment: A forest adventure.\n- Growth Tip: Add a detail.').join('\n');
            };
        });
        assert.equal(await el('statusBarStatus').innerText(),'Check target');
        await el('studentWriting').focus();
        await key('Control+Enter');
        assert.equal(await page.evaluate(()=>document.activeElement.id),'editTarget');
        await snap('target');
        await click('editTarget');
        assert.equal(await page.evaluate(()=>document.activeElement.id),'targetWordCount');
        for (const value of ['','49','65.5','801','50','800','375','1200']) {
            await el('targetWordCount').fill(value);
            const valid = ['50','800','375'].includes(value);
            assert.equal(await page.evaluate(()=>getEffectiveTargetWordCount()),valid ? Number(value) : null);
            if (!valid) await page.evaluate(()=>analyzeWriting());
        }
        await el('useWordCountTarget').uncheck();
        assert.equal(await page.evaluate(()=>getEffectiveTargetWordCount()),0);
        await el('useWordCountTarget').check();
        await key('Escape');
        await click('analyzeBtn');
        assert.equal(await page.evaluate(()=>window.calls),0);
        assert.equal(await pending(),null);
        await click('useGradeTarget');
        await click('analyzeBtn');
        await done();
        const scored = JSON.parse(await pending()).sessionData;
        assert.deepEqual(await page.evaluate(()=>[calls,latestAnalysisData.actualWords,latestAnalysisData.targetWords,latestAnalysisData.overall]),[3,175,200,79]);
        assert.deepEqual([scored.gradeLevel,scored.overall,scored.categoryScores['Ideas & Details']],[5,79,7]);
        pass('Block invalid targets before requests. Restore Grade 5 default and verify the 175-word score and pending report.');

        async function checkReflow(label) {
            await page.setViewportSize({width:320,height:720});
            for (const scale of [1,1.5,2]) {
                const metrics = await page.evaluate(scale=>{
                    teacherReviewDetails.open = true;
                    if (!window.sizes) window.sizes = [...document.querySelectorAll('body,body *')].map(e=>
                        [e,e.style.fontSize,parseFloat(getComputedStyle(e).fontSize)]);
                    for (const [e,,size] of sizes) e.style.setProperty('font-size',size*scale+'px','important');
                    const bad = [...document.querySelectorAll('.app-header h1, #reportContent, #reportContent *, #teacherPanel .teacher-box, #teacherPanel table')]
                        .filter(e=>e.getClientRects().length && e.getBoundingClientRect().right>321)
                        .map(e=>e.id||e.className||e.tagName);
                    const width = document.documentElement.scrollWidth;
                    teacherReviewDetails.open = false;
                    overallScore.scrollIntoView({block:'center'});
                    return [Math.max(width,document.documentElement.scrollWidth),bad.slice(0,8)];
                },scale);
                if (scale===2) await snap(label+'-large');
                assert.deepEqual(metrics,[320,[]],label+' at '+scale+'x '+JSON.stringify(metrics));
            }
            await page.evaluate(()=>{ for (const [e,original] of sizes) e.style.fontSize=original; delete window.sizes; });
            await page.setViewportSize({width:390,height:844});
            pass(label+' report fits at 320px and 100%, 150%, 200% text');
        }
        await checkReflow('scored');
        await fresh();
        const egg = 'I found a small blue egg.';
        await write(egg);
        await click('assignWriting');
        await page.locator('.wft-modal-input').fill('June Lake');
        await key('Escape');
        assert.equal(await page.evaluate(()=>students.length),0);
        await click('analyzeBtn');
        await done();
        await key('Tab');
        assert.equal(await page.evaluate(()=>document.activeElement===reportJumpLink),true);
        const originalScroll = await page.evaluate(()=>scrollY);
        await key('Enter');
        await page.waitForFunction(()=>document.activeElement===resultActions);
        await page.goBack();
        await page.waitForFunction(()=>document.activeElement===reportJumpLink);
        assert.ok(await page.evaluate(y=>{
            const r=document.activeElement.getBoundingClientRect();
            return r.top>=0 && r.bottom<=innerHeight && Math.abs(scrollY-y)<2;
        },originalScroll));
        await key('Tab');
        assert.ok(await page.evaluate(()=>reportContent.contains(document.activeElement)));
        pass('Keyboard Back restores the jump link, scroll and next Tab order');
        await checkReflow('practice');
        await click('assignWriting');
        assert.match(await page.locator('.wft-confirm-body').innerText(),/Analyze again/);
        await key('Escape');
        assert.equal(await el('reportContent').isVisible(),true);
        await click('assignWriting');
        await page.locator('.wft-modal-input').fill('June Lake');
        await page.locator('.wft-confirm-ok').click();
        await page.waitForFunction(()=>selectedStudent==='June Lake');
        assert.equal(await el('reportContent').isVisible(),false);
        assert.equal(await pending(),null);
        await page.reload();
        assert.equal(await el('studentWriting').inputValue(),egg);
        await select('');
        assert.equal(await el('studentWriting').inputValue(),egg);
        await select('June Lake');
        pass('First student copy keeps two drafts after reload and transfers no report');
        async function preview(action,expected,label) {
            const opened=page.waitForEvent('popup');
            await action();
            const q=await opened;
            await q.waitForLoadState();
            await q.setViewportSize({width:1050,height:950});
            const body=await q.locator('body').innerText();
            assert.equal(await q.locator('.page').count(),1);
            assert.match(body,/A4 \(1 page\)/);
            assert.doesNotMatch(body,/You put your idea into words|My strength|Grow Goal|What detail would help|\?/i);
            assert.deepEqual(await q.locator('.practice-page p').allTextContents(), [expected]);
            assert.equal(await q.locator('.practice-page .writing-line').count(),10);
            assert.doesNotMatch(body,/Missing|examples|page 2/i);
            if (process.env.WFT_AUDIT_IMAGES) await q.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES,label+'.png')});
            assert.equal(await q.evaluate(()=> {
                const sheet = document.querySelector('.practice-page');
                return sheet.classList.contains('fit-warning') || sheet.lastElementChild.getBoundingClientRect().bottom - sheet.getBoundingClientRect().top > 1123;
            }),false);
            const pdf = await q.pdf({preferCSSPageSize:true});
            assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length,1);
            await q.close();
        }
        await click('analyzeBtn');
        await done();
        await page.reload();
        await preview(()=>page.getByRole('button',{name:'Review pending report'}).click(),egg,'pending');
        await fresh();
        for (const [label,sample,expected] of [
            ['egg',egg],
            ['fragment','Under the big oak'],
            ['poem',Array(45).fill('cloud').join('\n'),'cloud\ncloud\ncloud\ncloud…'],
            ['yesterday','I found an egg yesterday.'],
            ['moon','The moon is bright. It shines on our garden. I can see the path.']
        ]) {
            await write(sample);
            await click('analyzeBtn');
            await done();
            assert.equal(await el('practiceOriginal').textContent(),sample);
            await preview(()=>click('printNotebookBtnBottom'),expected ?? sample,label);
        }
        pass('Practice notebook preview and printed page for fragment, egg, moon and reloaded pending report');
        await click('setupStudentAction');
        await el('studentNameInput').fill('Ada Reed');
        await key('Enter');
        await click('toolTabBtn');
        assert.equal(await el('studentSelect').inputValue(),'');
        assert.equal(await el('reportContent').isVisible(),true);
        assert.match(await el('studentWriting').inputValue(),/moon/);
        pass('Adding a first student through the roster keeps the unassigned report open');

        await page.evaluate(()=>{window.removal=removeStudent('Ada Reed');});
        await page.locator('.wft-confirm-ok').click();
        await page.evaluate(()=>window.removal);
        assert.match(await el('assignWriting').innerText(),/Add student and copy/);
        await page.reload();
        assert.equal(await page.evaluate(()=>students.length),0);
        assert.match(await el('studentWriting').inputValue(),/moon/);
        await click('assignWriting');
        await page.locator('.wft-modal-input').fill('Ada Reed');
        await page.locator('.wft-confirm-ok').click();
        await page.waitForFunction(()=>selectedStudent==='Ada Reed');
        assert.match(await el('studentWriting').inputValue(),/moon/);
        pass('Deleting the only student preserves unassigned writing, including after reload and name reuse');
        await click('adminTabBtn');
        if (!await el('studentNameInput').isVisible()) await click('toggleRosterBtn');
        await el('studentNameInput').fill('Bo White');
        await key('Enter');
        await click('toolTabBtn');
        await select('Ada Reed');
        await settings();
        await el('gradeLevelSelect').selectOption('12');
        await el('targetWordCount').fill('1200');
        await key('Tab');
        await key('Escape');
        await write('In the garden');
        await click('analyzeBtn');
        await done();
        const historic = JSON.parse(await pending()).sessionData;
        assert.deepEqual([historic.gradeLevel,historic.assessmentPolicy.targetWords],[12,1200]);
        await page.evaluate(()=>{
            stopWftSyncPolling();stopDriveAutoSync();scheduleWftCloudSync=()=>{};
            if(!commitPendingPortfolioSync()) throw Error('Local portfolio commit failed');
            wftSyncState.pendingPortfolioPush=false;
            updateSyncPortfolioButtonState();
        });
        await click('nextStudentBtn');
        await el('targetWarning').waitFor();
        assert.equal(await el('studentSelect').inputValue(),'Bo White');
        await settings();
        await el('targetWordCount').fill('100');
        await key('Tab');
        await key('Escape');
        assert.match(await el('assessmentContext').innerText(),/Grade 5.*100 words/);
        await click('portfolioTabBtn');
        await el('portfolioStudentSelect').selectOption('Ada Reed');
        await page.locator('.btn-reassess').first().click();
        await page.locator('.wft-confirm-ok').click();
        await page.waitForFunction(()=>studentWriting.value==='In the garden');
        await el('targetWarning').waitFor();
        assert.match(await el('targetProblem').innerText(),/100.*Grade 12.*150.*2500/);
        await click('analyzeBtn');
        assert.equal(await pending(),null);
        assert.equal(await page.evaluate(id=>findPortfolioSession('Ada Reed',id).assessmentPolicy.targetWords,historic.id),1200);
        pass('Next student and reassessment block invalid targets without rewriting the historical target');
        await fresh();
        await write(story);
        await click('analyzeBtn');
        await el('analysisError').waitFor();
        await click('analysisSettings');
        await el('apiKeyInput').fill('synthetic-only');
        await key('Tab');
        await key('Escape');
        assert.equal(await el('analysisIssue').isVisible(),false);
        for (const [mode,expected,action,attempts] of [
            [401,/rejected/,true,1],['payload401',/rejected/,true,1],
            [402,/credits? balance/,false,1],[429,/busy/,false,2],
            ['network',/connection/,false,1],[503,/connection/,false,1],
            ['cancel',/stopped/,false,1]
        ]) {
            await page.evaluate(mode=>{
                window.seen=0;
                sleepMs=async()=>{};
                window.fetch=async (u,o)=>{
                    window.seen++;
                    if(mode==='network') throw new TypeError('Failed to fetch');
                    if(mode==='cancel') return new Promise((_,reject)=>o.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError'))));
                    return new Response(JSON.stringify({error:{code:mode==='payload401'?401:mode,message:'PRIVATE_BODY network failure'}}),
                        {status:mode==='payload401'?200:mode});
                };
            },mode);
            await click('analyzeBtn');
            await page.waitForFunction(()=>window.seen>0);
            if (mode==='cancel') await click('stopAnalysisBtn');
            await page.waitForFunction(()=>!isAnalyzing && !analysisIssue.hidden);
            assert.match(await el('analysisError').innerText(),expected);
            assert.equal(await el('analysisSettings').isVisible(),action);
            assert.equal(await page.evaluate(()=>seen),attempts);
            if (mode === 'network' || mode === 503) {
                assert.match(await el('analysisError').innerText(), /may have processed this request/);
                assert.equal(await el('analysisRetry').isVisible(), true);
            }
            assert.equal((await el('studentWriting').inputValue()).trim(),story.trim());
            assert.doesNotMatch(await page.locator('body').textContent(),/PRIVATE_BODY/);
        }
        await write('A cloud.');
        assert.equal(await el('analysisIssue').isVisible(),false);
        await click('analyzeBtn');
        await done();
        assert.equal(await page.evaluate(()=>seen),1);
        const notice = await page.evaluate(()=>{reportAnalysisIssue(PENDING_CHANGED_NOTICE);return PENDING_CHANGED_NOTICE;});
        await write('A small cloud.');
        assert.equal(await el('analysisError').innerText(),notice);
        pass('Key changes, HTTP and payload errors, network, Stop, practice and independent pending notices');
    } finally {
        if(process.env.WFT_TEST_REPORT) fs.writeFileSync(process.env.WFT_TEST_REPORT, JSON.stringify({cases}));
        await browser.close();
    }
})().catch(e=>{console.error(e);process.exitCode=1;});
