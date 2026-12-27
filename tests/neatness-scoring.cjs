const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../js/app/10-neatness.js'), 'utf8');
const start = source.indexOf('async function assessNeatnessFromImage(');
const end = source.length;
assert.ok(start >= 0 && end > start);
const labels = ['Letter Formation', 'Spacing', 'Staying on the Line', 'Size Consistency', 'Pen Control and Marks', 'Page Layout and Paragraphs'];
function response(scores, overall = 'Missing', sourceType = 'HANDWRITTEN') {
    return '**Source Type:** ' + sourceType + '\n**Source Type Reason:** Test source reason.\n'
        + labels.map((label, i) => scores[i] === undefined ? '' : '- ' + label + ': ' + scores[i] + '/5').join('\n')
        + '\n- Neatness: ' + overall + '/10 - Test observation.\n**Neatness Growth Tip:** Leave clearer spaces.';
}
async function assess(text) {
    const app = vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/app/21-diff-engine.js'), 'utf8') + '\n' + fs.readFileSync(path.join(__dirname, '../js/app/24-feedback-parsing.js'), 'utf8') + '\n' + source.slice(start, end) + '\n;globalThis', {
        callOpenRouterImage: async (model, prompt, image) => {
            assert.equal(model, 'test-model'); assert.equal(image, 'cropped-image');
            assert.match(prompt, /Missing rather than guessing/);
            return text;
        }, wftDebugError() {}
    });
    return app.assessNeatnessFromImage('cropped-image', 'test-model');
}
(async () => {
    const missing = await assess(response(Array(6).fill('Missing')));
    assert.equal(missing.quickRubric.score, null, 'Missing criteria must not become zero and produce a 2/10 grade');
    assert.equal(missing.quickRubric.neatnessWeightedFive, null);
    assert.equal(missing.quickRubric.neatnessScoreFive, null);
    for (const scores of [[4, 4, 'Missing', 4, 4, 4], [4, 4, undefined, 4, 4, 4], []]) {
        const unscored = await assess(response(scores));
        assert.equal(unscored.quickRubric.score, null);
        assert.equal(unscored.quickRubric.neatnessWeightedFive, null);
        const fallback = await assess(response(scores, 8));
        assert.equal(fallback.quickRubric.score, null, 'An overall number cannot replace missing criteria');
        assert.equal(fallback.quickRubric.neatnessWeightedFive, null);
        assert.match(fallback.quickRubric.scoreBasis, /Incomplete/);
    }
    for (const [scores, expected, weighted] of [
        [Array(6).fill(5), 10, 5], [Array(6).fill(4), 8, 4], [Array(6).fill(1), 2, 1], [[3, 4, 5, 4, 3, 2], 6, 3.4]
    ]) {
        const result = await assess(response(scores, 10, 'MIXED'));
        assert.equal(result.quickRubric.score, expected);
        assert.ok(Math.abs(result.quickRubric.neatnessWeightedFive - weighted) < 1e-10);
        assert.equal(result.quickRubric.sourceType, 'MIXED');
        assert.equal(result.quickRubric.scoreBasis, 'Computed from handwriting sub-scores.');
        assert.equal(result.quickRubric.growthTip, 'Leave clearer spaces.');
    }
    for (const type of ['TYPED_OR_PRINTED', 'NOT_SCORABLE']) {
        const result = await assess(response(Array(6).fill(5), 10, type));
        assert.equal(result.quickRubric.score, null);
        assert.equal(result.quickRubric.sourceType, type);
        assert.equal(result.quickRubric.notAssessedReason, 'Test source reason.');
    }
    assert.equal(await assess('Neatness result: 8/10.'), null);
    const full=response(Array(6).fill(4),8);
    for (const text of [full+'\n- Spacing: 2/5', full+'\n**Source Type:** MIXED', ...['or 3/5','or 3','- Missing','- 1','- Beginning'].map(v=>full.replace('Spacing: 4/5','Spacing: 4/5 '+v))]) {
        assert.equal((await assess(text)).quickRubric.score,null);
    }
    // Enumerate every six-criterion combination against the exact integer formula.
    const app=vm.runInNewContext(source.slice(start,end)+'\n;globalThis');
    for(let i=0;i<5**6;i++){
        const a=Array.from({length:6},(_,j)=>1+Math.floor(i/(5**j))%5);
        const s=Object.fromEntries(['letterFormation','spacing','stayingOnLine','sizeConsistency','penControl','pageLayoutParagraphs'].map((k,j)=>[k,a[j]]));
        const points=20*(a[0]+a[5])+15*(a[1]+a[2]+a[3]+a[4]);
        assert.equal(app.buildNeatnessScoreMetrics(s).computedTen,2*Math.floor((points+50)/100));
    }
    assert.equal(await assess('No usable assessment.'), null);
    console.log('Neatness scoring tests passed: missing criteria remain unscored, unsupported overall grades are ignored, complete weighted scores and source exclusions remain intact.');
})().catch(error => { console.error(error); process.exitCode = 1; });
