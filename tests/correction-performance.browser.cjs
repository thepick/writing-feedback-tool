const { chromium } = require('playwright');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const root = path.resolve(process.env.WFT_TEST_ROOT || path.join(__dirname, '..'));
(async () => {
    const browser = await chromium.launch({ channel:'msedge', headless:true });
    try {
        const page = await browser.newPage(), errors = [];
        page.on('pageerror', e => errors.push(e.message));
        await page.route('**/*', route => {
            const url = new URL(route.request().url());
            if (url.origin !== 'http://127.0.0.1:8765') return route.abort();
            const file = path.join(root, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname));
            return route.fulfill(fs.existsSync(file) ? {contentType:file.endsWith('.js') ? 'application/javascript' : 'text/html', body:fs.readFileSync(file)} : {status:404, body:''});
        });
        await page.goto('http://127.0.0.1:8765', {waitUntil:'domcontentloaded'});
        const result = await page.evaluate(() => {
            stopWftSyncPolling(); scheduleWftCloudSync = () => {};
            const cases = [], check = (name, passed) => cases.push({name, passed:!!passed});
            const before = 'That is how me and my partner knows it.';
            const after = 'That is how my partner and I know it.';
            const repair = compareCorrection(before, after);
            check('Same people and verb with corrected subject order', !repair.review && repair.groups.length === 1 &&
                repair.markup === 'That is how **my partner and I know** it.' &&
                repair.edits[0].before === 'me and my partner knows');
            for (const change of ['my partner knows', 'my partner and I hide', 'my cousin and I know', 'my partner and I do not know']) {
                check('Still review ' + change, compareCorrection(before, 'That is how '+change+' it.').review);
            }
            check('An unrelated deletion still matters', compareCorrection(before+' We tested it.',after).review);
            for (const [draft, corrected] of [
                [before, 'That is how my partner and I knew it.'],
                ['Me and my sister goes home.', 'My sister and I went home.'],
                ['Me and my brother walks home.', 'My brother and I walked home.'],
                ['Ouch I shout.', 'I shouted, "Ouch!"'],
                ['Our teacher asked where do the drops come from.', 'Our teacher asked where the drops come from.'],
                ['Ouch I shout and ran.', 'I shouted, "Ouch!" and ran.'],
                ['Wow she cry and smiled.', 'She cried, “Wow!” and smiled.'],
                ['She asked where do the drops comes from.', 'She asked where the drops came from.'],
                ['I wondered why did the birds fly away.', 'I wondered why the birds flew away.']
            ]) {
                const result = compareCorrection(draft, corrected);
                check('Paired repair ' + draft, !result.review && result.groups.length === 1 &&
                    stripCorrectionMarkdown(result.markup) === corrected && result.edits.length === 1 &&
                    result.edits.every(e => draft.slice(e.from, e.to) === e.before && corrected.slice(e.start, e.end) === e.after));
            }
            for (const [draft, rewrite] of [
                [before, 'That is how my partner and I forgot it.'],
                ['Ouch I shout and run.', 'I shouted, "Help!" and run.'],
                ['Ouch I shout and run.', 'I whispered, "Ouch!" and run.'],
                ['Yesterday I say I hate ice.', 'I said, "Yesterday!" I hate ice.'],
                ['Never I shout.', 'I shouted, "Never!"'],
                ['I asked where do the drops comes from.', 'I asked where the drops fell from.'],
                ['I asked where do the drops comes from.', 'I wondered where the drops came from.'],
                ['I asked where do only the drops comes from.', 'I asked where the drops came from.'],
                ['Where do the drops comes from?', 'Where the drops came from?'],
                ['I asked where do the drops not come from.', 'I asked where the drops came from.'],
                ['She asked where do the drops comes from. I saw ice.', 'She asked where the drops came from.']
            ]) check('Keep review for ' + draft + ' to ' + rewrite, compareCorrection(draft, rewrite).review);
            // Exact matrix algorithm retained from 63cc721 as an independent parity oracle.
            function originalMatrix(a, b) {
                var rows = a.length + 1;
                var cols = b.length + 1;
                var dp = [];
                for (var i = 0; i < rows; i++) {
                    dp[i] = [];
                    for (var j = 0; j < cols; j++) dp[i][j] = 0;
                }
                for (var ai = a.length - 1; ai >= 0; ai--) {
                    for (var bi = b.length - 1; bi >= 0; bi--) {
                        if (normalizeDiffToken(a[ai]) === normalizeDiffToken(b[bi])) dp[ai][bi] = dp[ai + 1][bi + 1] + 1;
                        else dp[ai][bi] = Math.max(dp[ai + 1][bi], dp[ai][bi + 1]);
                    }
                }
                return dp;
            }
            const candidate = buildLcsMatrix, normalizer = normalizeDiffToken;
            const inputs = [
                ['', ''], ['', 'Hello!'], ['Hello!', ''], ['a b a b', 'b a b a'],
                ['Word word WORD', 'word WORD word added'], ['One two three', 'One three'],
                ['One two three', 'One new two three'], ['We was happy.', 'We were happy.'],
                ["We don't go.", "We didn't go."], ['We don’t go.', 'We don\'t go.'],
                ['Hello, world!', 'Hello world.'], ['“Hello,” she said.', '"Hello," she said.'],
                ['café naïve ไทย 😀', 'CAFÉ naïve ไทย 😁'], ['İ Σ ς ß', 'i σ Σ SS'],
                ['Story\r\nI run.\r\n\r\nWe go.', 'Story\nI ran.\n\nWe went.'],
                ['We run.', 'We **ran**.'], ['We **run**.', 'We ran.'],
                ['<img src=x onerror="window.diffInjected=1"> & <script>x</script>', '<img src=y onerror="window.diffInjected=1"> & <script>y</script>'],
                ['A title\n\nThis is the story.', 'A title\n\nThis was the story.'],
                ['`_~ a\t b', 'a b'], ['same', 'SAME'], ['word . word , word', 'word , word . word']
            ];
            let seed = 827163;
            const next = () => seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            const vocabulary = ['a', 'A', 'b', 'b', 'was', 'were', "don't", '’', '.', '!', '\n\n', 'é', 'ไทย', '😀', '<', '&'];
            for (let n = 0; n < 100; n++) {
                const a = Array.from({length:1 + next() % 45}, () => vocabulary[next() % vocabulary.length]), b = a.slice();
                for (let j = 0; j < 1 + next() % 7; j++) {
                    const i = next() % (b.length + 1), op = next() % 3;
                    b.splice(i, op === 0 ? 1 : 0, ...(op === 2 ? [vocabulary[next() % vocabulary.length]] : []));
                }
                inputs.push([a.join(' '), b.join(' ')]);
            }
            const observe = (a, b, matrix) => ({
                ...(matrix ? {matrix:buildLcsMatrix(tokenizeForDiff(a), tokenizeForDiff(b))} : {}),
                changed:correctionEdits(a, b), operations:getDiffOperations(a, b),
                grammar:compareCorrection(a, b), minimal:buildMinimalCorrectionMarkup(a, b),
                parsed:parseStep1('# Corrected Story\n' + b, a, 100), html:renderCorrected(a, b)
            });
            for (const [i, [a, b]] of inputs.entries()) {
                buildLcsMatrix = originalMatrix; const expected = observe(a, b, true);
                buildLcsMatrix = candidate; check('exact matrix/callers parity ' + i, JSON.stringify(observe(a, b, true)) === JSON.stringify(expected));
            }
            for (const n of [500, 1000, 2000, 4000]) {
                const a = Array(n).fill('word').join(' '), b = a + ' added';
                buildLcsMatrix = originalMatrix; const expected = {changed:correctionEdits(a,b), operations:getDiffOperations(a,b), grammar:compareCorrection(a,b), minimal:buildMinimalCorrectionMarkup(a,b), html:renderCorrected(a,b)};
                buildLcsMatrix = candidate;
                check('long exact callers parity ' + n, JSON.stringify({changed:correctionEdits(a,b), operations:getDiffOperations(a,b), grammar:compareCorrection(a,b), minimal:buildMinimalCorrectionMarkup(a,b), html:renderCorrected(a,b)}) === JSON.stringify(expected));
            }
            let count = 0;
            normalizeDiffToken = token => { count++; return normalizer(token); };
            const a = Array(80).fill('Word'), b = Array(81).fill('word');
            buildLcsMatrix(a, b);
            check('normalization work is once per input token', count === a.length + b.length);
            normalizeDiffToken = normalizer;
            check('raw token arrays retained', a.every(token => token === 'Word') && b.every(token => token === 'word'));
            check('case-only edits retained', JSON.stringify(getDiffOperations('word', 'WORD')) === '[]');
            check('minimal grammar markup retained', buildMinimalCorrectionMarkup('We was happy.', 'We were happy.') === 'We **were** happy.');
            check('model-marked corrections retained', buildMinimalCorrectionMarkup('We run.', 'We **ran**.') === 'We **ran**.');
            const hostile = renderCorrected('Safe', '<img src=x onerror="window.diffInjected=1"> & <script>x</script>');
            setWftSanitizedInnerHtml('correctedStory', hostile);
            check('actual corrected result rejects HTML injection', !document.querySelector('#correctedStory img, #correctedStory script') && !window.diffInjected && hostile.includes('&lt;') && hostile.includes('&amp;'));
            setWftSanitizedInnerHtml('correctedStory', renderCorrected('We was happy.', 'We were happy.'));
            check('actual result highlights only corrected word', document.querySelectorAll('#correctedStory .corrected-highlight').length === 1 && document.querySelector('#correctedStory .corrected-highlight').textContent === 'were');
            // Only the correction pass should compare the drafts. Scoring and display reuse its groups.
            for (const [draft, corrected, groups, review] of [
                ['We was happy.', 'We were happy.', 1, false],
                ['I go home.', 'I went home.', 1, false],
                ['The cat sleeps.', 'The cat sleeps.', 0, false],
                ['A cat sleeps. The dog sits. A bird sings. The fish swims.',
                    'A kitten sleeps. The puppy sits. A parrot sings. The shark swims.', 4, false],
                ['The cup is not blue.', 'The cup is blue.', 0, true]
            ]) {
                const parsed = parseStep1(corrected, draft, 0);
                const originalReason = 'Read the sentence again.';
                parsed.quickRubric.Grammar = { reason:originalReason };
                const item = { teacherComment:'Look at your first sentence.', growthTip:'Check your verbs.', evidence:'An observation.' };
                const detail = { categories:{Grammar:item} };
                let calls = 0;
                buildLcsMatrix = (...args) => { calls++; return candidate(...args); };
                try {
                    const audit = applyComputedGrammarAssessment(parsed,detail,draft,{Grammar:true},GRADE_PROFILES[5],3);
                    const feedback = buildStudentFeedbackForCategory('Grammar',item);
                    check('grammar count '+draft, audit.totalErrors===groups && !!parsed.corrections.review===review);
                    check('grammar review status '+draft, (item.score===null)===review && item.score===parsed.quickRubric.Grammar.score);
                    check('original comments survive scoring '+draft, parsed.quickRubric.Grammar.reason===originalReason &&
                        item.teacherComment==='Look at your first sentence.' && item.growthTip==='Check your verbs.' && item.evidence==='An observation.');
                    check('no generated comments '+draft, feedback.teacherComment===(review?'':item.teacherComment) &&
                        feedback.growthTip===(review?'':item.growthTip) && !feedback.noticeRows.length);
                    check('score and feedback avoid repeated LCS '+draft, calls===0);
                } finally { buildLcsMatrix = candidate; }
            }
            return {cases, normalizationCalls:count};
        });
        result.errors = errors; result.root = root;
        result.passed = result.cases.filter(c => c.passed).length; result.failed = result.cases.length - result.passed;
        result.scope = 'Full shipped native Edge source; synthetic exact original-matrix/caller parity and safe DOM rendering; external requests blocked.';
        if (process.env.WFT_TEST_REPORT) fs.writeFileSync(process.env.WFT_TEST_REPORT, JSON.stringify(result, null, 2) + '\n');
        console.log(JSON.stringify({suite:'correction-performance', passed:result.passed, failed:result.failed, normalizationCalls:result.normalizationCalls, failures:result.cases.filter(c => !c.passed), errors}));
        assert.deepEqual(errors, []); assert.equal(result.failed, 0);
    } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
