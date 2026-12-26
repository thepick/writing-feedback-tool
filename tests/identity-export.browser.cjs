const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('./support/previous-workspace');
const routeApp = require('./support/local-app-route');
const root = process.env.WFT_TEST_ROOT || path.resolve(__dirname, '..');
const names = ['Lee/A', 'Lee:A'];
const ids = ['first-owner', 'second-owner'];
const cases = [];

(async () => {
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    try {
        const page = await browser.newPage(), errors = [];
        page.on('pageerror', e => errors.push(e.message));
        await page.route('**/*', route => routeApp(route, root));
        await page.route('**/jszip@3.10.2/dist/jszip.min.js', route => route.fulfill({
            path: require.resolve('jszip/dist/jszip.min.js'), contentType: 'application/javascript'
        }));
        await page.addInitScript(({names, ids}) => {
            const students = names.map((name, i) => [name, ids[i]]);
            localStorage.wft_students = JSON.stringify(names);
            localStorage.wft_settings = JSON.stringify({students: names, studentIdMap: Object.fromEntries(students)});
            localStorage.wft_portfolio = JSON.stringify(Object.fromEntries(names.map((name, i) => [name, {
                sessions: [{id: 'essay-' + i, title: 'Autumn', originalText: 'Leaf ' + i,
                    images: [{name: 'leaf.png', driveFileId: 'photo-' + i}]}]
            }])));
        }, {names, ids});
        await page.goto('http://127.0.0.1:8765/');
        const result = await page.evaluate(async names => {
            stopWftSyncPolling(); stopDriveAutoSync();
            const before = localStorage.wft_portfolio;
            downloadDriveFileAsBlobPromise = async id => new Blob([id], {type:'image/png'});
            const options = {includeImages: true};
            const year = await createSchoolYearArchiveZip('Year', options);
            const zip = await JSZip.loadAsync(await year.blob.arrayBuffer());
            const info = JSON.parse(await zip.file('Year/archive-info.json').async('string'));
            const backup = JSON.parse(await zip.file('Year/Private Backup/Complete Portfolio.json').async('string'));
            const rows = [];
            for (const entry of info.students) {
                const folder = 'Year/Students/' + entry.folderName + '/';
                const [photo] = JSON.parse(await zip.file(folder+'Photos/photos-manifest.json').async('string'));
                const csv = await zip.file(folder+sanitizeFileName(entry.displayName)+' - Writing Sessions.csv').async('string');
                const record = backup[entry.displayName];
                rows.push({ name:entry.displayName, folder:entry.folderName, sessionIds:entry.sessionIds,
                    ids:[entry.studentId, record.studentId, record.sessions[0].studentId, photo.studentId],
                    piece:photo.sessionId, bytes:await zip.file(folder+'Photos/'+photo.exportedName).async('string'), csv });
            }
            const single = await createSingleStudentArchiveZip(names[1], options);
            const one = await JSZip.loadAsync(await single.blob.arrayBuffer());
            const html = await one.file(single.portfolioFileName).async('string');
            const card = new DOMParser().parseFromString(html,'text/html').querySelector('.session-card');
            const [photo] = JSON.parse(await one.file('Photos/photos-manifest.json').async('string'));
            return { rows, owner:card.dataset.studentId, piece:card.dataset.sessionId, photoOwner:photo.studentId,
                unchanged:before === localStorage.wft_portfolio };
        }, names);
        assert.equal(new Set(result.rows.map(r => r.folder)).size, 2);
        for (const [i,name] of names.entries()) {
            const row = result.rows.find(r=>r.name === name);
            assert.deepEqual(row.ids, Array(4).fill(ids[i]));
            assert.deepEqual(row.sessionIds, ['essay-'+i]);
            assert.equal(row.piece, 'essay-'+i);
            assert.equal(row.bytes, 'photo-'+i);
            assert.ok(row.csv.endsWith(','+ids[i]+',essay-'+i));
        }
        assert.ok(result.unchanged);
        cases.push({name:'Year ZIP links colliding folder names, writing and photo bytes to distinct IDs', pass:true});
        assert.deepEqual([result.owner,result.piece,result.photoOwner], [ids[1],'essay-1',ids[1]]);
        cases.push({name:'Single ZIP HTML and photo manifest carry the same owner and piece', pass:true});

        const changed = await page.evaluate(async name => {
            const generate = JSZip.prototype.generateAsync;
            const before = localStorage.wft_settings;
            const rejected = [];
            for (const mode of ['student','account']) {
                JSZip.prototype.generateAsync = async function(options) {
                    const blob = await generate.call(this,options);
                    if (mode === 'student') {
                        const settings = JSON.parse(before);
                        settings.studentIdMap[name] = 'replacement';
                        settings.studentRecords.find(r => r.displayName === name).studentId = 'replacement';
                        localStorage.wft_settings = JSON.stringify(settings);
                    } else wftWorkspaceLocked = true;
                    return blob;
                };
                try { await createSingleStudentArchiveZip(name); }
                catch (e) { rejected.push(e.message); }
                finally { wftWorkspaceLocked = false; localStorage.wft_settings = before; }
            }
            JSZip.prototype.generateAsync = generate;
            return rejected;
        },names[0]);
        assert.match(changed[0], /portfolio changed/i);
        assert.match(changed[1], /sign in/i);
        cases.push({name:'Compression aborts on changed identity or a locked workspace', pass:true});

        const coverage = await page.evaluate(async name => {
            const cloud = JSON.parse(localStorage.wft_portfolio);
            wftRetainedOwner = () => 'synthetic';
            googleUser = {id:'synthetic'};
            findWftFilesByNamePromise = async () => [{id:'cloud-file'}];
            downloadWftJsonFilePromise = async () => structuredClone(cloud);
            await verifyWftArchiveCoverage(captureWftArchiveConnection());
            cloud[name].studentId = 'another-owner';
            try { await verifyWftArchiveCoverage(captureWftArchiveConnection()); }
            catch (e) { return !!e.wftIdentity; }
            return false;
        }, names[1]);
        assert.equal(coverage, true);
        cases.push({name:'Archive accepts matching legacy Drive writing and stops on a conflicting owner', pass:true});
        assert.deepEqual(errors, []);
        if (process.env.WFT_TEST_REPORT) fs.writeFileSync(process.env.WFT_TEST_REPORT, JSON.stringify({cases}));
        console.log('Student identity exports passed',cases.length);
    } finally { await browser.close(); }
})().catch(error => {console.error(error); process.exitCode = 1;});
