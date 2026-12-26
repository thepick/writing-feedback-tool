// Run each local write with storage interrupted once, then retry the merge.
const assert = require('node:assert/strict');
const {chromium} = require('./support/previous-workspace');
const fs = require('node:fs');
const route = require('./support/local-app-route');
const root = require('node:path').resolve(__dirname, '..');

async function exercise() {
    stopWftSyncPolling();
    scheduleWftCloudSync = () => {};
    const keep = wftLocal.setItem, remove = wftLocal.removeItem;
    const cases = [], owner = 'Zara', key = wftWritingDraftKey(owner);
    const recovered = () => wftLocal.keys().filter(k => k.startsWith(WFT_RECOVERED_PREFIX))
        .flatMap(k => JSON.parse(wftLocal.getItem(k)).work);
    for (const kind of ['draft', 'report', 'combined']) {
        let steps = 0;
        for (let fail = 0; fail <= steps; fail++) {
            localStorage.clear();
            sessionStorage.clear();
            students = [owner];
            selectedStudent = '';
            wftWritingDraft = null;
            const incoming = getEmptyDeletionsData();
            incoming.deletedStudents[getDeletedStudentKey(owner)] = { studentName: owner, deletedAt: new Date().toISOString() };
            keep('wft_students', JSON.stringify(students));
            if (kind !== 'draft') keep('wft_portfolio', JSON.stringify({Zara:{sessions:[
                {id:'a',originalText:'Rain',date:'2026-10-01',images:[]}
            ]}}));
            if (kind !== 'report') keep(key, JSON.stringify({version:1,generation:'',revision:'r',
                current:{text:'Snow',genre:'__auto__',source:null}}));
            const writes = [];
            const interrupt = fn => (k,v) => {
                writes.push(k);
                if (writes.length === fail) throw new DOMException('Storage interrupted','QuotaExceededError');
                return fn(k,v);
            };
            wftLocal.setItem = interrupt(keep);
            wftLocal.removeItem = interrupt(remove);
            try { await acceptRemoteRosterHistory(getEmptyDeletionsData(), incoming); }
            catch(e) { if (!fail || writes.length !== fail) throw e; }
            finally { wftLocal.setItem = keep; wftLocal.removeItem = remove; }
            if (!fail) steps = writes.length;
            else await acceptRemoteRosterHistory(getDeletionsData(), incoming);
            const rows = recovered();
            cases.push({name: kind + ' write ' + fail, passed:
                writes.length >= fail && steps >= 3 && rows.length === 1 &&
                !!getDeletionsData().deletedStudents[getDeletedStudentKey(owner)] &&
                (kind === 'draft' || rows[0].sessions[0]?.originalText === 'Rain') &&
                (kind === 'report' || rows[0].draft?.current.text === 'Snow')});
        }
    }
    localStorage.clear();
    const row = text => ({ name:owner, sessions:[], draft:{ current:{ text } } });
    keepRecoveryCopy('same', [row('A')], null);
    keepRecoveryCopy('same', [row('B')], null);
    keepRecoveryCopy('same', [row('A')], null);
    cases.push({name:'A changed version is never discarded during retry', passed:
        recovered().map(r=>r.draft.current.text).sort().join('') === 'AB'});
    return cases;
}

(async()=>{
    const browser = await chromium.launch({channel:'msedge',headless:true});
    try {
        const page = await browser.newPage();
        const errors = [];
        page.on('pageerror', e=>errors.push(e.message));
        await page.route('**/*', r=>route(r,root));
        await page.goto('http://127.0.0.1:8765/');
        const cases = await page.evaluate(exercise);
        if (process.env.WFT_TEST_REPORT) fs.writeFileSync(process.env.WFT_TEST_REPORT,JSON.stringify({cases,errors}));
        assert.deepEqual(errors,[]);
        assert.deepEqual(cases.filter(c=>!c.passed),[]);
        console.log(cases.length,'interruption and retry checks passed');
    } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
