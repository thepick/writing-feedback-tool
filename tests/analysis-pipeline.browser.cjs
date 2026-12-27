const { chromium } = require('./support/previous-workspace');
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
// Frozen original orchestration at the accepted Stage 1 commit; all other code stays shipped.
const reference = fs.readFileSync(path.join(__dirname, 'fixtures/analysis-pipeline-baseline.js'), 'utf8').replace(/\r\n/g, '\n');
assert.equal(crypto.createHash('sha256').update(reference).digest('hex'), 'b7db67e08a7c289c78aa4080f3c61c18ea0c75dc466638a3f1e9b4f0b826df36');
const cases = [
    ...['insufficient', 'limited', 'typed', 'corrections', 'missing-detail', 'missing-quick', 'missing-both',
        'explicit-missing', 'malformed-detail', 'zero-detail', 'undefined-detail', 'absent-detail-score', 'unsafe-detail', 'guide', 'genre', 'no-student',
        'reassessment', 'save-failure', 'low-save-failure', 'ocr-single', 'ocr-multiple', 'ocr-cached',
        'photo-off', 'handwritten', 'mixed', 'typed-photo', 'unscorable-photo', 'missing-neatness', 'fallback-neatness',
        'native-retry', 'native-timeout'].map(mode => ({ mode })),
    ...[4, 5, 12].flatMap(grade => ['below-threshold', 'at-threshold', 'target-under', 'target-met', 'target-over', 'target-off'].map(mode => ({ mode, grade }))),
    ...[1, 2, 3, 4, 5].map(strictness => ({ mode: 'strictness', strictness })),
    ...['correction', 'rubric', 'neatness', 'detail', 'ocr'].flatMap(boundary => ['cancel', 'writing', 'policy'].map(action => ({ mode: 'held', boundary, action }))),
    { mode: 'held', boundary: 'detail', action: 'student' },
    { mode: 'held', boundary: 'neatness', action: 'images' },
    { mode: 'held', boundary: 'detail', action: 'source' },
    { mode: 'held', boundary: 'detail', action: 'supersede' },
    { mode: 'publish-policy' }
];

