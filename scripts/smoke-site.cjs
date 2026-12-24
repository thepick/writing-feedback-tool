// Production check with an empty profile, no credentials and no service writes.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const origin = 'https://wft.mtomlinson.ca';
(async()=>{
    const browser = await chromium.launch({channel:'msedge',headless:true});
    try {
        const context = await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'});
        await context.route('**/*',r=>{
            const req = r.request();
            return req.method()==='GET' && new URL(req.url()).origin===origin ? r.continue() : r.abort();
        });
        const page = await context.newPage(), errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
        await page.waitForFunction(()=>window.wftWritingDraft);
        assert.equal(await page.evaluate(()=>students.length),0);
        await page.locator('#studentWriting').fill('The river curved around our garden.');
        await page.locator('#analyzeBtn').click();
        await page.waitForFunction(()=>!reportContent.hidden && !isAnalyzing && latestAnalysisData);
        assert.equal(await page.evaluate(()=>latestAnalysisData.overall),null);
        assert.match(await page.locator('#reportContent').innerText(),/river curved/);
        for (const width of [320,1366]) {
            await page.setViewportSize({width,height:844});
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
        }
        assert.deepEqual(errors,[]);
        console.log('Live practice report and phone/desktop layout passed.');
    } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
