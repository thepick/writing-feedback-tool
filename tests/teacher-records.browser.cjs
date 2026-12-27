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
    await context.route('**/*', route => localApp(route,root));
    context.on('page', page => page.on('pageerror', e => errors.push(e.message)));
    let p;
    const ready = () => p.waitForFunction(() => window.wftWritingDraft);
    async function fresh() {
        if (p) {
            await p.goto('about:blank');
            await p.close();
        }
        p = await context.newPage();
        p.setDefaultTimeout(18000);
        p.on('dialog', d => d.dismiss());
        await p.goto(url);
        await ready();
        await p.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
        await reload();
    }
    async function reload() { await p.reload(); await ready(); }
    const el = id => p.locator('#'+id), click = id => el(id).click(), key = k => p.keyboard.press(k);
    const write = s => el('studentWriting').fill(s), settings = () => p.locator('.settings-gear-btn').click();
    const ok = () => p.locator('.wft-confirm-ok').click();
    async function admin() {
        await click('adminTabBtn');
        if (!await el('studentNameInput').isVisible()) await click('toggleRosterBtn');
    }
    async function add(name) {
        await el('studentNameInput').fill(name);
        await key('Enter');
        await p.waitForFunction(n => students.includes(n), name);
    }
    async function rename(from, to) {
        await p.getByRole('button',{name:'Manage Student'}).click();
        await el('wftManageStudentSelect').selectOption(from);
        await ok();
        await p.locator('.wft-modal-input').fill(to);
        await ok();
        await ok();
    }
    async function analyze() {
        await click('analyzeBtn');
        await p.waitForFunction(() => !isAnalyzing && latestAnalysisData);
    }
    async function signIn() {
        await p.evaluate(() => {
            stopWftSyncPolling();
            stopDriveAutoSync();
            scheduleWftCloudSync = () => {};
            window.flushes = 0;
            driveAccessToken = 'simulated-no-network';
            flushWftCloudSyncNow = async () => { flushes++; return false; };
        });
    }
    async function save() {
        await signIn();
        await click('syncPortfolioBtnBottom');
        await p.waitForFunction(() => !manualSyncInProgress);
        assert.equal(await p.evaluate(() => getPendingPortfolioSync()), null);
    }
    const shot = (page, name) => process.env.WFT_AUDIT_IMAGES
        ? page.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES, name+'.png')}) : null;
    async function preview(button, count, name) {
        const opened = p.waitForEvent('popup');
        await button.click();
        const q = await opened;
        await q.waitForLoadState();
        try {
            for (const w of [320,390]) {
                await q.setViewportSize({width:w,height:844});
                await q.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
                const boxes = await q.locator('.page').evaluateAll(pages => pages.map(e => {
                    const box = e.getBoundingClientRect();
                    return [box.left,box.right,e.scrollWidth-e.clientWidth];
                }));
                assert.equal(boxes.length,count);
                for (const [left,right,overflow] of boxes)
                    assert.ok(left >= 4 && right <= w-4 && overflow <= 1, JSON.stringify(boxes));
            }
            await shot(q, name);
            await q.locator('#notebookZoom').click();
            await q.waitForFunction(() => document.documentElement.scrollWidth > 780);
            await q.locator('#notebookZoom').click();
            await q.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
            await q.emulateMedia({media:'print'});
            const body = await q.locator('body').innerText();
            assert.ok(await q.locator('.page').first().evaluate(e => Math.abs(e.getBoundingClientRect().width - 210*96/25.4)<1));
            const pdf = await q.pdf({preferCSSPageSize:true});
            if (process.env.WFT_AUDIT_IMAGES) fs.writeFileSync(path.join(process.env.WFT_AUDIT_IMAGES,name+'.pdf'),pdf);
            assert.equal(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length,count);
            return body;
        } finally { await q.close(); }
    }
    try {
        const boat = 'The blue boat crossed the river.', kitten = 'My kitten sat in the sun.', name = 'Reed Lane';
        for (const action of ['delete','clear']) {
            await fresh();
            await click('setupStudentAction');
            await add(name);
            await click('toolTabBtn');
            await settings();
            await el('gradeLevelSelect').selectOption('8');
            await key('Escape');
            await p.evaluate(n => {
                savePortfolioData({[n]:{sessions:[{id:'previous',originalText:'Our old garden.',createdAt:'2024-01-01T00:00:00.000Z'}]}},true);
            }, name);
            await write(boat);
            await analyze();
            await p.evaluate(() => { requestDriveAccess = callback => { window.finishSignIn = callback; }; });
            await click('syncPortfolioBtnBottom');
            await p.waitForFunction(() => typeof window.finishSignIn === 'function');
            await admin();
            await p.locator(action==='delete' ? '.student-item .btn-delete' : 'button[onclick="clearAllStudents()"]').first().click();
            await ok();
            await p.waitForFunction(() => !students.length);
            await click('toolTabBtn');
            assert.equal(await el('restorePreviousReport').isVisible(),false);
            assert.equal(await el('discardPreviousReport').isVisible(),true);
            await click('setupStudentAction');
            await add(name);
            await click('toolTabBtn');
            await write(kitten);
            await signIn();
            await p.evaluate(() => window.finishSignIn());
            assert.equal(await p.evaluate(() => flushes),0);
            assert.equal(await p.evaluate(n => getPortfolioData()[n]?.sessions?.length || 0,name),0);
            await reload();
            await signIn();
            assert.equal(await el('studentWriting').inputValue(),kitten);
            assert.equal(await el('syncPortfolioBtnBottom').isEnabled(),false);
            assert.equal(await p.evaluate(() => commitPendingPortfolioSync()),false);
            assert.equal(await p.evaluate(() => flushes),0);
            assert.equal(await p.evaluate(n => getPortfolioData()[n]?.sessions?.length || 0,name),0);
            const cloudAfterMerge = await p.evaluate(n => {
                const stale = {[n]:{sessions:[{id:'previous',originalText:'Our old garden.',createdAt:'2024-01-01T00:00:00.000Z'}]}};
                const markers = getDeletionsData();
                const merged = mergeWftPortfolios(getPortfolioData(),applyDeletionsToPortfolio(stale,markers));
                return applyDeletionsToPortfolio(merged,markers)[n]?.sessions?.length || 0;
            },name);
            assert.equal(cloudAfterMerge,0,'Deleted sessions returned from a stale Drive copy');
            await click('analyzeBtn');
            assert.equal(await p.evaluate(() => getPendingPortfolioSync().sessionData.originalText),boat);
            await shot(p, action);
            if (action==='delete') {
                await click('discardPreviousReport');
                await ok();
                await reload();
                assert.equal(await p.evaluate(() => getPendingPortfolioSync()),null);
                assert.equal(await el('studentWriting').inputValue(),kitten);
                await analyze();
                await save();
                assert.equal(await p.evaluate(n => getPortfolioData()[n].sessions[0].originalText,name),kitten);
            } else {
                await click('restorePreviousReport');
                await ok();
                await reload();
                await save();
                assert.equal(await el('studentWriting').inputValue(),kitten);
                assert.equal(await p.evaluate(n => getPortfolioData()[n].sessions[0].originalText,name),boat);
            }
            pass(action+' and name reuse require an explicit choice across reload and sign-in');
        }

        await fresh();
        const sample = 'I foun a red rok.';
        await write(sample);
        await analyze();
        const review = await el('reportContent').innerText();
        assert.match(review,/Original writing/);
        assert.doesNotMatch(review,/Corrected|Missing/i);
        assert.equal(await el('practiceOriginal').innerText(),sample);
        await el('practiceWriting').scrollIntoViewIfNeeded();
        await shot(p,'practice');
        const practice = await preview(el('printNotebookBtnBottom'),1,'practice-preview');
        assert.ok(practice.includes(sample));
        for (const text of [review,practice]) assert.doesNotMatch(text,/You put your idea|My strength|Grow Goal|What detail would help|\?/i);
        await click('revisePractice');
        assert.equal(await p.evaluate(() => document.activeElement.id),'studentWriting');
        await write('A different story.');
        assert.equal(await el('practiceOriginal').textContent(),'');
        pass('Practice keeps the original writing without invented feedback on screen and on one A4 page');

        await fresh();
        await click('setupStudentAction');
        await add('Ari Hill');
        await click('toolTabBtn');
        const story = 'Last week we visited the old forest. I saw three owls and a little mouse. Each owl had brown feathers and bright yellow eyes. We sat under a tree and drew them in our books. '.repeat(5);
        await write(story);
        await p.evaluate(() => {
            let calls = 0;
            callOpenRouter = async () => {
                if (++calls===1) return '# Corrected Story\n'+studentWriting.value;
                if (calls===2) return '**Quick Rubric:**\n'+CATEGORY_KEYS.map(k=>'- '+k+': 8/10 - Add one detail.').join('\n');
                return ['Clear Ideas & Details','Grammar','Word Choice','Organization','Flow','Spelling & Punctuation']
                    .map((k,i)=>'**'+(i+1)+'. '+k+':** 8/10\n- Teacher Comment: A forest adventure.\n- Growth Tip: Add a detail.').join('\n')
                    + '\n## Grow Goal Selection\n**Your Writing Strength:** Grammar - Your sentences use the past tense consistently.\n**Your Grow Goal:** Connect related ideas.\n**Try This Next Time:** Add a time word.\n**Keep Writing!** Your forest details help me picture the owls.\n**Writing Title:** Owls in the Forest';
            };
        });
        await analyze();
        assert.equal(await el('scoredDetails').isVisible(),true);
        assert.equal(await el('reportSettingsNotice').isVisible(),false);
        const score = await el('overallScore').innerText();
        await settings();
        await el('targetWordCount').fill('700');
        await key('Tab');
        await key('Escape');
        for (const id of ['reportWriter','resultAssessmentContext']) assert.match(await el(id).innerText(),/200-word target/);
        assert.match(await el('reportSettingsNotice').innerText(),/word target/);
        assert.equal(await el('reportSettingsNotice').isVisible(),true);
        assert.equal(await el('overallScore').innerText(),score);
        assert.equal(await p.evaluate(() => getPendingPortfolioSync().sessionData.targetWords),200);
        await el('reportTools').evaluate(e=>e.scrollIntoView({block:'start'}));
        await shot(p,'target');
        await el('writingGenreSelect').selectOption({index:1});
        assert.match(await el('reportSettingsNotice').innerText(),/genre/);
        await settings();
        await el('gradeLevelSelect').selectOption('8');
        await key('Escape');
        assert.match(await el('reportSettingsNotice').innerText(),/grade/);
        assert.match(await el('reportWriter').innerText(),/Grade 5/);
        await settings();
        await el('gradeLevelSelect').selectOption('5');
        await key('Escape');
        await el('writingGenreSelect').selectOption({index:0});
        pass('Changed target, grade and genre keep the original assessment policy and flag the unchanged score');

        const link = p.locator('#reportTools a');
        await link.focus();
        await key('Enter');
        await p.waitForFunction(()=>document.activeElement === resultActions);
        await p.goBack();
        await p.waitForFunction(()=>document.activeElement === document.querySelector('#reportTools a'));
        await p.goForward();
        await p.waitForFunction(()=>document.activeElement === resultActions);
        await key('Tab');
        assert.equal(await p.evaluate(()=>document.activeElement.id),'printNotebookBtnBottom');
        await p.evaluate(()=>{location.hash = 'studentWriting';});
        await p.waitForFunction(()=>document.activeElement === studentWriting);
        pass('Back, Forward, Tab and an unrelated fragment keep keyboard focus on the expected control');

        const body = await preview(el('printNotebookBtnBottom'),2,'scored-preview');
        assert.match(body,/Your sentences use the past tense consistently/);
        pass('A prefixed strength with no separate evidence survives on a two-page scored notebook');
        await admin();
        await el('importFile').setInputFiles({name:'roster.txt',mimeType:'text/plain',buffer:Buffer.from('Ari Hill\nMia Reed')});
        await p.waitForFunction(()=>students.includes('Mia Reed'));
        await reload();
        assert.equal(await p.evaluate(()=>pendingNeedsRecovery(getPendingPortfolioSync())),false);
        pass('Reimporting an active name keeps ownership');

        await admin();
        await p.evaluate(()=>{
            const original = Storage.prototype.setItem;
            Storage.prototype.setItem = function(k,v) {
                if (k===PENDING_PORTFOLIO_SYNC_KEY) {
                    Storage.prototype.setItem = original;
                    window.failedWrite = true;
                    throw new DOMException('Full','QuotaExceededError');
                }
                return original.call(this,k,v);
            };
        });
        await rename('Ari Hill','Ari Hall');
        await p.waitForFunction(()=>window.failedWrite);
        await reload();
        assert.equal(await p.evaluate(()=>getPendingPortfolioSync().studentName),'Ari Hill');
        assert.equal(await p.evaluate(()=>students.includes('Ari Hall')),false);
        await admin();
        await rename('Ari Hill','Ari Hall');
        await p.waitForFunction(()=>students.includes('Ari Hall'));
        await click('toolTabBtn');
        await reload();
        assert.equal(await p.evaluate(()=>getPendingPortfolioSync().studentName),'Ari Hall');
        assert.equal((await el('studentWriting').inputValue()).trim(),story.trim());
        await save();
        assert.equal(await p.evaluate(()=>getPortfolioData()['Ari Hall'].sessions.length),1);
        pass('A failed rename rolls back and a retry moves the pending report and draft through reload and save');

        await admin();
        await rename('Ari Hall','Ari Lake');
        await p.waitForFunction(()=>students.includes('Ari Lake'));
        await reload();
        await click('portfolioTabBtn');
        await el('portfolioStudentSelect').selectOption('Ari Lake');
        const saved = await preview(p.getByRole('button',{name:/Re-print Notebook Summary/i}).first(),2,'renamed');
        assert.match(saved,/Ari Lake/);
        assert.doesNotMatch(saved,/Ari Hill|Ari Hall/);
        assert.equal(saved.replace('Ari Lake','Ari Hill'),body);
        pass('Saved reprint changes only the name across both pages after a second correction');

        // A reassessment must still replace the original after a name correction.
        await p.locator('.btn-reassess').first().click();
        await ok();
        await p.waitForFunction(()=>activePortfolioReassessmentSource && !isPreparingImages);
        await write('We saw a tiny owl.');
        await click('analyzeBtn');
        await p.locator('.wft-confirm-ok').filter({hasText:'Reassess Writing'}).click();
        await p.getByText('Compare grades',{exact:true}).waitFor();
        assert.match(await p.locator('.wft-confirm-body').textContent(),/Overall\s+\d+% → Ungraded/);
        await p.getByRole('button',{name:'Use new assessment',exact:true}).click();
        await p.waitForFunction(() => !isAnalyzing && latestAnalysisData && getPendingPortfolioSync());
        const source = await p.evaluate(()=>getPendingPortfolioSync().replaceSource);
        assert.equal(source.sourceStudentName,'Ari Lake');
        await admin();
        await rename('Ari Lake','Ari Lee');
        await p.waitForFunction(()=>students.includes('Ari Lee'));
        await click('toolTabBtn');
        await reload();
        assert.deepEqual(await p.evaluate(()=>getPendingPortfolioSync().replaceSource),{...source,sourceStudentName:'Ari Lee'});
        await save();
        assert.deepEqual(await p.evaluate(()=>getPortfolioData()['Ari Lee'].sessions.map(s=>s.originalText)),['We saw a tiny owl.']);
        pass('A pending reassessment still replaces the correct entry after a rename');
    } finally {
        if (process.env.WFT_TEST_REPORT) fs.writeFileSync(process.env.WFT_TEST_REPORT,JSON.stringify({cases}));
        await browser.close();
    }
})().catch(e=>{console.error(e);process.exitCode=1;});
