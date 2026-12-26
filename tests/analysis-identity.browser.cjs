const { chromium } = require('./support/previous-workspace');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = process.env.WFT_TEST_ROOT || path.resolve(__dirname, '..');
const localAppRoute = require('./support/local-app-route');

async function evaluateAnalysisIdentity(scenario) {
    scheduleWftCloudSync = () => {};
    stopWftSyncPolling();
    const alerts = [];
    window.alert = text => alerts.push(text);
    const text = 'Yesterday I went to the park with my family and we played near the big trees. My sister brought a red ball and we took turns throwing it to each other. After a while we sat down on a blanket and ate the lunch that my mother had packed. Then we walked around the pond and watched the ducks swimming in the water. I felt happy because we had spent a wonderful day together.';
    const writing = document.getElementById('studentWriting');
    const select = document.getElementById('studentSelect');
    students = ['Alice', 'Bob']; selectedStudent = 'Alice';
    populateStudentDropdown(); select.value = 'Alice';
    writing.value = text;
    const photo = name => ({ name, dataUrl: 'data:image/png;base64,' + name });
    selectedImages = []; syncSelectedImageState();
    const keep = { studentName: 'Alice', signature: 'keep', sessionData: {
        id: 'keep', originalText: 'Earlier valid writing.', correctedMarkup: 'Earlier valid writing.', images: [] } };
    pendingPortfolioSync = keep; persistPendingPortfolioSync();
    const retained = JSON.stringify(getPendingPortfolioSync());
    const core = ['Ideas & Details', 'Grammar', 'Word Choice', 'Organization', 'Flow', 'Spelling & Punctuation'];
    const labels = ['1. Clear Ideas & Details', '2. Grammar', '3. Word Choice', '4. Organization', '5. Flow', '6. Spelling & Punctuation'];
    const responses = ['# Corrected Story\n' + text,
        '**Quick Rubric:**\n' + core.map(key => '- ' + key + ': 8/10 - Add one clear detail.').join('\n'),
        labels.map(label => '**' + label + ':** 8/10\n- Evidence: Your ideas are clear.\n- Growth Tip: Add one clear detail.').join('\n')];
    const gate = () => {
        let enter, release;
        const started = new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('Expected simulated request was not reached')), 5000);
            enter = () => { clearTimeout(timeout); resolve(); };
        });
        const waiting = new Promise(resolve => { release = resolve; });
        return { enter, release, started, waiting };
    };
    const changeStudent = name => { select.value = name; select.dispatchEvent(new Event('change')); };
    const state = () => ({ writing: writing.value, corrected: latestAnalysisData && latestAnalysisData.correctedStory,
        pending: getPendingPortfolioSync(), retained: JSON.stringify(getPendingPortfolioSync()) ===
            (scenario === 'reset' ? JSON.stringify({...JSON.parse(retained), detached:true}) : retained),
        analyzing: isAnalyzing, alerts });
    let calls = 0;
    callOpenRouter = async () => responses[calls++];

    async function runStaleResultCase() {
        writing.value = 'Alice has a dog.';
        clearPendingPortfolioSync();
        await analyzeWriting();
        const data = latestAnalysisData;
        const first = getPendingPortfolioSync();
        const committed = commitPendingPortfolioSync();
        if (scenario !== 'stale-writing') changeStudent('Bob');
        writing.value = 'Bob writes about a fish.';
        writing.dispatchEvent(new Event('input'));
        const prepared = scenario === 'stale-helper' ? (saveCurrentSessionToPortfolio(data), !!getPendingPortfolioSync())
            : prepareCurrentAnalysisForPortfolioSync();
        const printable = fillNotebookSummary();
        return { ...state(), first, committed, prepared, printable, portfolio: getPortfolioData() };
    }
    async function runConsecutiveResultsCase() {
        writing.value = 'Alice has a dog.'; await analyzeWriting();
        writing.value = 'Alice has a cat.'; await analyzeWriting();
        return state();
    }
    async function runImagePreparationCase() {
        const wait = gate();
        activePortfolioReassessmentSource = { sourceStudentName: 'Alice', sourceSessionId: 'old' };
        getPortfolioImageDataUrlForReassessment = async () => { wait.enter(); await wait.waiting; return photo('Alice').dataUrl; };
        optimizeImageForOcr = async () => { wait.enter(); await wait.waiting; return photo('Alice').dataUrl; };
        const running = scenario === 'image-preparation' ? handleSelectedImages([{ name: 'Alice', type: 'image/png' }])
            : restorePortfolioSessionImagesForReassessment({ images: [photo('Alice')] });
        await wait.started;
        changeStudent('Bob'); writing.value = 'Bob writes about a fish.';
        selectedImages = [photo('Bob')]; syncSelectedImageState();
        wait.release(); await running;
        return { ...state(), image: selectedImages[0].name, imageCount: selectedImages.length };
    }
    async function runReassessmentCase() {
        activePortfolioReassessmentSource = { sourceStudentName: 'Alice', sourceSessionId: 'old' };
        changeStudent(scenario === 'no-student' ? '' : scenario === 'reassessment-unchanged' ? 'Alice' : 'Bob');
        writing.value = 'Bob writes about a fish.';
        await analyzeWriting();
        return state();
    }
    async function runClassResetRestartCase() {
        const old = gate();
        let requests = 0;
        localStorage.setItem('wft_settings', JSON.stringify({ apiKey: 'fake-test-key' }));
        fetch = async () => {
            requests++;
            return { ok: true, status: 200, text: async () => {
                if (requests === 1) {
                    old.enter(); await old.waiting;
                    throw Object.assign(new Error('Aborted old body'), { name: 'AbortError' });
                }
                return JSON.stringify({ choices: [{ message: { content: responses[0] } }] });
            } };
        };
        callOpenRouter = (model, prompt) => requestOpenRouterWithFallback(model, () => ({ model, messages: [{ role: 'user', content: prompt }] }));
        sleepMs = async () => {};
        const older = analyzeWriting();
        await old.started;
        wftConfirm = async () => true; flushWftCloudSyncNow = () => {};
        await resetCurrentClassData();
        requestStopAnalysis();
        const stopped = analysisAbortController.signal.aborted;
        old.release(); await older;
        const resetKept = students.length === 0 && selectedStudent === '' && getPendingPortfolioSync().detached === true;
        await resolvePreviousReport(false); // A teacher must release the previous class's report first.
        // Reset retired both names. Restart through an actual new enrollment.
        if (select.querySelector('option[value="Bob"]')) throw Error('Retired student still selectable');
        if (addStudent('Bob') !== 'Bob') throw Error('Could not enroll the new Bob');
        changeStudent('Bob');
        writing.value = text;
        const newer = gate(); calls = 0;
        callOpenRouter = async () => { const response = responses[calls++]; if (calls === 1) { newer.enter(); await newer.waiting; } return response; };
        const running = analyzeWriting(); await newer.started;
        const controller = analysisAbortController;
        const protectedNewRun = isAnalyzing && analysisAbortController === controller && !controller.signal.aborted;
        newer.release(); await running;
        return { ...state(), requests, protectedNewRun, stopped, resetKept };
    }
    async function runCancelledOcrRetryCase() {
        const wait = gate();
        const transcription = 'Alice has a dog.';
        writing.value = '';
        selectedImages = [photo('page-one'), photo('page-two')];
        syncSelectedImageState(); updateSelectedImagePreview();
        document.getElementById('apiKeyInput').value = 'synthetic-ocr-key'; saveWftApiKeyFromForm();
        let requests = 0;
        fetch = async (url, options) => {
            if (url !== 'https://openrouter.ai/api/v1/chat/completions') throw new Error('Unexpected external request');
            requests++;
            return { ok: true, status: 200, text: requests !== 2
                ? async () => JSON.stringify({ choices: [{ message: { content: transcription } }] })
                : () => new Promise((resolve, reject) => {
                    options.signal.addEventListener('abort', () => reject(new DOMException('Synthetic stopped OCR', 'AbortError')), { once: true });
                    wait.enter();
                }) };
        };
        document.getElementById('extractTextBtn').click();
        const running = selectedImageExtractionPromise.catch(() => {});
        await wait.started;
        document.getElementById('stopAnalysisBtn').click();
        await running;
        const stoppedWithoutInsertion = !isAnalyzing && writing.value === '' && selectedImages[0].extractedText === transcription;
        document.querySelector('.ocr-preview-remove[data-index="1"]').click();
        document.getElementById('extractTextBtn').click();
        await selectedImageExtractionPromise;
        const retryWriting = writing.value;
        const retryPromiseCleared = selectedImageExtractionPromise === null;
        document.getElementById('clearTextBtn').click();
        document.getElementById('extractTextBtn').click();
        await selectedImageExtractionPromise;
        return { ...state(), requests, stoppedWithoutInsertion, transcription, retryWriting,
            retryPromiseCleared, finalPromiseCleared: selectedImageExtractionPromise === null,
            status: document.getElementById('ocrStatus').textContent,
            extractBusy: document.getElementById('extractTextBtn').hasAttribute('aria-busy') };
    }
    function startOcrRequest(wait) {
        writing.value = ''; selectedImages = [photo('Alice')]; syncSelectedImageState();
        localStorage.setItem('wft_settings', JSON.stringify({ apiKey: 'fake-test-key' }));
        if (scenario === 'automatic-student') {
            extractTextFromSelectedImage = async () => { wait.enter(); await wait.waiting; return 'Alice has a dog.'; };
        } else {
            callOpenRouterImage = async () => { wait.enter(); await wait.waiting; return 'Alice has a dog.'; };
        }
        return scenario.startsWith('ocr-') ? extractTextFromSelectedImage().catch(() => {}) : analyzeWriting();
    }
    function startTypedRequest(wait) {
        const at = scenario === 'step2-images' ? 2 : scenario === 'step3-source' ? 3 : 1;
        if (scenario === 'neatness-images') {
            selectedImages = [photo('Alice')]; syncSelectedImageState();
            localStorage.setItem('wft_settings', JSON.stringify({ assessScriptQuality: true }));
            document.getElementById('assessScriptQuality').checked = true;
            assessNeatnessFromImage = async () => { wait.enter(); await wait.waiting; return null; };
        }
        callOpenRouter = async () => {
            const response = responses[calls++];
            if (calls === at && scenario !== 'neatness-images') { wait.enter(); await wait.waiting; }
            return response;
        };
        return analyzeWriting();
    }
    async function runInterruptedAnalysisCase() {
        const wait = gate();
        const running = ['automatic-student', 'ocr-student', 'ocr-stop', 'unchanged-ocr'].includes(scenario)
            ? startOcrRequest(wait) : startTypedRequest(wait);
        await wait.started;
        const busyBeforeAwait = isAnalyzing;
        if (scenario.endsWith('-student')) {
            changeStudent('Bob'); writing.value = 'Bob writes about a fish.';
            selectedImages = []; syncSelectedImageState();
        } else if (scenario === 'typed-writing') {
            writing.value = 'Alice writes something newer.';
        } else if (scenario.endsWith('-images')) {
            selectedImages = [photo('new-photo')]; syncSelectedImageState();
        } else if (scenario === 'step3-source') {
            activePortfolioReassessmentSource = { sourceStudentName: 'Alice', sourceSessionId: 'other' };
        } else if (scenario === 'stop' || scenario === 'ocr-stop') {
            requestStopAnalysis();
        } else if (scenario === 'reset') {
            wftConfirm = async () => true;
            flushWftCloudSyncNow = () => {};
            await resetCurrentClassData();
        }
        wait.release(); await running;
        return { ...state(), busyBeforeAwait, calls, image: selectedImages[0] && selectedImages[0].name };
    }

    if (scenario.startsWith('stale-')) return runStaleResultCase();
    if (scenario === 'consecutive-results') return runConsecutiveResultsCase();
    if (scenario === 'reassessment-loading' || scenario === 'image-preparation') return runImagePreparationCase();
    if (['reassessment-student', 'reassessment-unchanged', 'no-student'].includes(scenario)) return runReassessmentCase();
    if (scenario === 'class-reset-restart') return runClassResetRestartCase();
    if (scenario === 'ocr-stop-cached-retry') return runCancelledOcrRetryCase();
    return runInterruptedAnalysisCase();
}