async function exercise(page, scenario) {
    return page.evaluate(async scenario => {
        function initializeEnvironment() {
            stopWftSyncPolling(); stopDriveAutoSync(); scheduleWftCloudSync = () => {};
            localStorage.clear(); sessionStorage.clear(); driveAccessToken = '';
            const NativeDate = Date;
            window.Date = class extends NativeDate {
                constructor(...args) { super(...(args.length ? args : ['2026-01-15T06:30:00.000Z'])); }
                static now() { return 1768458600000; }
            };
            let seed = 17;
            Math.random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
        }
        function installLogging() {
            window.alert = message => alerts.push(String(message));
            wftDebugError = (...args) => logs.push(args.map(v => v && v.message ? v.message : String(v)));
        }
        function buildSampleWriting() {
            const phrase = 'Yesterday we walked to the park and enjoyed the sunshine.';
            // Grade 12 starts at 150 words. Keep the over-target case inside the allowed range.
            let text = Array(scenario.grade === 12 && scenario.mode === 'target-over' ? 18 : 15).fill(phrase).join(' ');
            if (scenario.mode === 'insufficient' || scenario.mode === 'low-save-failure') text = 'My dog';
            if (scenario.mode === 'limited') text = 'We walked to the park and played with our friends. We felt happy.';
            if (scenario.mode.includes('threshold')) {
                const words = getGradeProfile().sampleStatusMinWords.scorable - (scenario.mode === 'below-threshold' ? 1 : 0);
                text = ['We walked home.', 'We played together.', 'We felt happy.', ...Array(words - 9).fill('sunshine')].join(' ') + '.';
            }
            return text;
        }
        function prepareWriting() {
            students = ['Synthetic', 'Other']; selectedStudent = 'Synthetic'; populateStudentDropdown(); el('studentSelect').value = 'Synthetic';
            el('classGradeLevelSelect').value = String(scenario.grade || 5); el('gradeLevelSelect').value = String(scenario.grade || 5);
            wftStudentGradeLevelOverride = false; el('grammarStrictness').value = String(scenario.strictness || 3);
            el('useWordCountTarget').checked = scenario.mode !== 'target-off'; el('targetWordCount').value = '175';
            const text = buildSampleWriting();
            if (scenario.mode === 'target-under') el('targetWordCount').value = '330';
            if (scenario.mode === 'target-met') el('targetWordCount').value = '150';
            if (scenario.mode === 'target-over') el('targetWordCount').value = scenario.grade === 12 ? '150' : '100';
            el('writingGenreSelect').value = scenario.mode === 'genre' ? 'opinion' : '__auto__';
            // Some UI options use display strings; choose a real manual genre option.
            if (scenario.mode === 'genre' && !el('writingGenreSelect').value) el('writingGenreSelect').value = [...el('writingGenreSelect').options].find(o => o.value !== '__auto__').value;
            el('studentWriting').value = '  ' + text + '\n';
            return text;
        }
        function prepareImages() {
            const canvas = document.createElement('canvas'); canvas.width = canvas.height = 2;
            canvas.getContext('2d').fillRect(0, 0, 2, 2);
            const image = canvas.toDataURL('image/png');
            const photoModes = ['handwritten', 'mixed', 'typed-photo', 'unscorable-photo', 'missing-neatness', 'fallback-neatness', 'photo-off'];
            const hasPhoto = photoModes.includes(scenario.mode) || scenario.mode.startsWith('ocr-') || ['neatness', 'ocr'].includes(scenario.boundary);
            selectedImages = hasPhoto ? [{ name: 'cropped.png', dataUrl: image, originalDataUrl: 'data:image/png;base64,original', extractedText: scenario.mode === 'ocr-cached' ? text : '' }] : [];
            if (scenario.mode === 'ocr-multiple') selectedImages.push({ name: 'second.png', dataUrl: image, extractedText: '' });
            syncSelectedImageState(); el('assessScriptQuality').checked = hasPhoto && !scenario.mode.startsWith('ocr-') && scenario.mode !== 'photo-off' && scenario.boundary !== 'ocr';
            saveSettingsToLocalStorage(); el('apiKeyInput').value = 'synthetic-parity-key'; saveWftApiKeyFromForm();
            if (scenario.mode.startsWith('ocr-') || scenario.boundary === 'ocr') el('studentWriting').value = '';
        }
        function prepareOwnership() {
            if (scenario.mode === 'no-student') { selectedStudent = null; el('studentSelect').value = ''; }
            if (scenario.mode === 'reassessment' || scenario.action === 'source') activePortfolioReassessmentSource = { sourceStudentName: 'Synthetic', sourceSessionId: 'old' };
            const previousPending = { studentName: 'Synthetic', signature: 'earlier', sessionData: { id: 'earlier', originalText: 'Earlier writing.', images: [] } };
            pendingPortfolioSync = previousPending; persistPendingPortfolioSync();
        }
        function neatnessResponse() {
            const source = scenario.mode === 'typed-photo' ? 'TYPED_OR_PRINTED' : scenario.mode === 'unscorable-photo' ? 'NOT_SCORABLE' : scenario.mode === 'mixed' ? 'MIXED' : 'HANDWRITTEN';
            const missing = ['missing-neatness', 'fallback-neatness'].includes(scenario.mode);
            return '**Source Type:** ' + source + '\n**Source Type Reason:** Synthetic source evidence.\n'
                + criteria.map((label, i) => '- ' + label + ': ' + (missing && i === 1 ? 'Missing' : 4) + '/5').join('\n')
                + '\n- Neatness: ' + (scenario.mode === 'missing-neatness' ? 'Missing' : 8) + '/10 - Visible synthetic letters.\n**Neatness Growth Tip:** Leave clearer spaces.';
        }
        function detailedResponse() {
            if (['missing-detail', 'missing-both'].includes(scenario.mode)) return '## Grow Goal Selection\n**Your Writing Strength:** Clear events.';
            let detail = labels.map(label => '**' + label + ':** ' + (scenario.mode === 'explicit-missing' ? 'Missing' : scenario.mode === 'malformed-detail' ? '7.5' : '8/10')
                + '\n- Teacher Comment: ' + (scenario.mode === 'unsafe-detail' ? malicious : 'The events are clear.')
                + '\n- What I Noticed:\n  - Area: Details\n    Comment: ' + (scenario.mode === 'unsafe-detail' ? malicious : 'The writing names a park.')
                + '\n- Growth Tip: ' + (scenario.mode === 'typed' && label === '5. Flow' ? 'Split after `park`.' : 'Add one clear detail.')).join('\n')
                + '\n## Grow Goal Selection\n**Your Writing Strength:** Clear events.\n**Your Grow Goal:** Add details.\n**Try This Next Time:** Add an example.\n**Keep Writing!** Keep sharing your ideas.';
            if (scenario.mode === 'guide') detail += '\n## Notebook Guide Candidate JSON\n```json\n' + JSON.stringify({ candidates: [{ area: 'Organization', skill: 'Use paragraphs', page1Connection: 'Organization', originalQuote: text.slice(0, 120), nextTimeExample: text.slice(0, 60) + '\n\n' + text.slice(60, 120), whyThisWorks: 'The paragraph separates events.' }] }) + '\n```';
            return detail;
        }
        async function respond(kind, model, prompt, payloadImage) {
            requests.push({ kind, model, prompt, image: payloadImage || null });
            if (scenario.mode === 'held' && scenario.boundary === kind) { enter(); await hold; }
            if (kind === 'ocr') return text;
            if (kind === 'neatness') return neatnessResponse();
            // Each photo contributes a full page. Returning just the first page would be a truncated correction.
            if (kind === 'correction' && scenario.mode === 'ocr-multiple') return '# Corrected Story\n' + text + '\n\n' + text;
            if (kind === 'correction') return '# Corrected Story\n' + (['corrections', 'strictness'].includes(scenario.mode) ? text.replace('walked', '**went**') : text);
            if (kind === 'rubric') return ['missing-quick', 'missing-both'].includes(scenario.mode) ? 'No assessment available.' : '**Quick Rubric:**\n' + core.map(key => '- ' + key + ': ' + (scenario.mode==='explicit-missing' && key!=='Grammar' ? 'Missing':'8/10') + ' - Add one clear detail.').join('\n');
            return detailedResponse();
        }
        function installScoreParser() {
            if (['zero-detail', 'undefined-detail', 'absent-detail-score'].includes(scenario.mode)) {
                const nativeParser = parseDetailedAssessment;
                parseDetailedAssessment = (...args) => {
                    const d = nativeParser(...args);
                    if (scenario.mode === 'zero-detail') d.categories.Flow.score = 0;
                    else if (scenario.mode === 'undefined-detail') d.categories['Word Choice'].score = undefined;
                    else delete d.categories['Word Choice'].score;
                    return d;
                };
            }
        }
        function installCaptureHooks() {
            captureCurrentWritingContext = () => { const value = captureInput(); if (!capturedInput) capturedInput = value; return value; };
            captureAssessmentPolicy = () => { const value = capturePolicy(); if (!capturedPolicy) capturedPolicy = value; return value; };
            const nativeSave = saveCurrentSessionToPortfolio;
            saveCurrentSessionToPortfolio = data => { effects.push({ kind: 'prepare', debug: el('debugRaw').textContent, report: el('detailedAssessment').innerHTML }); return nativeSave(data); };
        }
        function installFailureModes() {
            if (['save-failure', 'low-save-failure'].includes(scenario.mode)) {
                const nativeSet = Storage.prototype.setItem;
                Storage.prototype.setItem = function(key, value) { if (key === PENDING_PORTFOLIO_SYNC_KEY) throw Error('Synthetic pending storage failure'); return nativeSet.call(this, key, value); };
            }
            if (scenario.mode === 'publish-policy') {
                const applyEligibility = applyEligibilityToDetailed;
                applyEligibilityToDetailed = (...args) => { el('grammarStrictness').value = '5'; return applyEligibility(...args); };
            }
        }
        function installNativeTransport() {
            if (scenario.mode.startsWith('native-')) {
                // Restore the real wrappers for timeout/retry integration; only transport is synthetic.
                callOpenRouter = window.nativeParityTextRequest; callOpenRouterImage = window.nativeParityImageRequest;
                sleepMs = async () => {};
                let attempted = false;
                const nativeTimeout = window.setTimeout;
                window.setTimeout = (fn, ms, ...args) => nativeTimeout(fn, ms === 90000 && !attempted ? 0 : ms, ...args);
                fetch = async (url, options) => {
                    if (url !== 'https://openrouter.ai/api/v1/chat/completions') throw Error('Unexpected external transport');
                    const body = JSON.parse(options.body), prompt = body.messages[0].content;
                    if (!attempted) {
                        attempted = true; requests.push({ kind: scenario.mode, model: body.model, prompt });
                        if (scenario.mode === 'native-timeout') return { ok: true, status: 200, text: () => new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(Object.assign(Error('Synthetic body abort'), { name: 'AbortError' })), { once: true })) };
                        return { ok: false, status: 503, text: async () => JSON.stringify({ error: { message: 'Synthetic busy' } }) };
                    }
                    return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: await respond(['correction', 'rubric', 'detail'][step++], body.model, prompt) } }] }) };
                };
            }
        }
        function applyHeldChange() {
            if (scenario.action === 'cancel') requestStopAnalysis();
            if (scenario.action === 'writing') el('studentWriting').value = 'Newer writing must survive.';
            if (scenario.action === 'policy') el('grammarStrictness').value = '5';
            if (scenario.action === 'student') { selectedStudent = 'Other'; el('studentSelect').value = 'Other'; }
            if (scenario.action === 'images') { selectedImages = []; syncSelectedImageState(); }
            if (scenario.action === 'source') activePortfolioReassessmentSource = { sourceStudentName: 'Synthetic', sourceSessionId: 'new-source' };
            if (scenario.action === 'supersede') { activeAnalysisContext = { input: captureInput(), policy: capturePolicy(), cancelled: false }; analysisAbortController = new AbortController(); }
            release();
        }
        function serialize(value) { return JSON.parse(JSON.stringify(value, (key, item) => item === undefined ? '[undefined]' : typeof item === 'number' && !Number.isFinite(item) ? String(item) : item)); }
        function addSavedOutput(output, data, pending) {
            if (data && !['save-failure', 'low-save-failure', 'no-student'].includes(scenario.mode)) {
                output.committed = commitPendingPortfolioSync();
                const saved = getPortfolioData().Synthetic?.sessions?.find(s => s.id === pending?.sessionData?.id);
                output.saved = serialize(saved); output.portfolioBytes = localStorage.getItem('wft_portfolio');
                if (saved) { output.reconstructedNotebook = buildNotebookPrintHtmlFromPortfolioSession('Synthetic', saved); output.exported = buildStudentPortfolioHtml('Synthetic', { sessions: [saved] }, 'Synthetic'); }
            }
        }
        function collectOutput() {
            const data = latestAnalysisData, pending = getPendingPortfolioSync();
            const output = { data: serialize(data), pending: serialize(pending), pendingBytes: localStorage.getItem(PENDING_PORTFOLIO_SYNC_KEY),
                keyOrder: { data: Object.keys(data || {}), scores: Object.keys(data?.categoryScores || {}), quick: Object.keys(data?.quickRubric || {}), detailed: Object.keys(data?.detailed || {}), categories: Object.keys(data?.detailed?.categories || {}) },
                inputIdentity: !data || data.inputContext === capturedInput, policyIdentity: !data || data.assessmentPolicy === capturedPolicy,
                pendingRetained: localStorage.getItem(PENDING_PORTFOLIO_SYNC_KEY) === pendingBefore,
                requests, effects, alerts, logs, writing: el('studentWriting').value, source: activePortfolioReassessmentSource,
                ui: Object.fromEntries(['overallScore', 'overallScoreNote', 'gradeLevelResultNote', 'sampleStatusLine', 'correctedStory', 'detailedAssessment', 'growGoalBox', 'teacherAuditView', 'step1Raw', 'step3Raw', 'grammarCalc', 'debugRaw', 'ocrStatus'].map(id => [id, el(id).innerHTML])),
                busy: isAnalyzing, cancel: cancelAnalysis, active: !!activeAnalysisContext, controller: !!analysisAbortController,
                buttons: ['analyzeBtn', 'stopAnalysisBtn', 'extractTextBtn'].map(id => ({ id, text: el(id).textContent, disabled: el(id).disabled, loading: el(id).classList.contains('is-loading'), aria: el(id).getAttribute('aria-busy') })),
                unsafeExecuted: !!window.injected };
            addSavedOutput(output, data, pending);
            return output;
        }
        initializeEnvironment();
        const el = id => document.getElementById(id), alerts = [], logs = [], requests = [], effects = [];
        installLogging();
        const text = prepareWriting();
        prepareImages(); prepareOwnership();
        const pendingBefore = localStorage.getItem(PENDING_PORTFOLIO_SYNC_KEY);
        const core = CATEGORY_KEYS.slice(), labels = ['1. Clear Ideas & Details', '2. Grammar', '3. Word Choice', '4. Organization', '5. Flow', '6. Spelling & Punctuation'];
        const criteria = ['Letter Formation', 'Spacing', 'Staying on the Line', 'Size Consistency', 'Pen Control and Marks', 'Page Layout and Paragraphs'];
        const malicious = '<img src=x onerror="window.injected=true">';
        let step = 0, enter, release;
        const started = new Promise(resolve => { enter = resolve; }), hold = new Promise(resolve => { release = resolve; });
        callOpenRouter = (model, prompt) => respond(['correction', 'rubric', 'detail'][step++], model, prompt);
        callOpenRouterImage = (model, prompt, imageUrl) => respond(prompt.startsWith('Transcribe') ? 'ocr' : 'neatness', model, prompt, imageUrl);
        installScoreParser();
        let capturedInput, capturedPolicy;
        const captureInput = captureCurrentWritingContext, capturePolicy = captureAssessmentPolicy;
        installCaptureHooks(); installFailureModes(); installNativeTransport();
        const run = analyzeWriting();
        if (scenario.mode === 'held') {
            await Promise.race([started, new Promise((resolve, reject) => setTimeout(() => reject(Error('Held boundary not reached')), 5000))]);
            applyHeldChange();
        }
        await run;
        return collectOutput();
    }, scenario);
}

