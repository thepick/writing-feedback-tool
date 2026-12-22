const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), JSZip = require('jszip');
const localApp = require('./support/local-app-route');
const root = path.resolve(__dirname, '..');
const url = 'http://127.0.0.1:8765/';
const cases = [], errors = [], dialogs = [], writes = [];
const nora = 'Nora Moss', mia = 'Mia Reed', lena = 'Lena Fern';
const story = (id, originalText) => ({sessions:[{id,originalText,createdAt:'2026-12-18T00:00:00Z',images:[]}]});
const accounts = {
    A: {},
    B: {
        'wft-settings.json': {students:[nora, mia, lena]},
        'wft-portfolio.json': {
            [nora]: {...story('sea','Nora saw the sea.'),studentId:'sea-student'},
            [mia]: story('kite','Mia saw a kite.'),
            [lena]: story('seal','Lena saw a seal.')
        }
    }
};
function pass(name) {
    assert.deepEqual(errors, []);
    cases.push({name, passed:true});
    console.log('PASS', name);
}

(async () => {
    const browser = await chromium.launch({channel:'msedge',headless:true});
    async function newDevice() {
        const context = await browser.newContext({viewport:{width:320,height:840},reducedMotion:'reduce'});
        await context.route('**/*', r => localApp(r,root));
        await context.route('**/jszip@3.10.1/dist/jszip.min.js', r=>r.fulfill({
            path:require.resolve('jszip/dist/jszip.min.js'),contentType:'application/javascript'
        }));
        context.on('page', p=>{
            p.setDefaultTimeout(12000);
            p.on('pageerror', e=>errors.push(e.message));
            p.on('dialog', async d=>{dialogs.push(d.message());await d.dismiss();});
        });
        await context.exposeFunction('readFileForTest',(id,n)=>accounts[id][n] || null);
        await context.exposeFunction('writeFileForTest',(id,n,v)=>{
            writes.push([id,n]);accounts[id][n]=v;return n;
        });
        // Keep the app's actual sign-in completion, reload, merge and save paths.
        await context.addInitScript(()=>document.addEventListener('DOMContentLoaded',()=>{
            if (window !== window.top || location.origin !== 'http://127.0.0.1:8765') return;
            const profile = id=>({id,name:'Teacher '+id,email:id+'@example.test'});
            GoogleDriveMigration.ensure = async (_,id)=>({user:profile(id)});
            fetch = async (url,options)=>String(url).includes('/userinfo')
                ? Response.json(profile(options.headers.Authorization.slice(7))) : Response.json({});
            stopWftSyncPolling();
            scheduleWftCloudSync = startWftSyncPolling = checkDuplicateSyncFilesStatus = ()=>{};
            ensureDriveFolderPromise = async ()=>'mockFolder';
            findWftFilesByNamePromise = async n=>await readFileForTest(driveAccessToken,n)
                ? [{id:n,name:n,modifiedTime:'2026-12-20T00:00:00Z'}] : [];
            downloadWftJsonFilePromise = n=>readFileForTest(driveAccessToken,n);
            uploadWftJsonFilePromise = (n,v)=>writeFileForTest(driveAccessToken,n,v);
        }));
        return context;
    }
    const context = await newDevice();
    let p = await context.newPage();
    const el = id=>p.locator('#'+id), click=id=>el(id).click();
    const ok = ()=>p.locator('.wft-confirm-ok').click();
    const ready = ()=>p.waitForFunction(()=>window.wftWritingDraft);
    const login = id=>p.evaluate(id=>finishWftGoogleSignInWithAccessToken(id,3600,'','test'),id);
    const connected = id=>p.waitForFunction(id=>googleUser?.id===id && wftSyncState.lastPollAt && !wftSyncState.isSyncing,id);
    const logout = async ()=>{
        await p.evaluate(()=>handleGoogleSignOut());
        await p.waitForFunction(()=>!driveAccessToken);
    };
    const switchTo = async id=>{
        await logout();
        await p.reload();
        await ready();
        await login(id);
        await p.getByText('Switch Google accounts?',{exact:true}).waitFor();
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),320);
        if(process.env.WFT_AUDIT_IMAGES) await p.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES,'switch.png')});
        await Promise.all([p.waitForEvent('load'),ok()]);
        await connected(id);
    };
    const admin = async ()=>{
        await click('adminTabBtn');
        if(!await el('studentNameInput').isVisible()) await click('toggleRosterBtn');
    };
    const add = async n=>{
        await el('studentNameInput').fill(n);
        await el('studentNameInput').press('Enter');
        await p.waitForFunction(n=>students.includes(n),n);
    };
    const remove = n=>p.locator('.student-item').filter({hasText:n}).locator('.btn-delete').click();
    const portfolio = async n=>{await click('portfolioTabBtn');await el('portfolioStudentSelect').selectOption(n);};
    const analyze = async (n,text)=>{
        await click('toolTabBtn');
        await el('studentSelect').selectOption(n);
        await el('studentWriting').fill(text);
        await click('analyzeBtn');
        await p.waitForFunction(()=>!isAnalyzing && latestAnalysisData);
    };
    const save = async ()=>{
        await click('syncPortfolioBtnBottom');
        await p.waitForFunction(()=>!manualSyncInProgress);
    };
    const sync = ()=>p.evaluate(()=>syncWftNow('manual',{immediate:true}));
    try {
        await p.goto(url);await ready();
        await admin();await add(nora);await add(mia);
        await login('A');
        await p.getByText('Connect this class to Google Drive?',{exact:true}).waitFor();
        await p.keyboard.press('Escape');
        await p.waitForFunction(()=>driveSyncTextHeader.textContent.includes('Class kept'));
        assert.deepEqual(writes,[]);
        assert.equal(await p.evaluate(()=>localStorage.getItem(WFT_PRIMARY_OWNER)),null);
        // Simulate pre-upgrade data with no active receipt or saved owner.
        assert.ok(await p.evaluate(()=>wftLocal.keys().includes('wft_students')));
        await login('B');
        await p.getByText('Connect this class to Google Drive?',{exact:true}).waitFor();
        assert.match(await p.locator('.wft-confirm-body').innerText(),/Nora Moss/);
        if(process.env.WFT_AUDIT_IMAGES) await p.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES,'link.png')});
        await Promise.all([p.waitForEvent('load'),p.locator('.wft-confirm-alternative').click()]);
        await connected('B');
        assert.equal(await p.evaluate(()=>localStorage.getItem(WFT_PRIMARY_OWNER)),null);
        await logout();
        await Promise.all([p.waitForEvent('load'),click('returnToLocalClass')]);
        await ready();
        assert.deepEqual(await p.evaluate(()=>students.slice().sort()),[mia,nora]);
        pass('An unassigned legacy class can stay local while another account opens separately');
        await login('A');await ok();await connected('A');
        await analyze(nora,'Nora saw a brown owl.');await save();
        await admin();await remove(mia);await ok();
        await p.waitForFunction(n=>!students.includes(n),mia);
        assert.equal(await sync(),true);
        assert.ok(accounts.A['wft-deletions.json'].deletedStudents['student:mia reed']);
        assert.equal(await p.evaluate(()=>wftLocal.getItem('wft_portfolio_upload')),null);
        pass('Existing local class requires explicit confirmation and owner survives a successful upload');

        await switchTo('B');
        assert.ok(await p.evaluate(n=>students.includes(n),mia));
        assert.ok(!accounts.B['wft-deletions.json']?.deletedStudents?.['student:mia reed']);
        assert.ok(!JSON.stringify(accounts.B).includes('brown owl'));
        assert.ok(!await p.evaluate(()=>wftLocal.keys().some(k=>wftLocal.getItem(k).includes('brown owl'))));
        pass('A synced student deletion cannot hide a namesake on the next account');
        await portfolio(nora);
        const [download] = await Promise.all([p.waitForEvent('download'),click('exportSelectedStudentBtn')]);
        const files = await JSZip.loadAsync(fs.readFileSync(await download.path()));
        for (const file of Object.values(files.files)) if(!file.dir) {
            assert.doesNotMatch(await file.async('string'),/brown owl/);
        }
        const html = await files.file(/Portfolio\.html$/)[0].async('string');
        assert.ok(html.includes('Nora saw the sea.') && !html.includes('brown owl'));
        pass('A single-student ZIP includes only the active account’s writing');

        await analyze(lena,'We explored the beach.');await save();
        assert.match(JSON.stringify(accounts.B['wft-portfolio.json']),/explored the beach/);
        assert.doesNotMatch(JSON.stringify(accounts.B),/brown owl|student:mia reed/);
        await p.reload();await connected('B');
        assert.equal(await p.evaluate(()=>wftWorkspaceId),'B');
        assert.equal(await p.evaluate(()=>getPortfolioData()['Lena Fern'].sessions.length),2);
        assert.equal(await p.evaluate(()=>getPortfolioData()['Nora Moss'].studentId),'sea-student');
        assert.equal(accounts.B['wft-portfolio.json'][nora].studentId,'sea-student');
        pass('An ordinary save and verified reload stay inside the new account');

        await switchTo('A');
        assert.deepEqual(await p.evaluate(()=>students),[nora]);
        assert.match(await p.evaluate(()=>JSON.stringify(getPortfolioData())),/brown owl/);
        assert.doesNotMatch(JSON.stringify(accounts.A),/explored the beach|saw the sea/);
        pass('Returning to the first account restores its class and original writing');

        const guards = await p.evaluate(()=>{
            const first = {Nora:{studentId:'one',sessions:[]}}, other = {Nora:{studentId:'two',sessions:[]}};
            const markers=getEmptyDeletionsData();
            recordStudentDeletion('Nora',markers,'one');
            return [()=>mergeWftPortfolios(first,other),()=>applyDeletionsToPortfolio(other,markers)].map(fn=>{
                try {fn();return false;} catch(e){return !!e.ownershipConflict;}
            });
        });
        assert.deepEqual(guards,[true,true]);
        pass('Supplied student IDs survive normalization and conflicting IDs stop merges and deletions');
        await admin();await add(mia);
        const q = await context.newPage();await q.goto(url);
        await q.locator('#toolTabBtn').click();await q.locator('#studentSelect').selectOption(mia);
        await remove(mia);
        await p.locator('.wft-confirm-body').waitFor();
        await q.locator('#studentWriting').fill('I saw a comet.');
        await p.waitForFunction(n=>wftReadDraft(n).record?.current.text==='I saw a comet.',mia);
        await Promise.all([p.waitForEvent('dialog'),ok()]);
        assert.match(dialogs.at(-1),/draft changed/);
        await q.reload();await q.locator('#studentSelect').selectOption(mia);
        assert.equal(await q.locator('#studentWriting').inputValue(),'I saw a comet.');
        await click('toolTabBtn');await el('studentSelect').selectOption(mia);await admin();
        await remove(mia);await p.locator('.wft-confirm-body').waitFor();
        await q.evaluate(n=>new Promise(resolve=>{
            navigator.locks.request(wftStoragePrefix+wftWritingDraftKey(n),()=>new Promise(release=>{
                window.releaseDraft = release; resolve();
            }));
        }),mia);
        await q.locator('#studentWriting').fill('The comet had a tail.');
        await q.waitForFunction(async n=>(await navigator.locks.query()).pending.some(x=>x.name===wftWritingDraftKey(n)),mia);
        await Promise.all([p.waitForEvent('dialog'),ok()]);
        assert.match(dialogs.at(-1),/still saving/);
        await q.evaluate(()=>releaseDraft());
        await q.evaluate(n=>navigator.locks.request(wftStoragePrefix+wftWritingDraftKey(n),()=>{}),mia);
        await p.waitForFunction(n=>wftReadDraft(n).record.current.text==='The comet had a tail.',mia);
        await q.reload();await q.locator('#studentSelect').selectOption(mia);
        assert.equal(await q.locator('#studentWriting').inputValue(),'The comet had a tail.');
        assert.ok(await p.evaluate(n=>students.includes(n),mia));
        await q.close();
        await p.reload();await connected('A');
        pass('Deletion stops for a queued draft write with both tabs on the same student');
        pass('A newer draft blocks a stale student deletion and survives reload');

        await analyze(mia,'I saw a dark green kite.');await save();
        const archive = await p.evaluate(async n=>{
            const zip = await createSchoolYearArchiveZip('2026-2027',{includeImages:false});
            const files = await JSZip.loadAsync(zip.blob);
            const text = re => files.file(re).find(f=>f.name.includes(n)).async('string');
            return {csv:await text(/Writing Sessions\.csv$/),summary:await text(/Portfolio Summary\.html$/)};
        },mia);
        assert.match(archive.csv,/Assessment Status/);
        assert.match(archive.csv,/Practice only/);
        for (const text of Object.values(archive)) assert.match(text,/What detail would help your reader picture this/);
        assert.doesNotMatch(archive.csv,/Add one detail about my idea/);
        pass('Practice status and prompt agree in both school-year archive formats');
        const mixed = await p.evaluate(n=>{
            const record = getPortfolioData()[n], session = record.sessions[0];
            session.overall=84;session.sampleStatus={status:'scored'};
            session.feedbackSummary={strength:'Current strength',growGoal:'Current goal'};
            session.feedback={strength:'Old strength',nextTime:'Older advice',growGoal:'Old goal'};
            return [buildStudentPortfolioHtml(n,record,'2026-2027'),buildStudentSessionsCsv(n,record)];
        },mia);
        for (const text of mixed) {
            assert.doesNotMatch(text,/Old strength|Old goal/);
            assert.ok(['Current strength','Older advice','Current goal'].every(x=>text.includes(x)));
        }
        pass('Current and legacy fields resolve once per coaching item with fallback');

        await portfolio(mia);await p.locator('.session-card summary').first().click();
        await p.locator('.session-card .btn-delete').first().click();await ok();
        await click('toolTabBtn');
        assert.match(await el('reportWriter').innerText(),/Removed from portfolio/);
        await save();
        assert.match(await el('reportWriter').innerText(),/Removed from portfolio/);
        assert.doesNotMatch(await el('syncPortfolioBtnBottom').innerText(),/Synced/);
        assert.equal(accounts.A['wft-portfolio.json'][mia].sessions.length,0);
        assert.equal(await el('studentWriting').inputValue(),'I saw a dark green kite.');
        if(process.env.WFT_AUDIT_IMAGES) {
            await el('resultActions').scrollIntoViewIfNeeded();
            await p.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES,'removed.png')});
        }
        pass('Deletion sync cannot mark the removed practice saved or restore the entry');

        const cloud = accounts.A['wft-portfolio.json'];
        cloud['Nora Moon'] = cloud[nora];delete cloud[nora];
        assert.equal(await sync(),false);
        await analyze(nora,'She sat by the river.');
        assert.match(await el('portfolioSaveStatus').innerText(),/same writing appears/);
        assert.ok(await el('syncRecoveryAction').isVisible());
        await el('syncRecoveryAction').focus();
        assert.equal(await p.evaluate(()=>document.activeElement.id),'syncRecoveryAction');
        await p.evaluate(()=>setDriveSyncStatus('error','Offline - will sync later'));
        assert.match(await el('portfolioSaveStatus').innerText(),/same writing appears.*Offline/);
        if(process.env.WFT_AUDIT_IMAGES) {
            await el('syncRecoveryAction').scrollIntoViewIfNeeded();
            await p.screenshot({path:path.join(process.env.WFT_AUDIT_IMAGES,'conflict.png')});
        }
        cloud[nora]=cloud['Nora Moon'];delete cloud['Nora Moon'];
        assert.equal(await sync(),true);
        assert.ok(!await el('syncRecoveryAction').isVisible());
        pass('An unresolved ownership conflict persists through analysis and clears on successful sync');

        await logout();
        await p.goto('about:blank');
        const device = await newDevice();
        p = await device.newPage();
        await p.goto(url);await ready();
        assert.equal(await p.evaluate(()=>students.length),0);
        await login('B');await connected('B');
        assert.deepEqual(await p.evaluate(()=>students.slice().sort()),[lena,mia,nora]);
        const restored = await p.evaluate(()=>JSON.stringify(getPortfolioData()));
        assert.match(restored,/Mia saw a kite/);
        assert.match(restored,/explored the beach/);
        assert.doesNotMatch(restored,/brown owl/);
        pass('B restores the complete class in a fresh browser context');
        await admin();await remove(nora);await ok();
        await p.waitForFunction(n=>!students.includes(n),nora);
        const records = accounts.B['wft-portfolio.json'];
        records[' NORA MOSS '] = {...records[nora],studentId:'another-nora'};
        delete records[nora];
        const before = writes.length;
        assert.equal(await sync(),false);
        assert.equal(writes.length,before);
        assert.ok(accounts.B['wft-settings.json'].students.includes(nora));
        assert.match(await el('portfolioSaveStatus').textContent(),/different student/);
        pass('An ID mismatch stops the deletion before any write to Drive');
    } finally {
        if(process.env.WFT_TEST_REPORT) fs.writeFileSync(process.env.WFT_TEST_REPORT,JSON.stringify({cases,errors}));
        await browser.close();
    }
})().catch(e=>{console.error(e);process.exitCode=1;});
