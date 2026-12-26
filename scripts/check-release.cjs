// One entry point for local runs and the Edge matrix. Each job uses a fresh
// directory. Include newly added top-level suites while guarding against silent removal.
const fs = require('node:fs');
const path = require('node:path');
const runTests = require('./run-tests.cjs');
const root = path.resolve(__dirname, '..');
const inventory = ['test-google-drive-migration.cjs', ...fs.readdirSync(path.join(root,'tests'))
    .filter(f=>f.endsWith('.cjs')).map(f=>'tests/'+f)].sort();
const required = [...require('./release-suites.json'), ...require('./case-report-suites.json')];
if (required.some(f=>!inventory.includes(f))) throw Error('Missing required test suite');
const [out='test-results', group='1', count='1'] = process.argv.slice(2);
const index = Number(group), total = Number(count);
if (!Number.isInteger(index) || !Number.isInteger(total) || index < 1 || index > total || total > inventory.length) {
    throw Error('Invalid release test partition');
}
const groups = require('./release-groups.cjs')(inventory, total);
require('node:assert/strict').deepEqual(groups.flat().sort(), inventory, 'Run each suite exactly once');
const expected = groups[index-1];
const result = runTests({root,out:path.resolve(out),selected:total===1?[]:expected});
const rows = result.suites;
const failures = rows.filter(r=>r.status!==0 || r.error);
const ok = result.passed && rows.length===expected.length && rows.every((r,i)=>r.suite===expected[i]);
const summary = [
    '### Edge checks '+index+' of '+total,
    (ok ? 'Passed' : 'Failed')+' · '+rows.length+' of '+expected.length+' suites ran',
    ...result.syntax.filter(r=>r.status!==0).map(r=>'Syntax check failed for '+r.file),
    ...rows.filter(r=>r.suite==='tests/student-upgrade.browser.cjs' && !failures.includes(r)).map(r=>{
        const cases = JSON.parse(fs.readFileSync(r.report, 'utf8')).cases;
        return '- Passed '+cases.length+' upgrade cases including '+cases.map(c=>c.name).join(', ');
    }),
    ...rows.map(r=>(failures.includes(r)?'- Failed ':'- Passed ')+r.suite+' ('+r.seconds+' s)')
].join('\n')+'\n';
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary);
console.log(summary);
if (!ok) {
    for (const row of failures) console.error(row.suite, row.error || row.status, fs.readFileSync(row.log,'utf8').slice(-2500));
    process.exitCode = 1;
}