const failedReplies = ['missing-detail', 'missing-quick', 'missing-both', 'malformed-detail', 'native-timeout', 'native-retry'];

function assertScoringResult(result, scenario) {
    if (!result.data && failedReplies.includes(scenario.mode)) {
        assert.equal(result.pendingRetained, true);
        assert.deepEqual(result.effects, []);
        assert.match(result.ui.debugRaw, /Retry this step/);
        assert.equal(result.requests.length, scenario.mode.startsWith('native-') ? 1 :
            ['missing-quick','missing-both'].includes(scenario.mode) ? 2 : 3);
        return;
    }
    if (['insufficient', 'limited', 'low-save-failure'].includes(scenario.mode)) { assert.equal(result.requests.length, 0); assert.equal(result.data.overall, null); assert.equal(Object.hasOwn(result.data, 'grammarAudit'), false); }
    if (result.data?.assessment && ['zero-detail','undefined-detail','absent-detail-score'].includes(scenario.mode)) {
        assert.equal(result.data.categoryScores.Flow,4);
        assert.equal(result.data.categoryScores['Word Choice'],8);
        return;
    }
    if (scenario.mode === 'zero-detail') assert.equal(result.data.categoryScores.Flow, 0);
    if (scenario.mode === 'undefined-detail') { assert.equal(result.data.detailed.categories['Word Choice'].score, '[undefined]'); assert.equal(Object.hasOwn(result.data.detailed.categories['Word Choice'], 'score'), true); }
    if (scenario.mode === 'absent-detail-score') assert.equal(Object.hasOwn(result.data.detailed.categories['Word Choice'], 'score'), false);
    if (scenario.mode === 'explicit-missing') assert.equal(result.data.categoryScores['Word Choice'], null);
    if (['typed-photo', 'unscorable-photo', 'missing-neatness'].includes(scenario.mode)) assert.equal(result.data.categoryScores.Neatness, null);
    if (scenario.mode === 'fallback-neatness') assert.equal(result.data.categoryScores.Neatness, null);
}