function assertStaleResult(result, diagnostic) {
    assert.equal(result.first.studentName, 'Alice');
    assert.equal(result.committed, true);
    assert.equal(result.prepared, false, diagnostic);
    assert.equal(result.printable, false);
    assert.equal(result.pending, null);
    assert.equal(result.portfolio.Bob, undefined);
}

function assertImagePreparation(result, diagnostic) {
    assert.equal(result.image, 'Bob', diagnostic);
    assert.equal(result.imageCount, 1);
    assert.equal(result.writing, 'Bob writes about a fish.');
    assert.equal(result.retained, true);
}

function assertConsecutiveResults(result) {
    assert.equal(result.pending.sessionData.originalText, 'Alice has a cat.');
    assert.equal(result.pending.sessionData.correctedPlainText, 'Alice has a cat.');
    assert.match(result.pending.sessionData.correctedHtml, /cat/);
    assert.doesNotMatch(result.pending.sessionData.correctedHtml, /dog/);
}

function assertClassResetRestart(result, diagnostic) {
    assert.equal(result.requests, 1, diagnostic);
    assert.equal(result.stopped, true);
    assert.equal(result.resetKept, true);
    assert.equal(result.protectedNewRun, true);
    assert.equal(result.pending.studentName, 'Bob');
    assert.equal(result.analyzing, false);
}

