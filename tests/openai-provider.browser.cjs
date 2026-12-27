const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const root = require('node:path').resolve(__dirname, '..');
const local = require('./support/local-app-route');

(async () => {
    const browser = await chromium.launch({ channel:'msedge', headless:true });
    try {
        const page = await browser.newPage({viewport:{width:390,height:844}});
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
        assert.equal(full.policy.model, 'gpt-5.4-mini');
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
            assert.equal(call.body.model, primary ? 'gpt-5.4-mini' : '~google/gemini-flash-latest');
            assert.equal(call.redirect,'error');
            assert.equal('HTTP-Referer' in call.headers, !primary);
            assert(!JSON.stringify(call).includes(primary ? backup : direct));
        }
        assert.equal(report.policy?.model, 'gpt-5.4-mini + ~google/gemini-flash-latest');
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
        assert.equal(pages.policy.ocrModel,'gpt-5.4-mini + ~google/gemini-flash-latest');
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
        assert.deepEqual(errors,[]);
        console.log('OpenAI direct, OCR, mixed report, bounded backup, credentials and reload passed.');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
