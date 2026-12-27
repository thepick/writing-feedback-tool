const { chromium } = require('./support/previous-workspace');
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const localAppRoute = require('./support/local-app-route');
const root = process.env.WFT_TEST_ROOT || path.resolve(__dirname, '..');

function exerciseMainAppHealth() {
    stopWftSyncPolling(); stopDriveAutoSync();
    const checks = [];
    const check = (name, passed) => checks.push({ name, passed: !!passed });
    const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

    function checkTabs() {
        const ids = ['toolShell', 'adminPanel', 'portfolioPanel', 'toolTabBtn', 'portfolioTabBtn', 'adminTabBtn'];
        const before = ids.map(id => document.getElementById(id).className);
        for (const id of ids) {
            const element = document.getElementById(id), parent = element.parentNode, next = element.nextSibling;
            element.remove();
            try {
                switchTab('portfolio');
                check('missing tab element leaves classes intact: ' + id,
                    equal(ids.filter(key => key !== id).map(key => document.getElementById(key).className), before.filter((value, i) => ids[i] !== id)));
            } finally { parent.insertBefore(element, next); }
        }
        const refresh = refreshPortfolioDropdown, render = renderStudentPortfolio, calls = [];
        refreshPortfolioDropdown = () => calls.push('refresh'); renderStudentPortfolio = () => calls.push('render');
        try {
            for (const tab of ['admin', 'portfolio', 'tool', 'unknown']) {
                switchTab(tab);
                const active = tab === 'unknown' ? 'tool' : tab;
                check('tab selection: ' + tab, ids.slice(3).every((id, i) => document.getElementById(id).classList.contains('active') === (['tool', 'portfolio', 'admin'][i] === active)));
                check('tool visibility: ' + tab, document.getElementById('toolShell').classList.contains('hidden') === (active !== 'tool'));
            }
            check('portfolio refresh order', equal(calls, ['refresh', 'render']));
        } finally { refreshPortfolioDropdown = refresh; renderStudentPortfolio = render; }
    }

    function checkMerge() {
        const base = { child: { keep: 1, replace: [1] }, list: [2], scalar: 3 };
        const override = { child: { replace: [4], add: 5 }, scalar: null };
        const merged = mergeObjects(base, override);
        check('nested object merge and array replacement', equal(merged, { child: { keep: 1, replace: [4], add: 5 }, list: [2], scalar: null }));
        check('merge clones base nested objects and both arrays', merged.child !== base.child && merged.list !== base.list && merged.child.replace !== override.child.replace);
        check('merge retains inputs', equal(base.child, { keep: 1, replace: [1] }) && equal(override.child, { replace: [4], add: 5 }));
        for (const [left, right, expected] of [[null, null, {}], [{ v: [] }, { v: {} }, { v: {} }], [{ v: {} }, { v: [1] }, { v: [1] }], [{ v: {} }, { v: 0 }, { v: 0 }]]) {
            check('merge type boundary: ' + JSON.stringify([left, right]), equal(mergeObjects(left, right), expected));
        }
        const inherited = Object.create({ ignored: { value: 1 } }); inherited.own = 2;
        check('merge ignores inherited keys', equal(mergeObjects(inherited, inherited), { own: 2 }));
        const trace = [], a = {}, b = {};
        Object.defineProperty(a, 'child', { enumerable: true, get() { trace.push('base'); return { keep: 1 }; } });
        Object.defineProperty(b, 'child', { enumerable: true, get() { trace.push('override'); return { add: 2 }; } });
        check('merge getter result', equal(mergeObjects(a, b), { child: { keep: 1, add: 2 } }));
        check('merge preserves short-circuit property reads', equal(trace, ['base', 'base', 'base', 'base', 'override', 'override', 'override', 'override']));
    }

    function checkScoresAndGrammar() {
        const assess = shouldAssessNeatness, weight = getCategoryWeight, neatWeight = getNeatnessWeight;
        shouldAssessNeatness = () => true; getCategoryWeight = () => 0.5; getNeatnessWeight = () => 0.2;
        try {
            check('weighted core scores', computeOverallScore({ Grammar: 8, Flow: '6' }, {}) === 70);
            check('weighted neatness', computeOverallScore({ Grammar: 8, Flow: 6, Neatness: 10 }, {}) === 76);
            check('empty scores remain unscored', computeOverallScore({}, {}) === null);
            check('unsupported scores remain unscored', computeOverallScore({ Grammar: null, Flow: 'Missing', Other: 11 }, {}) === null);
            const inherited = Object.create({ Flow: 10 }); inherited.Grammar = 6;
            check('inherited category skipped', computeOverallScore(inherited, {}) === 60);
            shouldAssessNeatness = () => false;
            check('inactive neatness has no weight', computeOverallScore({ Neatness: 10 }, {}, [], false) === null);
        } finally { shouldAssessNeatness = assess; getCategoryWeight = weight; getNeatnessWeight = neatWeight; }
        for (const word of ['constructor', 'toString', 'go', 'was']) {
            const source = 'We wrote ' + word + ' yesterday.';
            const same = compareCorrection(source, source);
            check('unchanged literal is not a grammar edit: ' + word, !same.groups.length && !same.review);
            const changed = compareCorrection(source.replace('wrote','write'), source);
            check('only the corrected verb counts: ' + word, changed.groups.length === 1 && !changed.review);
        }
    }

    function checkGuide() {
        const source = 'We was happy. I go home.';
        const make = (category, quote, revision) => ({ area: category, skill: 'Use clearer wording', page1Connection: category, originalQuote: quote, nextTimeExample: revision, whyThisWorks: 'This makes the meaning clearer.' });
        const flow = make('Flow', 'We was happy.', 'Yesterday, we were happy.');
        const grammar = make('Grammar', 'I go home.', 'I went home.');
        const invalid = make('Flow', 'We went swimming.', 'Yesterday we went swimming.');
        const build = candidates => ensureNotebookGuide({detailed:{
            notebookGuideCandidates:parseNotebookGuideCandidatesFromStep3Text('## Notebook Guide Candidate JSON\n'+JSON.stringify({candidates}),source)
        }});
        const selected = build([invalid, grammar, flow]);
        check('guide preserves model order and wording', equal(selected.examples, [grammar,flow]));
        check('guide has no locally generated focus or checks', !selected.focusItems.length && !selected.quickChecks.length);
        check('an invalid quote alone yields no guide', !renderNotebookPrintGuide(build([invalid])));
        check('one example remains one', equal(build([grammar]).examples,[grammar]));
        for (const goal of ['Check verbs', 'Read out loud', 'Watch the comma in “Try again,”', 'Choose words like constructor.']) {
            const guide = ensureNotebookGuide({detailed:{growGoal:goal}});
            check('guide retains exact model focus: '+goal,equal(guide.focusItems,[goal]) && !guide.examples.length);
        }
    }

    function checkVisibility() {
        const originals = [WFT_SYNC_ENGINE_V2, driveAccessToken, saveWftLocalSnapshotsBeforeHide, getPortfolioData, savePortfolioData, syncAllToDrive];
        const descriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState');
        const handlers = window.healthVisibilityHandlers.filter(handler => handler.toString().includes('savePortfolioData(getPortfolioData())'));
        check('one shipped main visibility handler captured', handlers.length === 1);
        if (handlers.length !== 1) return;
        try {
            for (const v2 of [false, true]) for (const hidden of [false, true]) for (const signedIn of [false, true]) for (const failure of ['', 'read', 'save', 'sync']) {
                const calls = [], hit = name => { calls.push(name); if (failure === name) throw Error('Synthetic ' + name); };
                WFT_SYNC_ENGINE_V2 = v2; driveAccessToken = signedIn ? 'synthetic' : '';
                Object.defineProperty(document, 'visibilityState', { configurable: true, value: hidden ? 'hidden' : 'visible' });
                saveWftLocalSnapshotsBeforeHide = () => hit('save'); getPortfolioData = () => { hit('read'); return 'portfolio'; };
                savePortfolioData = value => { if (value !== 'portfolio') throw Error('Wrong portfolio'); hit('save'); }; syncAllToDrive = () => hit('sync');
                handlers[0].call(document, new Event('visibilitychange'));
                const expected = !hidden ? [] : v2 ? ['save'] : failure === 'read' ? ['read'] : failure === 'save' || !signedIn ? ['read', 'save'] : ['read', 'save', 'sync'];
                check('visibility lifecycle ' + JSON.stringify({ v2, hidden, signedIn, failure }), equal(calls, expected));
            }
        } finally {
            [WFT_SYNC_ENGINE_V2, driveAccessToken, saveWftLocalSnapshotsBeforeHide, getPortfolioData, savePortfolioData, syncAllToDrive] = originals;
            if (descriptor) Object.defineProperty(document, 'visibilityState', descriptor); else delete document.visibilityState;
        }
    }
    function checkWordCountMeter() {
        const writing = document.getElementById('studentWriting'), target = document.getElementById('targetWordCount'), toggle = document.getElementById('useWordCountTarget');
        const before = [writing.value, target.value, toggle.checked];
        const input = words => { writing.value = Array(words).fill('word').join(' '); writing.dispatchEvent(new Event('input', { bubbles: true })); };
        const change = enabled => { toggle.checked = enabled; toggle.dispatchEvent(new Event('change', { bubbles: true })); };
        function expectMeter(name, words, enabled, badge) {
            const observed = { badge: document.getElementById('statusBarStatus').textContent, words: document.getElementById('statusBarWordCount').textContent,
                fill: document.getElementById('statusBarMeterFill').style.width, originalFill: document.getElementById('studentPanelMeterFill').style.width,
                target: target.value, checked: toggle.checked, disabled: target.disabled };
            const fill = enabled ? Math.min(words, 100) + '%' : '0%';
            checks.push({ name: 'word-count meter: ' + name, passed: equal(observed, { badge, words: words + ' words', fill, originalFill: fill, target: '100', checked: enabled, disabled: !enabled }), observed });
        }
        try {
            change(true); target.value = '100'; target.dispatchEvent(new Event('input', { bubbles: true }));
            change(false);
            for (const words of [99, 100, 101, 0]) {
                input(words); expectMeter('disabled writing input ' + words, words, false, words ? 'Target off' : 'Start typing...');
            }
            change(true);
            for (const [words, badge] of [[0, 'Start typing...'], [74, 'Need more detail'], [75, 'Getting close'], [94, 'Getting close'], [95, 'Near target'], [99, 'Near target'], [100, 'On target'], [105, 'Near target'], [106, 'Above target'], [151, 'Above target']]) {
                input(words); expectMeter('enabled writing input ' + words, words, true, badge);
            }
            input(100); change(false); expectMeter('disabled checkbox change at exact count', 100, false, 'Target off');
            change(true); expectMeter('enabled checkbox change at exact count', 100, true, 'On target');
        } finally {
            [writing.value, target.value] = before; change(before[2]); writing.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }
    function checkFeedbackFields() {
        const unrelated = [{ area: 'Details', comment: 'Birds gather nearby.' }], literal = [{ area: 'Details', comment: 'Constructor' }];
        const candidate = 'The constructor belongs in this phrase.';
        const containers = ['detailedAssessment', 'growGoalBox', 'teacherAuditView'].map(id => document.getElementById(id));
        const html = containers.map(el => el.innerHTML), state = JSON.stringify([latestAnalysisData, pendingPortfolioSync]);
        try {
            for (const [name, rows, comment] of [
                ['unrelated evidence', unrelated, candidate],
                ['literal', literal, candidate],
                ['ordinary', unrelated, 'The birds gather nearby in this passage.'],
                ['empty', unrelated, '']
            ]) {
                const parsed = parseDetailedAssessment('**2. Grammar:** 8/10\n- Teacher Comment: ' + comment + '\n- What I Noticed:\n  - Area: ' + rows[0].area + '\n    Comment: ' + rows[0].comment + '\n- Growth Tip: Reread each sentence and check the verb tense.', 'Birds gather nearby.');
                const item = parsed.categories.Grammar, before = JSON.stringify(item), detailed = { categories: { Grammar: item } };
                const feedback = buildStudentFeedbackForCategory('Grammar', item);
                check('feedback: parsed rows retained ' + name, equal(item.noticeRows, rows) && equal(feedback.noticeRows, rows));
                check('provider comment independent of evidence: ' + name, feedback.teacherComment === comment);
                check('notebook uses provider comment: ' + name, getNotebookCategoryPrintData('Grammar',item).teacherComment === comment);
                renderDetailedAssessment(detailed); renderTeacherAuditView({ detailed });
                const auditComment = [...containers[2].querySelectorAll('.teacher-audit-label')].find(el => el.textContent === 'Displayed Teacher Comment').nextElementSibling.textContent;
                const student = [...containers[0].querySelectorAll('.assessment-sub')].find(el => el.textContent.startsWith('Teacher Comment:'));
                check('native feedback and audit agree: ' + name, auditComment === comment && (comment ? student?.textContent === 'Teacher Comment: ' + comment : !student));
                check('no obsolete fallback label: ' + name, !containers[2].textContent.includes('Fallback evidence-based comment'));
                check('saved provider comment: ' + name, buildPortfolioDetailedFeedback({ detailed, categoryScores: { Grammar: 8 } }).categories.Grammar.teacherComment === comment);
                check('feedback: source score and rows unchanged ' + name, JSON.stringify(item) === before && item.score === 8);
            }
            check('feedback: analysis and pending state unchanged', JSON.stringify([latestAnalysisData, pendingPortfolioSync]) === state);
        } finally { containers.forEach((el, i) => { el.innerHTML = html[i]; }); }
    }
    function checkDiaryGenre() {
        const writing = document.getElementById('studentWriting'), select = document.getElementById('writingGenreSelect');
        const box = document.getElementById('genreReviewBox'), summary = document.getElementById('genreReviewSummary');
        const before = [writing.value, select.value, manualGenreOverrideValue, currentWritingGenreInfo];
        const change = value => { select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); };
        function expectGenre(name, genre, reference, source, entered) {
            const info = getWritingGenreInfoFromUi(writing.value), current = currentWritingGenreInfo;
            const observed = { genre: info.mainGenre, reference: info.safeReference, source: info.source, summary: summary.textContent,
                visible: box.classList.contains('active') && summary.getClientRects().length > 0 && getComputedStyle(summary).visibility === 'visible' };
            const label = source === 'manual' ? 'Teacher-selected' : 'Auto-detected';
            checks.push({ name: 'diary genre: native summary ' + name, passed: observed.genre === genre && observed.reference === reference && observed.source === source && current.mainGenre === genre && current.safeReference === reference && observed.visible && observed.summary.startsWith(label + ': ' + genre) && observed.summary.includes('Feedback will call it: ' + reference + '.'), observed });
            check('diary genre: prompt reference ' + name, buildWritingGenrePromptText(info).includes('Writing Type: ' + genre + '\n') && buildWritingGenrePromptText(info).includes('Safe reference word: ' + reference + '\n'));
            check('diary genre: writing preserved ' + name, writing.value === entered);
        }
        try {
            change('__auto__');
            for (const newline of ['\n', '\r\n']) for (const comma of ['', ',']) {
                const text = 'Dear Diary' + comma + newline + 'Today I learned that sharing helped me feel calm.';
                writing.value = text; const entered = writing.value;
                writing.dispatchEvent(new Event('input', { bubbles: true }));
                const name = (newline === '\n' ? 'LF' : 'CRLF') + (comma ? ' comma' : ' no comma');
                const detected = detectWritingGenreInfo(text);
                check('diary genre: direct detection ' + name, detected.mainGenre === 'Journal / Reflection' && detected.safeReference === 'reflection');
                expectGenre(name, 'Journal / Reflection', 'reflection', 'auto', entered);
            }
            const diary = writing.value;
            change('letter'); expectGenre('manual letter', 'Letter / Email', 'letter', 'manual', diary);
            change('__auto__'); expectGenre('return to automatic diary', 'Journal / Reflection', 'reflection', 'auto', diary);
            for (const [name, text, genre, reference] of [
                ['letter', 'Dear Maya,\nThank you for visiting our class.\nSincerely,\nSam', 'Letter / Email', 'letter'],
                ['letter with reflection words', 'Dear Maya,\nI feel happy that you visited our class.\nSincerely,\nSam', 'Letter / Email', 'letter'],
                ['diary-named recipient', 'Dear Diary Club,\nThank you for inviting our class.\nSincerely,\nSam', 'Letter / Email', 'letter'],
                ['unsaluted reflection', 'Today I learned that sharing helped me feel calm.', 'Journal / Reflection', 'reflection']
            ]) {
                writing.value = text; const entered = writing.value;
                writing.dispatchEvent(new Event('input', { bubbles: true }));
                expectGenre(name, genre, reference, 'auto', entered);
            }
        } finally {
            writing.value = before[0]; change(before[1]); writing.dispatchEvent(new Event('input', { bubbles: true }));
            manualGenreOverrideValue = before[2]; currentWritingGenreInfo = before[3];
        }
    }
    checkTabs(); checkMerge(); checkScoresAndGrammar(); checkGuide(); checkVisibility(); checkWordCountMeter(); checkFeedbackFields(); checkDiaryGenre();
    return checks;
}

(async () => {
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    try {
        const page = await browser.newPage(), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(() => {
            window.healthVisibilityHandlers = [];
            const add = document.addEventListener;
            document.addEventListener = function(type, handler, options) {
                if (type === 'visibilitychange') window.healthVisibilityHandlers.push(handler);
                return add.call(this, type, handler, options);
            };
        });
        await page.route('**/*', route => localAppRoute(route, root));
        await page.goto('http://127.0.0.1:8765', { waitUntil: 'load' });
        const checks = await page.evaluate(exerciseMainAppHealth);
        if (process.env.WFT_TEST_REPORT) fs.writeFileSync(process.env.WFT_TEST_REPORT, JSON.stringify({ root, checks, errors }, null, 2));
        assert.deepEqual(errors, []);
        assert.deepEqual(checks.filter(check => !check.passed), []);
        console.log('Main app health regressions passed: ' + checks.length + ' checks; external services intercepted.');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
