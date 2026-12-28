const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const localAppRoute = require('./support/local-app-route');
const root = process.env.WFT_TEST_ROOT || path.resolve(__dirname, '..');

(async () => {
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    try {
        const page = await browser.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route('**/*', route => localAppRoute(route, root));
        await page.goto('http://127.0.0.1:8765', { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.wftReports && window.wftWritingDraft && !document.body.inert);
        const result = await page.evaluate(async () => {
            stopWftSyncPolling(); scheduleWftCloudSync = () => {};
            const cases = [];
            const check = (name, passed, observed) => cases.push({ name, passed: !!passed, observed });
            const missing = [null, undefined, '', '   ', NaN, Infinity, -Infinity];
            const labels = CATEGORY_KEYS;
            const unknown = value => /not enough|not assessed|not scored|missing|no assessment/i.test(value);
            const lowClaim = value => /developing|needs support|still need attention|a few places still need|much more care|very uneven|needs more attention/i.test(value);
            const makeData = score => ({ categoryScores: Object.fromEntries(labels.map(k => [k, score])),
                detailed: { categories: Object.fromEntries(labels.map(k => [k, { score, evidence: 'No assessment note available yet.', growthTip: '' }])) }, sampleStatus: { status: 'scorable' } });
            for (const [i, score] of missing.entries()) {
                check('missing numeric score ' + i, getNumericAssessmentScore(score) === null);
                check('missing audit band ' + i, unknown(getAuditScoreBandLabel(score)), getAuditScoreBandLabel(score));
                check('missing label ' + i, getEvidenceLabel(score) === 'Missing', getEvidenceLabel(score));
                check('missing pill ' + i, getAssessmentScorePill(score).includes('score-missing'), getAssessmentScorePill(score));
                const data = makeData(score);
                const goal = getGoalPlan(data);
                check('missing goal ' + i, goal.growGoal === '' && goal.nextTime === '', goal);
                for (const key of [...labels,'Neatness']) {
                    const feedback = buildStudentFeedbackForCategory(key, {score,teacherComment:'Do not show.', growthTip:'Not scored.',noticeRows:[{area:'Area',comment:'Not scored.'}]});
                    check('blank unscored '+key+' '+i, feedback.teacherComment==='' && feedback.growthTip==='' && !feedback.noticeRows.length,feedback);
                }
                const quick = { quickRubric: { Flow: { score, reason: 'No assessment available.' } } };
                const detail = { categories: { Flow: { score, evidence: 'No assessment available.', growthTip: '' } } };
                applyComputedFlowToFlow(quick, detail, null);
                check('missing flow ' + i, quick.quickRubric.Flow.score === null && detail.categories.Flow.score === null, [quick.quickRubric.Flow.score, detail.categories.Flow.score]);
                check('no invented notebook comments '+i, !/Teacher Comment:|Tip:/.test(renderNotebookDetailedAssessment(data.detailed)));
                const saved = buildPortfolioDetailedFeedback(data);
                check('unknown saved score ' + i, saved.categories.Flow.score === null, saved.categories.Flow);
                check('unknown notebook score ' + i, renderNotebookDetailedAssessment(data.detailed).includes('Missing') && !renderNotebookDetailedAssessment(data.detailed).includes('Infinity'));
                check('unknown portfolio score ' + i, renderPortfolioFeedbackCategoryBlock('Flow', { score }, false).includes('Not scored'));
                check('unknown category average ' + i, getCategoryAverageMap([{ categoryScores: { Flow: score } }]).Flow === null);
                check('unknown chip color ' + i, getRubricScoreColorClass(score) === 'score-gray');
                check('unknown legacy notebook score ' + i, !renderNotebookDetailedAssessmentFromSavedSession({ categoryScores: { Flow: score } }).includes('Infinity') && !renderNotebookDetailedAssessmentFromSavedSession({ categoryScores: { Flow: score } }).includes(' / 10'));
                const org = { categories: {} };
                applyOrganizationFallback({ quickRubric: { Organization: { score, reason: 'No assessment note available yet.' } } }, org, { Organization: true });
                check('unknown organization fallback ' + i, !/sequence the reader can follow|clear, logical order/.test(org.categories.Organization.evidence + org.categories.Organization.contentOrganization), org.categories.Organization);
                check('empty organization fields '+i, org.categories.Organization.teacherComment==='' && org.categories.Organization.growthTip==='');
                const exported = buildStudentPortfolioHtml('Synthetic', { sessions: [{ id: 'unknown', categoryScores: { Flow: score } }] }, 'Synthetic');
                check('unknown portfolio export chip ' + i, exported.includes('Flow:</strong> -</span>'));
            }
            for (const score of [0, '0', 4, '6', 8, '10']) {
                check('valid numeric score ' + score, getNumericAssessmentScore(score) === Number(score));
                check('valid display ' + score, getEvidenceLabel(score) === score + '/10');
                const q = { quickRubric: { Flow: { score, reason: 'Measured rhythm.' } } }, d = { categories: { Flow: { score } } };
                applyComputedFlowToFlow(q, d, { flowRating: 'Good' });
                check('valid capped flow ' + score, q.quickRubric.Flow.score === Math.min(Number(score), 8) && d.categories.Flow.score === Math.min(Number(score), 8), [q.quickRubric.Flow.score, d.categories.Flow.score]);
            }
            const known = { categories: { Flow: { score: null, evidence: 'Measured rhythm.' } } }, knownQ = { quickRubric: { Flow: { score: 8, reason: 'Measured rhythm.' } } };
            applyComputedFlowToFlow(knownQ, known, null);
            check('missing detailed flow remains unknown with scored quick', known.categories.Flow.score === null);
            const missingQuick = { quickRubric: {} }, scoredDetail = { categories: { Flow: { score: 10 } } };
            applyComputedFlowToFlow(missingQuick, scoredDetail, { flowRating: 'Good' });
            check('missing quick preserves scored detailed flow', missingQuick.quickRubric.Flow.score === null && scoredDetail.categories.Flow.score === 8);
            for (const value of [false, true, [], {}]) check('unsupported score type ' + JSON.stringify(value), getNumericAssessmentScore(value) === null);
            const evidence = { score: 7, evidence: 'The sentence begins with lowercase i.', noticeRows: [{ area: 'Capitals', comment: 'Change lowercase i to I.' }] };
            const fb = buildStudentFeedbackForCategory('Spelling & Punctuation', evidence);
            check('separate observations do not fill teacher comments', fb.noticeRows[0].comment===evidence.noticeRows[0].comment && !fb.teacherComment && !fb.growthTip,fb);
            for (const key of [...labels,'Neatness']) {
                for (const band of [null,4,7,10]) {
                    const item = {score:band, evidence:'This is evidence only.'};
                    const blank = getNotebookCategoryPrintData(key,item);
                    check('no invented feedback '+key+' '+band,item.score===band && blank.tip==='' && blank.teacherComment==='',blank);
                    item.teacherComment='Your first line is clear.';
                    item.growthTip='Check the last line.';
                    const result = getNotebookCategoryPrintData(key,item);
                    check('preserve '+key+' '+band,item.score===band && result.tip===(band?item.growthTip:'') && result.teacherComment===(band?item.teacherComment:''),result);
                }
            }
            for (const genre of ['Narrative / Story', 'Opinion / Argument', 'Informational / Explanatory', 'Procedural / How-To', 'Letter / Email', 'Poem / Creative Writing', 'Literary Analysis / Text Response', 'Journal / Reflection', 'Speech / Presentation']) {
                const data = makeData(null); data.writingGenre = makeWritingGenreInfo(genre, genre, 'piece of writing', 'manual', 'manual');
                check('unknown genre closing ' + genre, buildPortfolioDetailedFeedback(data).growGoal.closing==='');
                data.detailed.keepWriting='Share your next draft with me.';
                check('supplied genre closing ' + genre, buildPortfolioDetailedFeedback(data).growGoal.closing===data.detailed.keepWriting);
            }
            const criteria = ['Letter Formation', 'Spacing', 'Staying on the Line', 'Size Consistency', 'Pen Control and Marks', 'Page Layout and Paragraphs'];
            callOpenRouterImage = async () => '**Source Type:** HANDWRITTEN\n' + criteria.map((k, i) => '- ' + k + ': ' + (i === 1 ? 'Missing' : 4) + '/5').join('\n') + '\n- Neatness: 8/10 - Some letters are clear.';
            const neatness = await assessNeatnessFromImage('synthetic-image', 'synthetic-model');
            const neatFb = buildStudentFeedbackForCategory('Neatness', buildPendingNeatnessDetail(neatness));
            check('no grade without all handwriting criteria', neatness.quickRubric.score === null && neatness.quickRubric.subScores.spacing === null);
            check('no invented criterion or tip', !neatFb.noticeRows.length && !neatFb.growthTip && neatFb.teacherComment==='',neatFb);
            if (addStudent('Alice') !== 'Alice') throw Error('Could not create test student');
            document.getElementById('studentWriting').value = Array(10).fill('We visited the park and played a game together.').join(' ');
            document.getElementById('useWordCountTarget').checked = false;
            document.getElementById('assessScriptQuality').checked = false;
            selectedImages = []; syncSelectedImageState();
            document.getElementById('apiKeyInput').value = 'synthetic-key'; saveWftApiKeyFromForm();
            let calls = 0;
            callOpenRouter = async () => ++calls === 1 ? '# Corrected Story\n' + document.getElementById('studentWriting').value : 'No assessment available.';
            await analyzeWriting();
            check('unusable rubric stops before detail', calls === 2 && !latestAnalysisData && !getPendingPortfolioSync() && !document.getElementById('analysisIssue').hidden);
            calls = 0;
            callOpenRouter = async () => ++calls === 1 ? document.getElementById('studentWriting').value :
                calls === 2 ? '**Quick Rubric:**\n- Ideas & Details: 8/10 - The story has a clear beginning.' :
                'Ideas & Details: 8/10\n- Teacher Comment: You tell us where you played.\nFlow: Missing\nWord Choice: Missing';
            await analyzeWriting();
            check('partial stays ungraded', latestAnalysisData?.overall === null && latestAnalysisData.sampleStatus.label === 'Partial feedback');
            check('actual analysis publication', calls === 3 && latestAnalysisData.categoryScores.Flow === null && latestAnalysisData.quickRubric.Flow.score === null, latestAnalysisData.categoryScores);
            check('actual convention rendering', !lowClaim(document.getElementById('detailedAssessment').textContent.split('Spelling & Punctuation')[1]?.split('Growth Tip:')[0] || ''), document.getElementById('detailedAssessment').textContent);
            check('actual pending record', getPendingPortfolioSync().sessionData.categoryScores.Flow === null);
            check('actual saved record', (await commitPendingPortfolioSync()) === true && getPortfolioData().Alice.sessions[0].categoryScores.Flow === null);
            const session = getPortfolioData().Alice.sessions[0];
            check('partial preserves supplied feedback', session.detailedFeedback.categories['Ideas & Details'].teacherComment === 'You tell us where you played.');
            check('actual saved feedback', session.detailedFeedback.categories['Word Choice'].teacherComment==='' && session.detailedFeedback.categories['Word Choice'].growthTip==='', session.detailedFeedback.categories['Word Choice']);
            check('actual notebook snapshot', session.notebookPrintHtml.includes('Missing') && !/>0 \/ 10</.test(session.notebookPrintHtml), { length: session.notebookPrintHtml.length });
            check('actual portfolio export', buildStudentSummaryHtml('Alice', getPortfolioData().Alice, 'Synthetic').includes('Writing Portfolio'));
            check('feature flags preserved', WFT_SPLIT_STUDENT_FILES_V1 === true && WFT_STUDENT_ID_MAP_V1 === false && WFT_LAZY_PORTFOLIO_LOAD_V1 === false && WFT_INDEXEDDB_CACHE_V1 === false && WFT_TOMBSTONE_COMPACTION_V1 === false);
            return { cases, count: cases.length, passed: cases.filter(c => c.passed).length, scope: 'Full native Edge app scripts; synthetic parsed/result data and intercepted model seams; no score/comment logic stubs or live services.' };
        });
        result.errors = errors;
        if (process.env.WFT_FEEDBACK_REPORT) fs.writeFileSync(process.env.WFT_FEEDBACK_REPORT, JSON.stringify(result, null, 2) + '\n');
        const failures = result.cases.filter(c => !c.passed);
        console.log(JSON.stringify({ count: result.count, passed: result.passed, failures, errors }, null, 2));
        assert.deepEqual(errors, []);
        assert.equal(failures.length, 0);
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
