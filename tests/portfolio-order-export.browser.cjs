const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('./support/previous-workspace');
const localAppRoute = require('./support/local-app-route');
const root = path.resolve(__dirname, '..');
const cases = [];

async function observe(sessions) {
    localStorage.setItem('wft_portfolio', JSON.stringify({ Mia: { sessions } }));
    const select = document.getElementById('portfolioStudentSelect');
    select.replaceChildren(new Option('Mia', 'Mia'));
    renderStudentPortfolio();
    const live = document.getElementById('portfolioContent');
    const exported = new DOMParser().parseFromString(buildStudentPortfolioHtml('Mia', getPortfolioData().Mia, 'Year'), 'text/html');
    return [live, exported].map(view => ({
        latest: view.querySelector('.stat-value')?.textContent,
        trend: view.querySelector('.stat-trend')?.textContent || '',
        summary: [...view.querySelectorAll('.portfolio-chart-summary, .muted')].map(node => node.textContent).join(' '),
        titles: [...view.querySelectorAll('.session-title')].map(node => node.textContent),
        dates: [...view.querySelectorAll('.session-date')].map(node => node.textContent),
        scores: [...view.querySelectorAll('.session-score')].map(node => node.textContent)
    }));
}

async function exportPhotos(year) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 3;
    function picture(color, type) {
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 3, 3);
        return canvas.toDataURL(type);
    }
    const red = picture('red', 'image/jpeg'), green = picture('green', 'image/png'), blue = picture('blue', 'image/png');
    const sessions = [
        { id: 'first', title: 'Rain & snow', date: '07/05/2026', overall: 40,
            images: [{ name: 'page.png', driveFileId: 'slow' }, { name: 'page.png', dataUrl: green }] },
        { id: 'second', title: 'Rain <again>', createdAt: '2026-05-07T10:00:00+07:00', overall: 85,
            photos: [{ name: 'page.png', driveFileId: 'fast' }, { name: 'missing.png' }] }
    ];
    const snapshot = JSON.stringify({ Mia: { sessions } });
    localStorage.setItem('wft_portfolio', snapshot);
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    downloadDriveFileAsBlobPromise = async id => {
        if (id === 'slow') await gate;
        else release();
        return dataUrlToBlobPromise(id === 'slow' ? red : blue);
    };
    const options = { includeImages: true };
    const result = year ? await createSchoolYearArchiveZip('Year', options) : await createSingleStudentArchiveZip('Mia', options);
    const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
    const prefix = year ? 'Year/Students/Mia/' : '';
    const html = await zip.file(prefix + 'Mia - Portfolio.html').async('string');
    const manifest = JSON.parse(await zip.file(prefix + 'Photos/photos-manifest.json').async('string'));
    const bytes = await Promise.all(manifest.map(entry => zip.file(prefix + 'Photos/' + entry.exportedName)?.async('base64') || null));
    return {
        html, manifest, bytes, expected: [red, green, blue].map(url => url.split(',')[1]).concat(null),
        matchingCopy: !year || await zip.file(prefix + 'Portfolio.html').async('string') === html,
        unchanged: localStorage.getItem('wft_portfolio') === snapshot
    };
}