function assertUnchangedAnalysis(scenario, result) {
    assert.equal(result.busyBeforeAwait, true);
    assert.equal(result.pending.studentName, 'Alice');
    assert.equal(result.pending.sessionData.originalText, result.writing);
    assert.equal(result.pending.sessionData.correctedMarkup, result.writing);
    assert.equal(result.pending.sessionData.images.length, scenario === 'unchanged-ocr' ? 1 : 0);
    assert.equal(result.analyzing, false);
    assert.deepEqual(result.alerts, []);
}

function assertInterruptedAnalysis(scenario, result, diagnostic) {
    assert.equal(result.retained, true, diagnostic);
    assert.equal(result.corrected, null);
    assert.equal(result.busyBeforeAwait, true);
    assert.equal(result.analyzing, false);
    if (scenario.endsWith('-student')) assert.equal(result.writing, 'Bob writes about a fish.');
    if (scenario === 'typed-writing') assert.equal(result.writing, 'Alice writes something newer.');
    if (scenario === 'ocr-stop') assert.equal(result.writing, '', 'Stopped OCR must not insert its transcription');
    if (scenario === 'typed-student') assert.equal(result.calls, 1);
}

function assertScenarioResult(scenario, result, diagnostic) {
    if (scenario.startsWith('stale-')) {
        assertStaleResult(result, diagnostic);
    } else if (scenario === 'reassessment-loading' || scenario === 'image-preparation') {
        assertImagePreparation(result, diagnostic);
    } else if (scenario === 'reassessment-student') {
        assert.equal(result.pending.studentName, 'Bob');
        assert.equal(result.pending.replaceSource, null, diagnostic);
    } else if (scenario === 'reassessment-unchanged') {
        assert.equal(result.pending.studentName, 'Alice');
        assert.equal(result.pending.replaceSource.sourceSessionId, 'old');
    } else if (scenario === 'consecutive-results') {
        assertConsecutiveResults(result);
    } else if (scenario === 'no-student') {
        assert.equal(result.retained, true, diagnostic);
    } else if (scenario === 'class-reset-restart') {
        assertClassResetRestart(result, diagnostic);
    } else if (scenario === 'ocr-stop-cached-retry') {
        assert.equal(result.stoppedWithoutInsertion, true, 'Stopping page two must retain page one in the cache without inserting partial writing');
        assert.equal(result.requests, 2, 'Retrying the cached page must not make another provider request');
        assert.equal(result.retryWriting, result.transcription, 'Extract must insert the retained page after stopping and removing page two');
        assert.equal(result.writing, result.transcription, 'Extract must reinsert the cached page after Clear text');
        assert.equal(result.retryPromiseCleared, true, 'The first cached retry must clear its completed extraction promise');
        assert.equal(result.finalPromiseCleared, true, 'The second cached retry must clear its completed extraction promise');
        assert.match(result.status, /Text extracted and inserted/);
        assert.equal(result.retained, true);
        assert.equal(result.corrected, null);
        assert.equal(result.analyzing, false);
        assert.equal(result.extractBusy, false);
    } else if (scenario.startsWith('unchanged-')) {
        assertUnchangedAnalysis(scenario, result);
    } else {
        assertInterruptedAnalysis(scenario, result, diagnostic);
    }
}

