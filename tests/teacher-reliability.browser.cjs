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
    // These cases exercise an authorized teacher after reload or in a second
    // tab. Restore that identity before installing each case's mock Drive.
    await context.addInitScript(()=>{
        if (location.origin !== 'http://127.0.0.1:8765') return;
        const owner = localStorage.getItem('wft:primary-owner') || JSON.parse(localStorage.getItem('wft_portfolio_upload') || '{}').account;
        if (owner !== 'test-user') return;
        if (!localStorage.getItem('wft:signout:')) localStorage.setItem('wft:signout:', 'fixture');
        sessionStorage.setItem('wft_drive_token_session_gmail_v1', JSON.stringify({
            generation:localStorage.getItem('wft:signout:'),
            accessToken:'simulated-no-network', tokenExpiresAt:Date.now()+600000
        }));
        document.addEventListener('DOMContentLoaded',()=>{
            const original = fetch, sync = syncWftNow;
            fetch = (url,opts)=>String(url).includes('/userinfo') ? Promise.resolve(Response.json({id:'test-user',name:'Test Teacher'})) : original(url,opts);
            syncWftNow = (reason,opts)=>reason==='sign-in' ? Promise.resolve(true) : sync(reason,opts);
            startWftSyncPolling = scheduleWftCloudSync = ()=>{};
        });
    });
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
    async function reload() {
        await p.reload(); await ready();
        await p.waitForFunction(()=>!wftWorkspaceLocked);
    }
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
            googleUser = {name:'Test Teacher', id:'test-user'};
            driveAccessToken = 'simulated-no-network';
            flushWftCloudSyncNow = async () => { flushes++; return false; };
        });
    }
    async function save() {
        await signIn();
        await click('syncPortfolioBtnBottom');
        if (await p.getByText('Check the student and account',{exact:true}).isVisible()) await ok();
        await p.waitForFunction(() => !manualSyncInProgress);
        assert.equal(await p.evaluate(() => getPendingPortfolioSync()), null);
    }
    const shot = (page, name) => process.env.WFT_AUDIT_IMAGES
        ? page.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES, name+'.png')}) : null;
    const name = 'Nora Moss', corrected = 'Nora Moon';
    const select = n => el('studentSelect').selectOption(n);
    async function start() {
        await fresh();
        await click('setupStudentAction');
        await add(name);
        await click('toolTabBtn');
    }
    async function portfolio(n = name) {
        await click('portfolioTabBtn');
        await el('portfolioStudentSelect').selectOption(n);
    }

    const drive = (files = {}) => p.evaluate(initial => {
        stopWftSyncPolling();
        stopDriveAutoSync();
        scheduleWftCloudSync = checkDuplicateSyncFilesStatus = () => {};
        driveAccessToken = wftSyncState.accessToken = 'simulated-no-network';
        wftSyncState.signedIn = true;
        driveFolderId = wftSyncState.folderId = 'mockFolder';
        ensureDriveFolderPromise = async () => 'mockFolder';
        wftSyncState.tokenExpiresAt = Date.now() + 3600000;
        googleUser = {name:'Test Teacher', id:'test-user'};
        showSignedInState(googleUser);
        window.cloud = initial;
        findWftFilesByNamePromise = async n => cloud[n] ? [{id:n,name:n,modifiedTime:'2026-12-20T00:00:00Z'}] : [];
        downloadWftJsonFilePromise = async n => structuredClone(cloud[n]);
        uploadWftJsonFilePromise = async (n,v) => {
            cloud[n] = structuredClone(v);
            return n;
        };
    },files);
    const sync = () => p.evaluate(() => syncWftNow('manual',{immediate:true}));
    const stored = () => p.evaluate(n => getPortfolioData()[n]?.sessions.map(s=>s.originalText) || [], name);
    const receipt = () => p.evaluate(() => localStorage.getItem('wft_portfolio_upload'));
    const clickSync = async () => {
        await click('syncPortfolioBtnBottom');
        await p.waitForFunction(()=>!manualSyncInProgress);
    };
    const cards = () => p.locator('.session-card');
    const bird = 'A little owl hooted.', seal = 'A seal clapped twice.';
    async function sample() {
        await start();
        await write(bird);
        await analyze();
        await save();
        await reload();
        await portfolio();
    }
    await context.route('**/jszip@3.10.2/dist/jszip.min.js', r=>r.fulfill({
        path:require.resolve('jszip/dist/jszip.min.js'),contentType:'application/javascript'
    }));
    try {
        await start();
        await drive();
        await write(bird);
        await analyze();
        await p.evaluate(()=>{
            const send = uploadWftJsonFilePromise;
            uploadWftJsonFilePromise = async (n,v) => {
                if (n === WFT_PORTFOLIO_FILENAME) throw Error('Synthetic interruption');
                return send(n,v);
            };
        });
        await clickSync();
        assert.ok(await receipt());
        const partial = await p.evaluate(()=>cloud);
        await p.evaluate(()=>{
            localStorage.setItem(GOOGLE_USER_CACHE_KEY,JSON.stringify(googleUser));
            ensureWftGeneration(wftWorkspaceId);
            saveWftTokenSession('another-tab-session',Date.now()+600000);
            fetch = () => new Promise(resolve=>{ window.failLookup = () => resolve(new Response('{}',{status:503})); });
            restoreGoogleStateFromStorage();
            manualSaveToDrive();
        });
        assert.equal(await sync(),false);
        assert.match(await el('portfolioSaveStatus').innerText(),/account not verified/);
        await p.evaluate(()=>failLookup());
        await p.waitForFunction(()=>portfolioSaveStatus.textContent.includes('Could not verify'));
        assert.equal(await sync(),false);
        assert.deepEqual(await p.evaluate(()=>cloud),partial);
        await p.evaluate(()=>sessionStorage.removeItem(DRIVE_TOKEN_SESSION_KEY));
        pass('A shared profile cannot authorize a restored tab during a delayed or failed identity check');
        await reload();
        await drive(partial);
        await p.evaluate(()=>{
            googleUser.id = 'different-account';
            window.mediaAttempts = 0;
            const saved = getPortfolioData()['Nora Moss'].sessions[0];
            pendingPortfolioSync = {studentName:'Nora Moss', signature:'new-photo',
                sessionData:{...saved, id:'new-photo', images:[{dataUrl:'data:image/png;base64,AA==', name:'page.png'}]}};
            updateSyncPortfolioButtonState();
            syncPendingPortfolioMedia = uploadPendingPortfolioMediaBeforeCommit = () => { mediaAttempts++; };
            syncAllToDrive();
            manualSaveToDrive();
        });
        assert.equal(await sync(),false);
        assert.match(await el('portfolioSaveStatus').innerText(),/original Drive account/);
        assert.ok(await receipt());
        assert.equal(await p.evaluate(()=>mediaAttempts),0);
        assert.equal(await p.evaluate(()=>getPendingPortfolioSync().sessionData.id),'new-photo');
        assert.deepEqual(await p.evaluate(()=>cloud),partial);
        await reload();
        await drive(partial);
        await p.evaluate(()=>{
            const read = downloadWftJsonFilePromise;
            downloadWftJsonFilePromise = async n => n === WFT_PORTFOLIO_FILENAME ? {} : read(n);
        });
        assert.equal(await sync(),false);
        assert.ok(await receipt());
        assert.match(await el('portfolioSaveStatus').innerText(),/did not confirm/);
        await shot(p,'unconfirmed');
        await reload();
        await drive(partial);
        assert.equal(await sync(),true);
        assert.equal(await receipt(),null);
        const good = await p.evaluate(()=>cloud);
        assert.equal(good['wft-portfolio.json'][name].sessions[0].originalText,bird);
        const originalId = good['wft-settings.json'].studentIdMap[name];
        assert.ok(originalId, 'The original teacher roster has an owner ID');
        assert.equal(good['wft-portfolio.json'][name].studentId,originalId);
        assert.equal(good['wft-portfolio.json'][name].sessions[0].studentId,originalId);
        good['wft-portfolio.json'][name].sessions[0].images = [
            {imageId:'photo-1', name:'page.jpg', driveFileId:'cloud-photo', driveName:name+'__page.jpg'}
        ];
        await fresh();
        await drive(good);
        assert.equal(await sync(),true);
        assert.deepEqual(await stored(),[bird]);
        assert.equal(await p.evaluate(n=>wftStudentId(n),name),originalId);
        pass('Failed upload survives reload and failed readback, then restores the full writing on a clean device');

        await admin();
        await rename(name,corrected);
        assert.equal(await p.evaluate(n=>getPortfolioData()[n].sessions[0].originalText,corrected),bird);
        await reload();
        await drive({...good, 'wft-deletions.json':{}});
        assert.equal(await sync(),true);
        const updated = await p.evaluate(()=>cloud);
        assert.ok(updated['wft-settings.json'].students.includes(corrected));
        assert.ok(!updated['wft-settings.json'].students.includes(name));
        assert.equal(updated['wft-settings.json'].studentIdMap[corrected],originalId);
        assert.equal(updated['wft-portfolio.json'][corrected].studentId,originalId);
        assert.equal(updated['wft-portfolio.json'][corrected].sessions[0].studentId,originalId);
        assert.ok(Object.keys(updated['wft-deletions.json'].sessionMoves).length);
        assert.equal(updated['wft-portfolio.json'][corrected].sessions[0].originalText,bird);
        assert.equal(updated['wft-portfolio.json'][corrected].sessions[0].images[0].driveFileId,'cloud-photo');
        pass('A clean restore can immediately rename and an interrupted move syncs its roster and history after reload');

        await sample();
        await p.evaluate(()=>{
            localStorage.removeItem('wft_portfolio_upload');
            googleUser = null;
            driveAccessToken = '';
            markWftPortfolioDirty('offline-change');
        });
        await reload();
        await drive();
        assert.equal(await sync(),false);
        assert.deepEqual(await p.evaluate(()=>cloud),{});
        await clickSync();
        assert.equal(await receipt(),null);
        assert.equal(await p.evaluate(n=>cloud[WFT_PORTFOLIO_FILENAME][n].sessions[0].originalText,name),bird);
        pass('Disconnected changes require explicit approval before sending to a new account');

        await sample();
        await p.evaluate(()=>localStorage.removeItem('wft_portfolio_upload'));
        await reload();
        await drive();
        for (let i=0;i<2;i++) {
            assert.equal(await sync(),false);
            assert.equal(await p.evaluate(()=>!!cloud[WFT_PORTFOLIO_FILENAME]),false);
        }
        await p.evaluate(()=>{
            const files = findWftFilesByNamePromise;
            findWftFilesByNamePromise = async n => n===WFT_PORTFOLIO_FILENAME ? [{id:n},{id:'duplicate'}] : files(n);
            cloud[WFT_PORTFOLIO_FILENAME] = cloud.duplicate = {};
        });
        assert.equal(await sync(),false);
        assert.deepEqual(await p.evaluate(()=>cloud[WFT_PORTFOLIO_FILENAME]),{});
        await drive();
        assert.equal(await p.evaluate(()=>new Promise(done=>syncAllToDrive(done))),false);
        assert.deepEqual(await p.evaluate(()=>cloud),{});
        await clickSync();
        assert.equal(await p.evaluate(n=>cloud[WFT_PORTFOLIO_FILENAME][n].sessions[0].originalText,name),bird);
        pass('Local writing without upload history waits for an explicit save across background retries');

        await sample();
        await admin();
        const editor = await context.newPage();
        await editor.goto(url);
        await editor.waitForFunction(()=>window.wftWritingDraft);
        const append = id => editor.evaluate(({n,id})=>{
            const data = getPortfolioData();
            data[n].sessions.push({...data[n].sessions[0], id, originalText:id});
            savePortfolioData(data,true);
        },{n:name,id});
        await p.locator('.student-item .btn-delete').click();
        await append('During confirmation');
        await ok();
        assert.deepEqual(await stored(),[bird,'During confirmation']);
        await append('Before another click');
        await p.locator('.student-item .btn-delete').click();
        assert.equal(await p.locator('.wft-confirm-ok:visible').count(),0);
        assert.deepEqual(await stored(),[bird,'During confirmation','Before another click']);
        await editor.close();
        pass('Another tab cannot delete newer entries for the same student before or during confirmation');

        await sample();
        const old = p;
        let downloads = 0;
        old.on('download',()=>downloads++);
        p = await context.newPage();
        await p.goto(url);
        await ready();
        await admin();
        await p.locator('.student-item .btn-delete').click();
        await ok();
        await p.waitForFunction(()=>!students.length);
        await add(name);
        await click('toolTabBtn');
        await el('studentSelect').selectOption(name);
        await write(seal);
        await analyze();
        await save();
        await p.close();
        p = old;
        await p.bringToFront();
        await p.waitForFunction(()=>portfolioStudentSelect.value==='' && exportSelectedStudentBtn.disabled);
        assert.equal(await cards().count(),0);
        assert.equal(await el('portfolioStudentSelect').inputValue(),'');
        await admin();
        await p.locator('.student-item .btn-delete').click();
        assert.equal(await p.locator('.wft-confirm-ok:visible').count(),0);
        await p.evaluate(n=>renameStudent(n),name);
        assert.deepEqual(await stored(),[seal]);
        assert.equal(downloads,0);
        pass('An already stale tab cannot export, delete or rename a replacement with the same name');

        await sample();
        const beforeRemoval = await p.evaluate(()=>({[WFT_PORTFOLIO_FILENAME]:getPortfolioData()}));
        await cards().first().locator('.btn-reassess').click();
        await ok();
        await p.waitForFunction(()=>activePortfolioReassessmentSource && !isPreparingImages);
        const revision = 'The owl hooted at midnight.';
        await write(revision);
        await analyze();
        await portfolio();
        await cards().first().locator('summary').click();
        await cards().first().locator('.btn-delete').click();
        await ok();
        await click('toolTabBtn');
        await click('discardPreviousReport');
        await ok();
        assert.equal(await el('studentWriting').inputValue(),revision);
        assert.equal(await p.evaluate(()=>latestAnalysisData),null);
        assert.match(await el('syncPortfolioBtnBottom').innerText(),/Sync saved changes/);
        await drive(beforeRemoval);
        await clickSync();
        assert.equal(await receipt(),null);
        assert.deepEqual(await stored(),[]);
        assert.equal(await p.evaluate(n=>cloud[WFT_PORTFOLIO_FILENAME][n]?.sessions.length || 0,name),0);
        await reload();
        assert.deepEqual(await stored(),[]);
        assert.equal(await el('studentWriting').inputValue(),revision);
        pass('Discard keeps the editable draft and syncs the deletion without re-saving the report');

        await sample();
        const duplicate = await p.evaluate(n=>({[WFT_PORTFOLIO_FILENAME]:{'Nora Moon':getPortfolioData()[n]}}),name);
        await drive(duplicate);
        assert.equal(await sync(),false);
        assert.match(await el('portfolioSaveStatus').innerText(),/Student ID conflict for Nora Moon/);
        assert.deepEqual(await stored(),[bird]);
        // Keep the writing ID but assign a distinct owner to reach the separate
        // duplicate-writing check after the roster identity check.
        const copy = duplicate['wft-portfolio.json'][corrected];
        copy.studentId = 'different-owner';
        for (const entry of copy.sessions) entry.studentId = copy.studentId;
        await drive(duplicate);
        assert.equal(await sync(),false);
        await click('toolTabBtn');
        assert.match(await el('portfolioSaveStatus').innerText(),/same writing appears.*Nora/);
        await click('syncRecoveryAction');
        await p.waitForFunction(()=>document.activeElement.matches('#storageHealthSection button'));
        assert.ok(await el('storageRecoveryReason').isVisible());
        await shot(p,'recovery');
        await key('Escape');
        await p.evaluate(n=>{
            const d = getDeletionsData(), id = getPortfolioData()[n].sessions[0].id;
            d.sessionMoves = {[JSON.stringify([n,id])]:{to:'Nora Moon',movedAt:new Date().toISOString()}};
            saveDeletionsData(d,true);
        },name);
        await drive();
        assert.equal(await sync(),false);
        assert.match(await el('portfolioSaveStatus').innerText(),/corrected portfolio has not arrived.*Nora Moon/);
        pass('Ownership and incomplete rename errors have distinct guidance and recovery focuses backup');

        await sample();
        await click('toolTabBtn');
        await write(seal);
        await analyze();
        await save();
        await reload();
        await p.setViewportSize({width:320,height:840});
        await portfolio();
        await cards().first().scrollIntoViewIfNeeded();
        await shot(p,'twins');
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
        assert.equal(await el('exportSelectedStudentBtn').isEnabled(),true);
        for (const text of [seal,bird]) {
            const card = cards().first();
            const label = await card.locator('.practice-excerpt').innerText();
            assert.ok(label.includes(text) && /\d:\d/.test(label),label);
            await card.locator('summary').click();
            await card.locator('.btn-delete').click();
            assert.ok((await p.locator('.wft-confirm-body').innerText()).includes(label));
            await ok();
            assert.ok((await el('portfolioActionNotice').innerText()).includes(text));
            assert.equal(await p.evaluate(()=>document.activeElement.matches('summary')),text===seal);
        }
        pass('Same-day practice excerpts and times match confirmation, announce removal and move focus');
        assert.equal(await p.evaluate(()=>document.activeElement.id),'portfolioStudentSelect');
        assert.ok(await el('exportSelectedStudentBtn').isDisabled());
        assert.match(await el('portfolioExportHint').innerText(),/Save a piece/);
        await shot(p,'empty');
        pass('Last removal returns focus to the student selector and disables export with a useful hint');

        await start();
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

        await save();
        await reload();
        await p.evaluate(n=>{
            const data = getPortfolioData();
            data[n].sessions[0].images = [{name:'page.jpg',driveName:n+'__page.jpg',driveFileId:'saved-image'}];
            savePortfolioData(data,true);
        },name);
        await reload();
        await admin();
        await rename(name,corrected);
        await reload();
        const result = await p.evaluate(async n=>{
            const zip = await createSchoolYearArchiveZip('2026-2027',{includeImages:false});
            const files = await JSZip.loadAsync(zip.blob);
            const find = re => files.file(re)[0].async('string');
            const saved = getPortfolioData()[n].sessions[0];
            return { csv:await find(/Writing Sessions\.csv$/), summary:await find(/Portfolio Summary\.html$/),
                copy:await find(/All Writing\.json$/), raw:await find(/Private Backup\/Complete Portfolio\.json$/),
                fields:saved.feedbackSummary, legacy:buildStudentSessionsCsv(n,{sessions:[{feedback:{nextTime:'Legacy note'}}]}) };
        },corrected);
        for (const key of ['strength','nextTime','growGoal']) {
            const value = result.fields[key];
            assert.ok(value && result.csv.includes(value) && result.summary.includes(value),value);
        }
        assert.match(result.legacy,/Legacy note/);
        assert.ok(!result.raw.includes(name+'__page.jpg') && !result.copy.includes(name) && result.copy.includes(corrected));
        assert.ok(!result.copy.includes('saved-image') && !result.raw.includes('saved-image'));
        pass('Archive CSV matches the HTML coaching notes, preserves legacy fields and isolates historical names');

        await sample();
        await cards().first().locator('.btn-reassess').click();
        await ok();
        await p.waitForFunction(()=>activePortfolioReassessmentSource && !isPreparingImages);
        await write(revision);
        await analyze();
        const reads = await p.evaluate(()=>{
            const data = getPortfolioData(), sample = Object.values(data)[0].sessions[0];
            for (let i=0;i<480;i++) {
                const studentId = 'synthetic-writer-'+(i%24);
                (data['Writer '+(i%24)]??={studentId,sessions:[]}).sessions.push({...sample,studentId,id:'example-'+i});
            }
            savePortfolioData(data,true);
            updateSyncPortfolioButtonState();
            const read = Storage.prototype.getItem;
            let count = 0;
            Storage.prototype.getItem = function(k) {
                if (k==='wft_portfolio') count++;
                return read.call(this,k);
            };
            try {
                for(let i=0;i<18;i++) {
                    studentWriting.value+='s';
                    studentWriting.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:'s'}));
                }
                return count;
            } finally { Storage.prototype.getItem = read; }
        });
        assert.equal(reads,0);
        const tab = await context.newPage();
        await tab.goto(url);
        await tab.evaluate(()=>localStorage.setItem('wft_portfolio','{}'));
        await el('restorePreviousReport').waitFor({state:'visible'});
        assert.equal(await p.evaluate(()=>commitPendingPortfolioSync(getPendingPortfolioSync())),false);
        await tab.close();
        pass('Typing skips class portfolio reads and a cross-tab source deletion blocks a stale replacement');
    } finally {
        if (process.env.WFT_TEST_REPORT) fs.writeFileSync(process.env.WFT_TEST_REPORT,JSON.stringify({cases}));
        await browser.close();
    }
})().catch(e=>{console.error(e);process.exitCode=1;});