(async () => {
    const browser = await chromium.launch({ channel: 'msedge', headless: true });
    try {
        const context = await browser.newContext({ locale: 'en-US', timezoneId: 'Asia/Bangkok' });
        await context.route('**/*', route => localAppRoute(route, root));
        await context.route('**/jszip@3.10.2/dist/jszip.min.js', route => route.fulfill({
            path: require.resolve('jszip/dist/jszip.min.js'), contentType: 'application/javascript'
        }));
        const page = await context.newPage(), archive = await context.newPage(), errors = [];
        for (const tab of [page, archive]) tab.on('pageerror', error => errors.push(error.message));
        await page.goto('http://127.0.0.1:8765/');
        await page.evaluate(() => {
            stopWftSyncPolling(); stopDriveAutoSync(); localStorage.clear();
            WFT_ASYNC_PORTFOLIO_ACCESS_V1 = false;
            students = ['Mia']; selectedStudent = 'Mia';
            localStorage.setItem('wft_students', JSON.stringify(students));
            localStorage.setItem('wft_settings', JSON.stringify({ students }));
            switchTab('portfolio');
            window.Chart = function() { this.destroy = () => {}; };
        });
        const day = { id: 'a', title: 'River', date: '07/05/2026', overall: 40 };
        const morning = { id: 'b', title: 'Lake', createdAt: '2026-05-07T09:00:00+07:00', overall: 85 };
        const noon = { id: 'c', title: 'Sea', createdAt: '2026-05-07T12:00:00+07:00', overall: 70 };
        const later = { id: 'd', title: 'Beach', date: '2026-05-08', overall: 92 };
        const final = { id: 'e', title: 'Cliffs', date: '2026-05-09', overall: 96 };
        for (const [name, records, latest = 'Unknown', change = null, uncertain = true] of [
            ['mixed precision', [day, morning]],
            ['two full days tied', [day, { ...morning, createdAt: '2026-05-07' }]],
            ['tied instants', [morning, { ...noon, createdAt: morning.createdAt }]],
            ['day overlaps several times', [morning, day, noon]],
            ['undated outside last pair', [{ ...day, date: '' }, morning, later]],
            ['invalid date outside last pair', [morning, { ...day, date: '31/02/2026' }, later]],
            ['uncertain previous', [day, morning, later], '92%'],
            ['only older work uncertain', [day, morning, later, final], '96%', final.overall - later.overall],
            ['known calendar days', [day, later], '92%', later.overall - day.overall, false],
            ['different times', [morning, noon], '70%', noon.overall - morning.overall, false]
        ]) {
            for (const input of [records, [...records].reverse()]) {
                const [live, exported] = await page.evaluate(observe, input);
                for (const view of [live, exported]) {
                    assert.equal(view.latest, latest, name);
                    assert.deepEqual([...view.titles].sort(), records.map(s => s.title).sort(), name);
                    assert.ok(view.dates.every(Boolean));
                    assert.deepEqual([...view.scores].sort(), records.map(s => s.overall + '%').sort());
                    if (change == null) {
                        assert.equal(view.trend, 'Writing order uncertain');
                        assert.doesNotMatch(view.summary, /increased|decreased|unchanged|context changed|scoring settings/i);
                    } else {
                        assert.equal(view.trend, (change > 0 ? 'Up ' : 'Down ') + Math.abs(change) + ' percentage points from previous writing');
                    }
                    if (uncertain) {
                        assert.match(view.summary, /do not establish the order/);
                        assert.doesNotMatch(view.summary, /oldest to newest/);
                    }
                }
            }
            cases.push({ name, pass: true });
        }
        const [practice] = await page.evaluate(observe, [{ ...day, overall: null, sampleStatus: { status: 'limited' } }]);
        assert.equal(practice.latest, undefined);
        assert.deepEqual(practice.scores, ['Not scored']);
        cases.push({ name: 'practice stays unscored', pass: true });

        for (const originalDate of ['17/05/2026','']) {
            await page.evaluate(date=>{
                const records = [{id:'missing',date,overall:40,originalText:'Afternoon'},
                    {id:'known',createdAt:'2026-05-17T09:00:00+07:00',overall:85,originalText:'Morning'}];
                savePortfolioData({Mia:{sessions:normalizeWftStudentRecord('Mia',records)}});
            },originalDate);
            await page.reload();
            const restored=await page.evaluate(()=>{
                const sessions=getLocalPortfolioSnapshot().Mia.sessions;
                const history=portfolioScoreHistory(sessions);
                const older=sessions.find(s=>s.id==='missing');
                return [history.latestUnknown,history.trend,Number.isFinite(portfolioClockTime(older)),getSessionDate(older)];
            });
            assert.deepEqual(restored,[true,null,false,originalDate?'May 17, 2026':'Unknown date']);
            cases.push({name:'normalized date precision survives reload '+(originalDate||'undated'),pass:true});
        }
        for (const year of [false, true]) {
            const result = await page.evaluate(exportPhotos, year);
            assert.ok(result.matchingCopy && result.unchanged);
            assert.deepEqual(result.bytes, result.expected);
            assert.deepEqual(result.manifest.map(m => [m.sessionId, m.sessionTitle, m.imageIndex, m.included]), [
                ['first', 'Rain & snow', 1, true], ['first', 'Rain & snow', 2, true],
                ['second', 'Rain <again>', 1, true], ['second', 'Rain <again>', 2, false]
            ]);
            const names = result.manifest.map(m => m.exportedName);
            assert.equal(new Set(names).size, names.length);
            assert.match(names[0], /\.jpg$/);
            await archive.setContent(result.html);
            assert.equal(await archive.locator('.stat-value').first().innerText(), 'Unknown');
            assert.equal(await archive.locator('.stat-trend').innerText(), 'Writing order uncertain');
            assert.deepEqual(await archive.locator('.session-title').allTextContents(), ['Rain <again>', 'Rain & snow']);
            assert.deepEqual(await archive.locator('.thumb-caption').allTextContents(), [names[2], 'missing.png', names[0], names[1]]);
            assert.match(await archive.locator('.session-card').first().innerText(), /Image not available/);
            assert.ok(await archive.locator('.thumb-caption').evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth)));
            cases.push({ name: (year ? 'year' : 'student') + ' ZIP matches each photo by title, ID, position and bytes', pass: true });
        }
        assert.deepEqual(errors, []);
    } finally { await browser.close(); }
    if (process.env.WFT_TEST_REPORT) fs.writeFileSync(process.env.WFT_TEST_REPORT, JSON.stringify({ cases }, null, 2));
    console.log('Portfolio order and photo exports passed', cases.length);
})().catch(error => { console.error(error); process.exitCode = 1; });