async function runIdentityScenario(browser, scenario, failures) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => localAppRoute(route, root));
    await page.goto('http://127.0.0.1:8765', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof analyzeWriting === 'function');
    try {
        const result = await page.evaluate(evaluateAnalysisIdentity, scenario);
        const diagnostic = JSON.stringify({ writing: result.writing, corrected: result.corrected,
            pendingStudent: result.pending && result.pending.studentName,
            original: result.pending && result.pending.sessionData.originalText,
            retained: result.retained, prepared: result.prepared });
        assert.deepEqual(errors, []);
        assertScenarioResult(scenario, result, diagnostic);
        console.log('PASS ' + scenario);
    } catch (error) {
        failures.push(scenario);
        console.error('FAIL ' + scenario + ': ' + error.message);
    } finally { await page.close(); }
}

(async () => {
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    const failures = [];
    const cases = ['automatic-student', 'ocr-student', 'typed-student', 'typed-writing', 'step2-images',
        'neatness-images', 'step3-source', 'stop', 'class-reset-restart', 'unchanged-ocr', 'unchanged-typed',
        'stale-preparation', 'stale-helper', 'stale-writing', 'consecutive-results', 'reassessment-loading',
        'reassessment-student', 'reassessment-unchanged', 'no-student', 'reset', 'ocr-stop', 'image-preparation', 'ocr-stop-cached-retry']
        .filter(scenario => !process.env.WFT_IDENTITY_FILTER || scenario === process.env.WFT_IDENTITY_FILTER);
    assert.ok(cases.length, 'No analysis identity cases selected');
    try {
        for (const scenario of cases) await runIdentityScenario(browser, scenario, failures);
        assert.deepEqual(failures, [], 'Analysis identity regressions failed');
        console.log('Analysis identity browser tests passed: ' + cases.length + ' cases; all external services simulated.');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