function assertScenarioResult(result, errors, scenario) {
    assert.deepEqual(errors, [], JSON.stringify(scenario));
    assert.equal(result.inputIdentity, true); assert.equal(result.policyIdentity, true); assert.equal(result.unsafeExecuted, false);
    assert.equal(result.busy, scenario.action === 'supersede');
    if (scenario.mode === 'held' || scenario.mode === 'publish-policy') assert.equal(result.pendingRetained, true);
    if (scenario.mode !== 'native-timeout' && scenario.mode !== 'native-retry') assertScoringResult(result, scenario);
    if (scenario.mode === 'reassessment') { assert.equal(result.pending.replaceSource.sourceSessionId, 'old'); assert.equal(result.data.inputContext.reassessmentSource, null); }
}

async function checkSavedFlow(page, result) {
    assert.match(result.ui.step3Raw, /Split after `park`\./, 'Keep provider wording in diagnostics');
    const tip = result.saved.detailedFeedback.categories.Flow.growthTip;
    assert.match(tip, /^Split after .*park/i);
    assert.doesNotMatch(tip, /`/);
    assert.equal(result.saved.originalText, result.writing);
    const resultFlow = page.locator('#detailedAssessment .assessment-item').filter({ hasText: '5. Flow' });
    assert.equal(await resultFlow.locator('.assessment-sub').last().textContent(), 'Growth Tip: ' + tip);
    for (const html of [result.saved.notebookPrintHtml, result.reconstructedNotebook]) {
        const printed = await page.evaluate(html => {
            const template = document.createElement('template');
            template.innerHTML = html;
            const flow = [...template.content.querySelectorAll('.category')].find(c => c.querySelector('.category-name').textContent === 'Flow');
            return flow.querySelector('.tip-block').textContent;
        }, html);
        assert.equal(printed, 'Tip: ' + tip);
    }
    await page.reload({ waitUntil: 'load' });
    await page.evaluate(id => openPortfolioDetailedFeedback('Synthetic', id), result.saved.id);
    const flow = page.locator('.portfolio-feedback-category').filter({ has: page.locator('summary', { hasText: 'Flow' }) });
    assert.equal(await flow.locator('.portfolio-feedback-text').last().textContent(), tip);
    assert.deepEqual(await page.evaluate(id => findPortfolioSession('Synthetic', id).detailedFeedback, result.saved.id), result.saved.detailedFeedback);
}

async function runSide(browser, scenario, side) {
    const context = await browser.newContext(), page = await context.newPage(), errors = [], external = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin !== 'http://127.0.0.1:8765') { external.push(url.origin); return route.abort(); }
        const file = path.join(root, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname));
        return route.fulfill(fs.existsSync(file) ? { contentType: file.endsWith('.js') ? 'application/javascript' : 'text/html', body: fs.readFileSync(file) } : { status: 404, body: '' });
    });
    try {
        await page.goto('http://127.0.0.1:8765', { waitUntil: 'domcontentloaded' });
        await page.evaluate(() => { window.nativeParityTextRequest = callOpenRouter; window.nativeParityImageRequest = callOpenRouterImage; });
        if (side === 'original') await page.evaluate(source => {
            window.showTeacherReview = () => {}; // Old orchestration opened Debug for failures.
            // Only the frozen harness still counts provider spans and reads live strictness.
            window.countBoldedSegments = text => (text.match(/\*\*[^*\n]+\*\*/g) || []).length;
            const density = grammarDensityBand;
            window.grammarDensityBand = (value, profile) => density(value, profile, getGrammarStrictness());
            // The frozen version still calls retired prose helpers. Only its scoring and orchestration are reference behavior.
            window.buildComputedFlowTip = window.softFallback = () => '';
            window.buildNotebookGuidePriorities = () => [];
            window.sanitizeGenreReferenceInFeedback = value => value;
            window.buildGrammarPatternNotes = window.buildFlowPatternNotes = () => undefined;
            window.buildFlowPatternSummary = () => '';
            window.polishFeedback = (quick, detail) => {
                if (quick.Neatness) detail.categories.Neatness = buildPendingNeatnessDetail({quickRubric:quick.Neatness});
            };
            window.eval(source);
        }, reference);
        const result = await exercise(page, scenario);
        if (side === 'refactored' && scenario.mode === 'typed') await checkSavedFlow(page, result);
        if (side === 'refactored' && failedReplies.includes(scenario.mode)) {
            assert.equal(result.data, null);
            assertScoringResult(result, scenario);
        }
        assertScenarioResult(result, errors, scenario);
        return result;
    } finally { await context.close(); }
}

(async () => {
    const browser = await chromium.launch({ channel: 'msedge', headless: true }), outcomes = [];
    try {
        for (const scenario of cases) {
            const observed = [];
            for (const side of ['original', 'refactored']) {
                observed.push(await runSide(browser, scenario, side));
            }
            // Keep the frozen reference intact. Verify intentional presentation changes separately.
            const [old, current] = structuredClone(observed);
            if (current.data?.detailed && current.ui.step3Raw.includes('Keep sharing your ideas.')) {
                const note = current.data.detailed.keepWriting;
                assert.equal(note, 'Keep sharing your ideas.');
                assert.ok(current.ui.growGoalBox.includes(note));
                if (current.saved && typeof current.saved === 'object') {
                    assert.equal(current.saved.feedbackSummary.closing, note);
                    assert.equal(current.saved.detailedFeedback.growGoal.closing, note);
                    assert.ok(current.saved.notebookPrintHtml.includes(note));
                    assert.ok(current.reconstructedNotebook.includes(note));
                }
            }
            // Compare all existing fields after verifying the new persisted audit record.
            const audit = current.data?.assessment;
            if (current.data) {
                assert.equal(audit.version, 1);
                // The original orchestration trimmed the source before parsing. Verify
                // the real offsets, then compare its diagnostic text in trimmed coordinates.
                const raw = current.data.inputContext.writingText;
                const offset = raw.length - raw.trimStart().length;
                for (const e of audit.edits) assert.equal(raw.slice(e.from,e.to),e.before);
                if (offset) current.ui.debugRaw = current.ui.debugRaw.replace(/"(from|to)": (\d+)/g,
                    (_,name,value)=>'"'+name+'": '+(Number(value)-offset));
                assert.equal(audit.overall, current.data.overall);
                assert.deepEqual(audit.categories, current.data.categoryScores);
                // The old audit lacks the original, pre-adjustment rubric levels.
                const levels = Object.values(audit.basis).filter(b=>b.source==='quick');
                const levelRows = /<tr><td>Original rubric level<\/td><td>(\d+)\/10 · [^<]+<\/td><\/tr>/g;
                assert.deepEqual([...current.ui.teacherAuditView.matchAll(levelRows)].map(m=>Number(m[1])),levels.map(b=>b.score));
                current.ui.teacherAuditView=current.ui.teacherAuditView.replace(levelRows,'');
                delete current.data.assessment;
                current.keyOrder.data = current.keyOrder.data.filter(k=>k!=='assessment');
                for (const session of [current.saved,current.pending?.sessionData]) {
                    if (!session?.assessment) continue;
                    assert.deepEqual(session.assessment, audit);
                    delete session.assessment;
                }
                for (const key of ['pendingBytes','portfolioBytes']) {
                    if (!current[key]) continue;
                    current[key] = JSON.stringify(JSON.parse(current[key],(key,v)=>key==='assessment'?undefined:v));
                }
                if (current.reconstructedNotebook && old.reconstructedNotebook && audit.status !== 'practice') {
                    // Compare the new evidence grid with the actual saved feedback rather than legacy placeholders.
                    const grid = /<div class="assessment-grid">[\s\S]*?(?=<\/div><div class="page auto-fit-page">)/;
                    const section=current.reconstructedNotebook.match(grid)?.[0];
                    assert(section && !section.includes('before printable notebook snapshots'));
                    if (Object.values(current.saved.detailedFeedback.categories).some(t => t.teacherComment)) assert(section.includes('Teacher Comment:'));
                    assert(!section.includes('What I noticed:'));
                    assert(!old.reconstructedNotebook.includes('before printable notebook snapshots'));
                    current.reconstructedNotebook=current.reconstructedNotebook.replace(grid,'');
                    old.reconstructedNotebook=old.reconstructedNotebook.replace(grid,'');
                }
                if (current.reconstructedNotebook && old.reconstructedNotebook && current.saved.targetWords > 0 && audit.status !== 'practice') {
                    const words = current.saved.actualWords;
                    current.reconstructedNotebook = current.reconstructedNotebook.replace(
                        '>' + words + ' / ' + current.saved.targetWords + '<', '>' + words + ' words<');
                }
            }
            if (current.data?.grammarAudit) {
                current.ui.debugRaw = current.ui.debugRaw.replace(/Grammar correction groups: (\d+)/,'Errors found: $1 bolded correction segments');
                const formula = current.data.grammarAudit.weightedCalculation?.replaceAll('&', '&amp;');
                assert.ok(formula && current.ui.debugRaw.includes(formula));
                assert.ok(current.ui.grammarCalc.includes(formula));
                delete current.data.grammarAudit.weightedCalculation;
                current.ui.debugRaw = current.ui.debugRaw.replace(formula, '10 = 100, 9 = 90, 8 = 80, 7 = 70, 6 = 60, 5 = 50, 4 = 40, then average only scored categories and round.');
                current.ui.grammarCalc = current.ui.grammarCalc.replace(formula, 'Divide the sum of weighted scores by the sum of included weights.');
            }
            // Reference calls the retired grammar and flow annotation helpers, which supplied no model text.
            for (const key of ['Grammar','Flow']) {
                const item = old.data?.detailed?.categories[key];
                if (item?.patternNotes === '[undefined]') delete item.patternNotes;
            }
            if (old.alerts.length && /Writing changed|Assessment settings changed/.test(old.alerts[0])) {
                assert.equal(current.ui.debugRaw, old.alerts[0]);
                old.alerts.shift();
            }
            // The feedback prompt must carry final marks, including local adjustments.
            const snapshot = /Quick Rubric Snapshot:\n([\s\S]*?)\nSentence-length pattern:/;
            for (const [i,req] of current.requests.entries()) {
                if (!snapshot.test(req.prompt) || !old.requests[i]) continue;
                if (current.data) {
                    const lines = req.prompt.match(snapshot)[1].split('\n');
                    assert.equal(lines.length,6);
                    for (const line of lines) {
                        const key=line.split(':')[0], mark=current.data.categoryScores[key];
                        assert.ok(line.startsWith(key+': '+(mark==null?'Missing':mark+'/10')),line);
                        if (key==='Grammar' && mark!=null) assert.ok(line.includes(current.data.detailed.categories.Grammar.scoreBasis));
                        if (key==='Ideas & Details' && mark!=null) assert.match(line,/clear point with developed support/);
                    }
                }
                req.prompt = req.prompt.replace(snapshot,old.requests[i].prompt.match(snapshot)[0]);
            }
            if (['zero-detail','undefined-detail','absent-detail-score'].includes(scenario.mode)) {
                assert.deepEqual(current.data.categoryScores,current.saved.categoryScores);
                assert.deepEqual(current.requests,old.requests);
            } else if (failedReplies.includes(scenario.mode)) {
                assert.equal(current.data, null);
                assert.equal(current.writing, old.writing);
                assert.deepEqual(current.buttons, old.buttons);
                assert.equal(current.active, false);
            } else if (scenario.mode === 'explicit-missing') {
                assert.equal(current.data.overall, null);
                assert.equal(current.saved.overall, null);
                assert.equal(current.ui.overallScore, 'Partial feedback');
                assert.deepEqual(current.data.categoryScores, old.data.categoryScores);
                assert.deepEqual(current.requests, old.requests);
            } else assert.deepEqual(current, old, 'Unexpected change outside the reviewed assessment cases: ' + JSON.stringify(scenario));
            outcomes.push({ scenario, passed: true, original: observed[0], refactored: observed[1] });
            console.log('PASS ' + JSON.stringify(scenario));
        }
    } finally {
        await browser.close();
        if (process.env.WFT_ANALYSIS_REPORT) fs.writeFileSync(process.env.WFT_ANALYSIS_REPORT, JSON.stringify({ root, referenceSHA256: crypto.createHash('sha256').update(reference).digest('hex'), count: outcomes.length, expected: cases.length, cases: outcomes }, null, 2));
    }
    assert.equal(outcomes.length, cases.length);
    console.log('Analysis pipeline native parity passed: ' + cases.length + ' scenarios; preservation and new incomplete-assessment expectations verified. External services intercepted.');
})().catch(error => { console.error(error); process.exitCode = 1; });
