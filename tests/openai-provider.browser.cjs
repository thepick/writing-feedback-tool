const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const root = require('node:path').resolve(__dirname, '..');
const local = require('./support/local-app-route');

(async () => {
    const browser = await chromium.launch({ channel:'msedge', headless:true });
    try {
        const context = await browser.newContext({viewport:{width:390,height:844}});
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', err => errors.push(err.message));
        await page.route('**/*', route => local(route, root));
        await page.goto('http://127.0.0.1:8765');
        const direct = 'sk-proj-synthetic-only', backup = 'sk-or-v1-synthetic-only';
        await page.click('#setupAiAction');
        const key = page.locator('#openAiKeyInput');
        assert.equal(await key.getAttribute('type'), 'password');
        await key.fill(direct);
        await page.click('.settings-drawer-close');
        assert.match(await page.innerText('#aiProviderStatus'), /OpenAI/);
        assert(await page.isHidden('#setupAiAction'));
        await page.evaluate(() => {
            stopWftSyncPolling(); stopDriveAutoSync(); scheduleWftCloudSync = () => {};
            window.calls = [];
            window.replies = [];
            window.answer = content => ({ choices:[{ message:{ content } }] });
            window.fetch = async (url, options) => {
                calls.push({url, headers:options.headers, body:JSON.parse(options.body), redirect:options.redirect});
                const next = replies.shift();
                if (typeof next === 'function') return next(options);
                if (!next) throw Error('Unexpected request');
                return new Response(JSON.stringify(next[1]), {status:next[0]});
            };
        });
        const image = await page.evaluate(async () => {
            const url = document.createElement('canvas').toDataURL();
            selectedImages = [{name:'test.png',dataUrl:url}]; syncSelectedImageState();
            replies.push([200, answer('A blue bird landed on the fence.')]);
            await extractTextFromSelectedImage(false);
            return {text:document.getElementById('studentWriting').value, request:calls[0], url};
        });
        assert.equal(image.text, 'A blue bird landed on the fence.');
        assert.equal(image.request.body.messages[0].content[1].image_url.url, image.url);
        assert.equal(image.request.body.store, false);
        assert.equal(image.request.body.reasoning_effort, 'low');
        const full = await page.evaluate(async () => {
            calls.length = 0;
            const writing = Array(12).fill('A blue bird landed on the fence beside the pond.').join(' ');
            document.getElementById('studentWriting').value = writing;
            document.getElementById('assessScriptQuality').checked = true;
            saveSettingsToLocalStorage();
            const categories = ['Ideas & Details','Grammar','Word Choice','Organization','Flow','Spelling & Punctuation'];
            const quick = '**Quick Rubric:**\n' + categories.map(c => '- ' + c + ': 8/10 - Add a detail.').join('\n');
            const details = categories.map((c,i) => '**' + (i+1) + '. ' + (i ? '' : 'Clear ') + c + ':** 8/10\n- Evidence: You described a bird.\n- Growth Tip: Describe its wings.').join('\n');
            const criteria = ['Letter Formation','Spacing','Staying on the Line','Size Consistency','Pen Control and Marks','Page Layout and Paragraphs'];
            const neatness = '**Source Type:** HANDWRITTEN\n**Source Type Reason:** Pencil marks.\n'
                + criteria.map(c => '- ' + c + ': 4/5').join('\n') + '\n- Neatness: 8/10 - Clear letters.';
            window.answers = [answer('# Corrected Story\n' + writing), answer(quick), answer(details)];
            replies.push([200,answers[0]],[200,answers[1]],[200,answer(neatness)],[200,answers[2]]);
            await analyzeWriting();
            return {calls, scores:latestAnalysisData?.categoryScores, policy:latestAnalysisData?.assessmentPolicy};
        });
        assert.equal(full.calls.length, 4);
        assert.equal(full.scores.Neatness, 8);
        assert.equal(full.policy.model, 'gpt-6.1-terra');
        assert.equal(full.policy.ocrModel, null);
        assert(full.calls.every(c => c.url === 'https://api.openai.com/v1/chat/completions' && c.body.store === false));
        assert(await page.evaluate(async () => {
            replies.push([429,{error:{code:'credit_balance_exhausted',message:'PRIVATE ERROR'}}]);
            try { await callOpenRouter('', 'direct only'); }
            catch (error) { return error.status === 402 && /OpenAI credit balance/.test(error.message) && !error.message.includes('PRIVATE'); }
        }));
        await page.click('.settings-gear-btn');
        await page.click('#clearOpenAiKey');
        for (const pasted of [direct, 'Bearer ' + direct, 'OPENAI_API_KEY=' + direct]) {
            await page.fill('#apiKeyInput', pasted);
            assert(await page.isVisible('#apiKeyError'));
            assert(!await page.evaluate(value => JSON.stringify([localStorage,sessionStorage]).includes(value), direct));
            assert(await page.evaluate(async () => {
                calls.length = 0;
                try { await callOpenRouter('', 'blocked'); } catch { return !calls.length; }
            }));
        }
        await page.fill('#apiKeyInput', backup);
        await key.fill(backup);
        assert(await page.isVisible('#apiKeyError'));
        assert(await page.evaluate(async () => {
            calls.length = 0;
            try { await callOpenRouter('', 'blocked'); } catch { return !calls.length; }
        }));
        await key.fill(direct);
        await page.click('.settings-drawer-close');
        const report = await page.evaluate(async () => {
            selectedImages = []; syncSelectedImageState();
            replies.push([200,answers[0]],
                [429,{error:{code:'insufficient_quota',message:'PRIVATE ERROR'}}],
                [200,answers[1]],[200,answers[2]]);
            await analyzeWriting();
            return {calls, policy:latestAnalysisData?.assessmentPolicy, status:document.getElementById('aiProviderStatus').textContent,
                saved:JSON.stringify([latestAnalysisData,localStorage,sessionStorage,document.body.innerText])};
        });
        const ai = 'https://api.openai.com/v1/chat/completions', or = 'https://openrouter.ai/api/v1/chat/completions';
        assert.deepEqual(report.calls.map(c => c.url), [ai,ai,or,or]);
        for (const call of [image.request, ...report.calls]) {
            const primary = call.url === ai;
            assert.equal(call.headers.Authorization, 'Bearer ' + (primary ? direct : backup));
            assert.equal(call.body.reasoning_effort, primary ? 'low' : undefined);
            assert.equal(call.body.model, primary ? 'gpt-6.1-terra' : '~google/gemini-flash-latest');
            assert.equal(call.redirect,'error');
            assert.equal('HTTP-Referer' in call.headers, !primary);
            assert(!JSON.stringify(call).includes(primary ? backup : direct));
        }
        assert.equal(report.policy?.model, 'gpt-6.1-terra + ~google/gemini-flash-latest');
        assert.match(report.status, /OpenAI credit balance.*OpenRouter/);
        assert(!report.saved.includes(direct) && !report.saved.includes('PRIVATE ERROR'));
        const pages = await page.evaluate(async url => {
            calls.length = 0;
            document.getElementById('studentWriting').value = '';
            document.getElementById('assessScriptQuality').checked = false;
            saveSettingsToLocalStorage();
            selectedImages = [1,2].map(id => ({id:String(id), name:id + '.png',dataUrl:url}));
            syncSelectedImageState();
            const text = Array(6).fill('A blue bird landed on the fence beside the pond.').join(' ');
            replies.push([200,answer(text)],[429,{}],[200,answer(text)],...answers.map(a => [200,a]));
            await analyzeWriting();
            return {urls:calls.map(c => c.url), policy:latestAnalysisData?.assessmentPolicy};
        }, image.url);
        assert.deepEqual(pages.urls, [ai,ai,or,or,or,or]);
        assert.equal(pages.policy.ocrModel,'gpt-6.1-terra + ~google/gemini-flash-latest');
        assert.equal(pages.policy.model,'~google/gemini-flash-latest');
        assert.equal(pages.policy.modelsByStep['page 2'],'~google/gemini-flash-latest');
        const scenarios = await page.evaluate(async () => {
            const outcomes = [];
            for (const rejection of [[401,{}],[402,{}],[429,{}],[403,{}],[503,{}],[200,{choices:[{message:{refusal:'no'}}]}],
                [200,{error:{code:429}}], () => { throw Error('Failed to fetch'); },
                () => { throw new DOMException('Stopped','AbortError'); },
                () => { cancelAnalysis = true; return new Response('',{status:429}); }]) {
                calls.length = 0;
                replies = [rejection, [200,answer('backup')]];
                let value;
                try { value = await callOpenRouterImage('', 'test','data:image/png;base64,AAAA'); } catch { value = 'stopped'; }
                outcomes.push([value, calls.length]);
            }
            return outcomes;
        });
        assert.deepEqual(scenarios, [...Array(3).fill(['backup',2]), ...Array(7).fill(['stopped',1])]);
        await page.click('.settings-gear-btn');
        await page.click('#clearOpenAiKey');
        assert.equal(await key.inputValue(),'');
        await key.fill(direct);
        await page.reload();
        assert.equal(await key.inputValue(),'');
        assert.equal(await page.inputValue('#apiKeyInput'),backup);
        assert.match(await page.innerText('#aiProviderStatus'),/OpenRouter/);
        const remember = page.locator('#rememberOpenAiKeyOnDevice');
        await page.click('.settings-gear-btn');
        assert.equal(await remember.isChecked(), false);
        await key.fill(direct);
        await remember.check();
        await page.click('.settings-drawer-close');
        await page.reload();
        await page.waitForFunction(() => !document.body.inert);
        assert.equal(await key.inputValue(), direct);
        assert(await remember.isChecked());
        assert.match(await page.innerText('#aiProviderStatus'), /OpenAI.*OpenRouter/);
        assert.equal(await page.isChecked('#rememberApiKeyOnDevice'),false);
        assert(await page.evaluate(value => {
            const exported = JSON.stringify([getLocalSettingsSnapshot(), buildWftEmergencyBackupObject(),
                captureAssessmentPolicy(), sessionStorage]);
            return !exported.includes(value) && Object.values(localStorage).filter(v => v.includes(value)).length === 1;
        }, direct));
        await page.click('.settings-gear-btn');
        await remember.uncheck();
        assert.equal(await key.inputValue(),direct);
        await page.reload();
        assert.equal(await key.inputValue(),'');
        await page.click('.settings-gear-btn');
        await remember.check();
        await key.fill(backup);
        assert(await page.evaluate(() => !wftLocal.getItem(WFT_OPENAI_KEY)));
        await key.fill(direct);
        await page.check('#rememberApiKeyOnDevice');
        await page.click('.settings-drawer-close');
        assert(await page.evaluate(value => wftLocal.getItem(WFT_OPENAI_KEY) === value, direct));
        // One active portfolio owner per browser. Reopen in a fresh tab.
        await page.close();
        const tab = await context.newPage();
        tab.on('pageerror', err => errors.push(err.message));
        await tab.route('**/*', route => local(route, root));
        await tab.goto('http://127.0.0.1:8765');
        await tab.waitForFunction(() => !document.body.inert);
        assert.equal(await tab.inputValue('#openAiKeyInput'),direct);
        assert.equal(await tab.inputValue('#apiKeyInput'),backup);
        const blocked = await tab.evaluate(async () => {
            const get = Storage.prototype.getItem;
            Storage.prototype.getItem = function(k) {
                if (k === wftStoragePrefix + WFT_OPENAI_KEY) throw Error('Synthetic read failure');
                return get.call(this,k);
            };
            restoreOpenAiKey();
            refreshTeacherWorkflow();
            const fetchBefore = window.fetch;
            let attempts = 0;
            window.fetch = async () => { attempts++; throw Error('Unexpected provider request'); };
            try { await callOpenRouter('', 'Synthetic text'); }
            catch (e) { return [attempts,e.kind,document.getElementById('aiProviderStatus').textContent]; }
            finally { window.fetch = fetchBefore; Storage.prototype.getItem = get; restoreOpenAiKey(); }
        });
        assert.deepEqual(blocked.slice(0,2),[0,'key-read']);
        assert.match(blocked[2],/Could not read/);
        await tab.click('.settings-gear-btn');
        await tab.evaluate(() => {
            const remove = Storage.prototype.removeItem;
            Storage.prototype.removeItem = function(k) {
                if (k === wftStoragePrefix + WFT_OPENAI_KEY) throw Error('Synthetic storage failure');
                return remove.call(this,k);
            };
        });
        await tab.click('#clearOpenAiKey');
        assert(await tab.isVisible('#openAiStorageError'));
        assert(await tab.isChecked('#rememberOpenAiKeyOnDevice'));
        assert.equal(await tab.inputValue('#openAiKeyInput'),direct);
        await tab.reload();
        await tab.click('.settings-gear-btn');
        await tab.click('#clearOpenAiKey');
        assert.equal(await tab.isChecked('#rememberOpenAiKeyOnDevice'),false);
        await tab.reload();
        await tab.waitForFunction(() => !document.body.inert);
        assert.equal(await tab.inputValue('#openAiKeyInput'),'');
        assert.equal(await tab.inputValue('#apiKeyInput'),backup);
        assert(await tab.evaluate(value => !JSON.stringify(localStorage).includes(value), direct));
        await tab.click('.settings-gear-btn');
        await tab.evaluate(() => {
            const set = Storage.prototype.setItem;
            Storage.prototype.setItem = function(k,v) {
                if (k === wftStoragePrefix + WFT_OPENAI_KEY) throw Error('Synthetic storage failure');
                return set.call(this,k,v);
            };
        });
        await tab.fill('#openAiKeyInput',direct);
        await tab.locator('#rememberOpenAiKeyOnDevice').click();
        assert(await tab.isVisible('#openAiStorageError'));
        assert.equal(await tab.isChecked('#rememberOpenAiKeyOnDevice'),false);
        assert.equal(await tab.inputValue('#openAiKeyInput'),direct);
        assert.deepEqual(errors,[]);
        console.log('OpenAI routing, key isolation, opt-in persistence, fresh tab, removal and storage failure checks passed.');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
