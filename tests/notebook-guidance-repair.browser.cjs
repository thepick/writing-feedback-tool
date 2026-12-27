const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const localAppRoute = require('./support/local-app-route');
const root = process.env.WFT_TEST_ROOT || path.resolve(__dirname, '..');

function runNotebookGuidanceCases() {
    stopWftSyncPolling();
    const cases = [];
    const check = (name, passed, observed) => cases.push({name, passed:!!passed, observed});
    const original = 'We played in the park. We ate lunch at home.';
    const revision = 'We played in the park.\n\nWe ate lunch at home.';
    const candidate = {area:'Organization', skill:'Starting a new paragraph', originalQuote:'We played in the park. We ate lunch at home.', nextTimeExample:revision, whyThisWorks:'A new paragraph separates the two parts.'};
    const modelText = '## Notebook Guide Candidate JSON\n```json\n' + JSON.stringify({candidates:[candidate, candidate, {...candidate, originalQuote:'Never written.'}]}) + '\n```';
    const parsed = parseNotebookGuideCandidatesFromStep3Text(modelText, original);
    check('AI candidates are grounded and capped', parsed.length === 2 && parsed.every(ex => ex.nextTimeExample === revision), parsed);
    check('fabricated AI quote omitted', !parseNotebookGuideCandidatesFromStep3Text(modelText, original).some(ex => ex.originalQuote === 'Never written.'), parsed);
    check('malformed AI JSON yields no replacement prose', parseNotebookGuideCandidatesFromStep3Text('## Notebook Guide Candidate JSON\n{oops', original).length === 0);

    const guide = {focusItems:[], examples:[candidate]};
    const rendered = renderNotebookPrintGuide(guide, '');
    check('AI example displays verbatim', rendered.includes(candidate.originalQuote) && rendered.includes(revision.replace(/\n\n/g, '<br><br>')) && rendered.includes(candidate.whyThisWorks), rendered);
    const emptyGuide = ensureNotebookGuide({detailed:{categories:{}}});
    check('missing AI guidance stays empty', emptyGuide.examples.length === 0 && emptyGuide.focusItems.length === 0, emptyGuide);
    check('empty guide emits no prose', renderNotebookPrintGuide(emptyGuide, '') === '');

    const hostile = {...candidate, originalQuote:'We played <img src=x onerror="window.guideInjected=1">.', nextTimeExample:'We played safely.', whyThisWorks:'Keep <script>window.guideInjected=2</script> out.'};
    const safeHtml = renderNotebookPrintGuide({focusItems:[], examples:[hostile]}, '');
    const panel = document.createElement('div');
    setWftSanitizedInnerHtml(panel, safeHtml);
    check('XSS remains escaped in AI guidance', !panel.querySelector('img,script') && !window.guideInjected && panel.textContent.includes('<img'), panel.innerHTML);

    const scoreHtml = renderNotebookDetailedAssessment({categories:{Grammar:{score:0,teacherComment:'Keep `this wording` verbatim.',growthTip:'Read it aloud.'}}}, true);
    check('saved score and AI fields render verbatim', scoreHtml.includes('0 / 10') && scoreHtml.includes('Keep `this wording` verbatim.') && scoreHtml.includes('Read it aloud.'), scoreHtml);
    check('missing AI text has no substitute labels', !renderNotebookDetailedAssessment({categories:{Grammar:{score:7}}}, true).includes('Teacher Comment:') && !renderNotebookDetailedAssessment({categories:{Grammar:{score:7}}}, true).includes('Tip:'), 'score retained without prose');

    const stored = {originalText:original, correctedPlainText:revision, overall:60, categoryScores:{Organization:4},
        detailedFeedback:{categories:{Organization:{score:4,teacherComment:'Use a paragraph break.',growthTip:'Start a new paragraph.'}},growGoal:{growGoal:'Separate the two parts.'}},
        feedbackSummary:{growGoal:'Separate the two parts.'}, notebookGuide:{version:NOTEBOOK_GUIDE_VERSION,focusItems:['Separate the two parts.'],examples:[candidate]}, notebookGuideVersion:NOTEBOOK_GUIDE_VERSION};
    const rebuilt = getNotebookGuideFromPortfolioSession(stored);
    const portfolioHtml = buildNotebookPrintHtmlFromPortfolioSession('Synthetic', stored);
    check('saved guide round-trip retains actual AI text', rebuilt.examples[0]?.nextTimeExample === revision && rebuilt.focusItems[0] === 'Separate the two parts.', rebuilt);
    check('portfolio print integration retains score and guidance', portfolioHtml.includes('4 / 10') && portfolioHtml.includes(revision.replace(/\n\n/g, '<br><br>')) && portfolioHtml.includes('Starting a new paragraph'), portfolioHtml);

    const noGuidanceSession = {originalText:original, overall:60, categoryScores:{Organization:4}, detailedFeedback:{categories:{Organization:{score:4}}}};
    const noGuidanceHtml = buildNotebookPrintHtmlFromPortfolioSession('Synthetic', noGuidanceSession);
    check('portfolio print does not invent guidance', !noGuidanceHtml.includes('No next goal') && !noGuidanceHtml.includes('Next Time Focus') && !noGuidanceHtml.includes('Next Time Writing Guide'), noGuidanceHtml);
    return {cases, html:buildNotebookPrintDocument(portfolioHtml, 'Synthetic', 'Paragraph guide')};
}

(async () => {
    const browser = await chromium.launch({channel:'msedge', headless:true});
    try {
        const page = await browser.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route('**/*', route => localAppRoute(route, root));
        await page.goto('http://127.0.0.1:8765', {waitUntil:'domcontentloaded'});
        await page.waitForFunction(() => window.wftReports && window.wftWritingDraft && !document.body.inert);
        const result = await page.evaluate(runNotebookGuidanceCases);
        assert.deepEqual(errors, []);
        if (process.env.WFT_GUIDE_REPORT) fs.writeFileSync(process.env.WFT_GUIDE_REPORT, JSON.stringify({root, cases:result.cases, passed:result.cases.filter(c => c.passed).length, total:result.cases.length}, null, 2) + '\n');
        const failed = result.cases.filter(c => !c.passed);
        assert.deepEqual(failed, []);
        await page.setContent(result.html, {waitUntil:'domcontentloaded'});
        await page.evaluate(() => window.fitAllNotebookPages());
        await page.emulateMedia({media:'print'});
        const layout = await page.locator('.page').evaluateAll(pages => pages.map(p => ({height:p.clientHeight, scroll:p.scrollHeight, warning:p.classList.contains('fit-warning')})));
        assert.equal(layout.length, 2);
        assert.ok(layout.every(p => !p.warning && p.scroll <= p.height + 1), JSON.stringify(layout));
        assert.match(await page.locator('.example-after').first().innerText(), /park\.\n\nWe ate/);
        if (process.env.WFT_GUIDE_PREVIEW) await page.locator('.page').nth(1).screenshot({path:process.env.WFT_GUIDE_PREVIEW});
        console.log(JSON.stringify({passed:result.cases.length, total:result.cases.length, failed}));
    } finally {await browser.close();}
})().catch(error => {console.error(error); process.exitCode = 1;});
