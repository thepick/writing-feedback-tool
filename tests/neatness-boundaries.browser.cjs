const { chromium } = require('./support/previous-workspace');
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve(process.env.WFT_TEST_ROOT || path.join(__dirname, '..'));
(async () => {
    const browser = await chromium.launch({ channel: 'msedge', headless: true }), cases = [];
    try {
        const page = await browser.newPage(), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route('**/*', route => {
            const url = new URL(route.request().url());
            if (url.origin !== 'http://127.0.0.1:8765') return route.abort();
            const file = path.join(root, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname));
            return fs.existsSync(file) ? route.fulfill({ body: fs.readFileSync(file), contentType: file.endsWith('.js') ? 'application/javascript' : 'text/html' }) : route.fulfill({ status: 404, body: '' });
        });
        await page.goto('http://127.0.0.1:8765', { waitUntil: 'load' });
        const inputs = [];
        inputs.push({ name: 'comment-is-not-a-score', text: '**Source Type:** HANDWRITTEN\n**Teacher Comment:** Your 8/10 math answer was hard to read.', score: null });
        for (const malformed of ['18/10', '12/10', '7.8/10', '7,8/10', '-8/10', '+8/10', '8/100', '8/10.5', '8/10,5', '8/10oops']) {
            inputs.push({ name: 'labeled-' + malformed, text: '- Neatness: ' + malformed + ' - Synthetic observation.', score: null });
            inputs.push({ name: 'legacy-' + malformed, text: 'Neatness result: ' + malformed + '.', score: null });
        }
        for (const score of [2, 4, 6, 8, 10]) {
            inputs.push({ name: 'labeled-valid-' + score, text: '- Neatness: ' + score + '/10 - Synthetic observation.', score: null });
            inputs.push({ name: 'legacy-valid-' + score, text: 'Neatness result: ' + score + '/10.', score: null });
        }
        const labels = ['Letter Formation', 'Spacing', 'Staying on the Line', 'Size Consistency', 'Pen Control and Marks', 'Page Layout and Paragraphs'];
        for (const [source, reason, expected] of [
            ['TYPED_OR_PRINTED', 'Typed on a computer.', 'TYPED_OR_PRINTED'],
            ['TYPED_OR_PRINTED', 'A printed worksheet.', 'TYPED_OR_PRINTED'],
            ['TYPED_OR_PRINTED', 'A handwriting font repeats identical letters.', 'TYPED_OR_PRINTED'],
            ['NOT_SCORABLE', 'The page is out of focus.', 'NOT_SCORABLE'],
            ['ARTIFICIAL', 'Generated handwriting.', 'NOT_SCORABLE'],
            ['HANDWRITTEN_STYLE_FONT', 'Computer-generated lettering.', 'NOT_SCORABLE'],
            ['\nHandwritten.', 'The source label wraps to another line.', 'HANDWRITTEN'],
            ['MIXED', 'The answers below the printed prompts are handwritten.', 'MIXED'],
            ['HANDWRITTEN', 'The handwritten text is clear.', 'HANDWRITTEN']
        ]) {
            const text = '**Source Type:** ' + source + '\n**Source Type Reason:** ' + reason + '\n'
                + labels.map(label => '- ' + label + ': 4/5').join('\n') + '\n- Neatness: 8/10 - Clear letters.';
            inputs.push({ name: reason, text, source: expected, score: ['HANDWRITTEN', 'MIXED'].includes(expected) ? 8 : null });
        }
        for (const denominator of ['50', '5.5', '5,5', '5oops']) inputs.push({ name: 'subscore-denominator-' + denominator, text: labels.map(label => '- ' + label + ': 4/' + denominator).join('\n') + '\n- Neatness: Missing/10 - No valid score.', score: null });
        inputs.push({ name: 'legacy-sentence-comma-space', text: 'Neatness result: 8/10, with clear spacing.', score: null });
        inputs.push({ name: 'legacy-sentence-comma-text', text: 'Neatness result: 8/10,with clear spacing.', score: null });
        inputs.push({ name: 'valid-subscore-comma-prose', text: labels.map(label => '- ' + label + ': 4/5, with clear marks.').join('\n') + '\n- Neatness: Missing/10 - Complete criteria.', score: 8 });
        inputs.push({ name: 'valid-subscore-sentence-punctuation', text: labels.map(label => '- ' + label + ': 4/5.').join('\n') + '\n- Neatness: Missing/10 - Complete criteria.', score: 8 });
        inputs.push({ name: 'complete-criteria-survive-malformed-overall', text: labels.map(label => '- ' + label + ': 4/5').join('\n') + '\n- Neatness: 18/10 - Complete criteria.', score: 8 });
        inputs.push({name:'missing-source', text:labels.map(label=>'- '+label+': 4/5').join('\n'),score:null});
        for(const input of inputs) if(input.name.startsWith('valid-subscore') || input.name.startsWith('complete-criteria') || input.name.startsWith('subscore-denominator')) input.text='**Source Type:** HANDWRITTEN\n'+input.text;
        const observed = await page.evaluate(inputs => {
            stopWftSyncPolling(); stopDriveAutoSync();
            return inputs.map(input => {
                const result = parseNeatnessAssessmentResponse(input.text);
                return { name: input.name, score: result?.quickRubric?.score ?? null, source: result?.quickRubric?.sourceType };
            });
        }, inputs);
        observed.forEach((row, index) => {
            const { score, source } = inputs[index];
            cases.push({ ...row, expected: score, expectedSource: source, passed: row.score === score && (!source || row.source === source) });
        });
        assert.deepEqual(errors, []);
    } finally { await browser.close(); }
    const report = { root, cases, count: cases.length, failed: cases.filter(row => !row.passed).length };
    if (process.env.WFT_TEST_REPORT) fs.writeFileSync(process.env.WFT_TEST_REPORT, JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ count: report.count, failed: report.failed, failures: cases.filter(row => !row.passed) }, null, 2));
    assert.equal(report.failed, 0);
})().catch(error => { console.error(error); process.exitCode = 1; });
