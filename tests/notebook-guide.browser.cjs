const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const repoRoot = path.resolve(__dirname, '..');
const artifactDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'wft-guide-test-'));

async function assertNotebookPrintColors(page) {
 const colors = await page.evaluate(() => {
  const style = selector => getComputedStyle(document.querySelector(selector));
  return {
   adjustment: style('.score-bar-fill').printColorAdjust,
   bar: style('.score-bar-fill').backgroundColor,
   badge: style('.score-badge').backgroundColor,
   strength: style('.info-box').backgroundColor,
   goal: style('.info-box:nth-child(2)').backgroundColor,
   focus: style('.next-time-focus').backgroundColor,
   revision: style('.example-after').backgroundColor
  };
 });
 assert.deepEqual(colors, {
  adjustment: 'exact', bar: 'rgb(113, 136, 140)', badge: 'rgb(240, 243, 243)',
  strength: 'rgb(237, 245, 242)', goal: 'rgb(250, 244, 233)',
  focus: 'rgb(250, 244, 233)', revision: 'rgb(237, 245, 242)'
 });
}

async function openNotebookGuideTestPage(page, errors) {
 page.on('pageerror', e => errors.push(e.message));
 await page.route('**/*', route => {
  const url=new URL(route.request().url());
  if (url.origin!=='http://127.0.0.1:8765') return route.abort();
  const file=path.join(repoRoot,url.pathname==='/'?'index.html':decodeURIComponent(url.pathname));
  if (!fs.existsSync(file)) return route.fulfill({status:404,body:''});
  return route.fulfill({status:200,contentType:file.endsWith('.js')?'application/javascript':file.endsWith('.html')?'text/html':'application/octet-stream',body:fs.readFileSync(file)});
 });
 await page.goto('http://127.0.0.1:8765', {waitUntil:'load'});
 await page.waitForFunction(() => window.wftReports && window.wftWritingDraft && !document.body.inert);
}

async function createNotebookGuideAssessment(page) {
 const result = await page.evaluate(() => {
  const original = 'I went to the park. I saw a dog. The dog was nice. I play with the dog yesterday.';
  const candidates = [
   {area:'Sentence Flow',skill:'Vary sentence openings',page1Connection:'Flow',originalQuote:'I saw a dog.',nextTimeExample:'At the park, I saw a dog.',whyThisWorks:'Starting with the place helps vary your sentence openings.'},
   {area:'Word Choice',skill:'Choose precise words',page1Connection:'Word Choice',originalQuote:'The dog was nice.',nextTimeExample:'The dog was friendly.',whyThisWorks:'Friendly tells the reader more clearly what nice means.'},
   {area:'Grammar',skill:'Use past tense',page1Connection:'Grammar',originalQuote:'I play with the dog yesterday.',nextTimeExample:'I played with the dog yesterday.',whyThisWorks:'Played shows that this happened in the past.'}
  ];
  const scores={'Ideas & Details':9,Grammar:6,'Word Choice':5,Organization:9,Flow:4,'Spelling & Punctuation':9};
  const categories=Object.fromEntries(Object.keys(scores).map(key=>[key,{score:scores[key],teacherComment:'Your ideas are clear.',growthTip: key==='Flow' ? 'Vary sentence openings.' : key==='Word Choice' ? 'Choose precise vocabulary.' : 'Use past tense.'}]));
  const response='**Writing Title:** A Friendly Dog\n## Notebook Guide Candidate JSON\n```json\n'+JSON.stringify({candidates})+'\n```';
  const parsed=parseDetailedAssessment(response,original,{mainGenre:'Narrative / Story'});
  const data={overall:70,categoryScores:scores,detailed:{...parsed,categories,strength:'Your details help us picture the dog.',growGoal:'Improve sentence flow.'},correctedStory:original.replace('I play','I played'),actualWords:countWords(original),targetWords:100,sampleStatus:{status:'scorable'},writingGenre:{mainGenre:'Narrative / Story'}};
  const guide=ensureNotebookGuide(data,original);
  const parseExample = example => parseNotebookGuideCandidatesFromStep3Text('## Notebook Guide Candidate JSON\n'+JSON.stringify({candidates:[example]}),original);
  const invalid=parseExample({...candidates[0],originalQuote:'A sentence that the student never wrote.'});
  const unchanged=parseExample({...candidates[0],nextTimeExample:candidates[0].originalQuote});
  const placeholder=parseExample({...candidates[0],whyThisWorks:'[...]'});
  const malformed=parseNotebookGuideCandidatesFromStep3Text('## Notebook Guide Candidate JSON\n{oops',original,data.writingGenre);
  const low=ensureNotebookGuide({sampleStatus:{status:'insufficient'},writingGenre:data.writingGenre},'dog');
  const missing=ensureNotebookGuide({categoryScores:{Flow:4,Grammar:null},detailed:{categories:{Flow:{score:4}}}});
  if (addStudent('Test Student')!=='Test Student') throw Error('Could not create test student');
  document.getElementById('studentWriting').value=original;
  latestAnalysisData=data;
  data.inputContext=captureCurrentWritingContext();
  fillNotebookSummary();
  const prompt=buildStep3Prompt(data.correctedStory,'',{},100,data.actualWords,getGradeProfile(),data.writingGenre,original);
  saveCurrentSessionToPortfolio(data);
  const saved=pendingPortfolioSync && pendingPortfolioSync.sessionData;
  const newSnapshot=currentNotebookHtml(document.getElementById('notebookPrintDocument'));
  if (newSnapshot.includes('id="notebookTeacherComment"')) throw Error('Empty closing block printed');
  const session={originalText:original,correctedPlainText:data.correctedStory,categoryScores:scores,detailedFeedback:{categories},feedbackSummary:saved.feedbackSummary,notebookGuide:guide,notebookGuideVersion:3,title:'A Friendly Dog',overall:70,writingGenre:'Narrative / Story'};
  const beforeSaved=JSON.stringify(session);
  const reconstructed=buildNotebookPrintHtmlFromPortfolioSession('Test Student',session);
  const oldSnapshot='<div class="page"><p>Keep this saved page one.</p></div><div class="page"><div class="corrected-writing"><div>Corrected Writing</div><p>Old text.</p></div></div>';
  const refreshed=refreshNotebookPage2Guide(oldSnapshot,'Test Student',session);
  const legacy=refreshNotebookPage2Guide(newSnapshot,'Test Student',{...session,notebookGuide:null});
  function checkGoal(html,expected) {
    const tree=document.createElement('template');
    tree.innerHTML=html;
    const focus=tree.content.querySelector('.next-time-focus');
    const goal=tree.content.querySelector('#notebookGrowGoal, .top-boxes .info-box:last-child p').textContent;
    if (!goal || (expected && goal!==expected) || focus.querySelector('li')?.textContent!==goal ||
        focus.textContent.split(goal).length!==2 || focus.querySelector('img')) throw Error('Grow goal mismatch: '+goal+' / '+focus.textContent);
  }
  const savedGoal=document.getElementById('notebookGrowGoal').textContent;
  checkGoal(newSnapshot,'Improve sentence flow.');
  checkGoal(reconstructed,savedGoal);
  checkGoal(saved.notebookPrintHtml,savedGoal);
  checkGoal(legacy,savedGoal);
  checkGoal(refreshNotebookPage2Guide(newSnapshot,'Test Student',session),savedGoal);
  const custom='Check my grammar & use <img> as plain text.';
  const customSession={...session,feedbackSummary:{growGoal:custom},categoryScores:{...scores,Grammar:3}};
  const before=JSON.stringify(customSession);
  const customHtml=buildNotebookPrintHtmlFromPortfolioSession('Test Student',customSession);
  checkGoal(customHtml,custom);
  if(JSON.stringify(customSession)!==before || JSON.stringify(session)!==beforeSaved) throw Error('Saved report mutated');
  if (!customHtml.split('EXAMPLE 1')[1].split('EXAMPLE 2')[0].includes(candidates[0].skill)) throw Error('Reordered AI examples');
  if (JSON.stringify(guide.examples)!==JSON.stringify(candidates.slice(0,2))) throw Error('Changed model examples');
  return {prompt,savedCount:saved && saved.notebookGuide.examples.length,savedSnapshot:saved && saved.notebookPrintHtml,count:guide.examples.length,areas:guide.examples.map(e=>e.page1Connection),parsed:parsed.notebookGuideCandidates.length,invalid,unchanged,placeholder,malformed,low,missing,refreshed,legacy,rendered:document.getElementById('notebookPage2Content').innerText,html:buildNotebookPrintDocument(newSnapshot,'Test Student','A Friendly Dog'),portfolioHtml:buildNotebookPrintDocument(reconstructed,'Test Student','A Friendly Dog')};
 });
 return result;
}

function assertNotebookGuideAssessment(result) {
 assert.equal(result.parsed,2);
 assert.match(result.prompt,/Notebook Guide Candidate JSON/);
 assert.match(result.prompt,/one example of the Grow Goal/i);
 assert.match(result.prompt,/I play with the dog yesterday/);
 assert.equal(result.savedCount,2);
 assert.match(result.savedSnapshot,/Next Time Writing Guide/);
 assert.equal(result.count,2);
 assert.deepEqual(result.areas,['Flow','Word Choice']);
}

function assertNotebookGuideOmissions(result) {
 for (const rejected of [result.invalid,result.unchanged,result.placeholder,result.malformed]) assert.deepEqual(rejected,[]);
 for (const guide of [result.low,result.missing]) {
  assert.deepEqual(guide.examples,[]);
  assert.deepEqual(guide.focusItems,[]);
 }
}

function assertNotebookGuideSavedSnapshots(result) {
 assert.match(result.refreshed,/Keep this saved page one/);
 assert.match(result.refreshed,/Next Time Writing Guide/);
 assert.doesNotMatch(result.refreshed,/Old text/);
 assert.match(result.legacy,/EXAMPLE 2/);
 assert.doesNotMatch(result.legacy,/EXAMPLE 3/);
 assert.match(result.rendered,/Why this works:/i);
}

async function checkNotebookPrintPreview(page, result) {
 fs.writeFileSync(path.join(artifactDir,'guide-preview.html'),result.html);
 await page.setContent(result.html,{waitUntil:'domcontentloaded'});
 await page.evaluate(()=>window.fitAllNotebookPages());
 await page.emulateMedia({media:'print'});
 await assertNotebookPrintColors(page);
 const layout=await page.locator('.page').evaluateAll(pages=>pages.map(p=>({height:p.clientHeight,scroll:p.scrollHeight,warning:p.classList.contains('fit-warning')})));
 assert.equal(layout.length,2);
 assert.ok(layout.every(p=>Math.abs(p.height-1123)<=1),'A4 pages should be 297 mm tall');
 assert.match(result.html, /size: A4 portrait/);
 const paperWidth=await page.locator('.page').first().evaluate(p=>p.getBoundingClientRect().width);
 assert.ok(Math.abs(paperWidth-794)<=1,'A4 pages should be 210 mm wide');
 const guideFont=await page.locator('.example-after').first().evaluate(p=>parseFloat(getComputedStyle(p).fontSize));
 assert.ok(guideFont>=12,'A4 guide text should be enlarged, not just the paper');
 assert.ok(layout.every(p=>!p.warning && p.scroll<=p.height+1),JSON.stringify(layout));
 await page.locator('.page').first().screenshot({path:path.join(artifactDir,'guide-page1.png')});
 await page.locator('.page').nth(1).screenshot({path:path.join(artifactDir,'guide-page2.png')});
 await page.pdf({path:path.join(artifactDir,'guide-test.pdf'),preferCSSPageSize:true,printBackground:true});
 await page.pdf({path:path.join(artifactDir,'guide-no-backgrounds.pdf'),preferCSSPageSize:true,printBackground:false});
 console.log('Print preview artifacts: '+artifactDir);
 return layout;
}

async function checkSavedNotebookPrint(page, result) {
 await page.setContent(result.portfolioHtml,{waitUntil:'domcontentloaded'});
 await page.evaluate(()=>window.fitAllNotebookPages());
 await assertNotebookPrintColors(page);
 assert.equal(await page.locator('.guide-example').count(),2);
 assert.equal(await page.locator('.fit-warning').count(),0);
}

(async () => {
 const browser = await chromium.launch({channel: 'msedge', headless: true});
 try {
 const page = await browser.newPage({viewport:{width:1000,height:1100}});
 const errors=[];
 await openNotebookGuideTestPage(page, errors);
 const checks = await page.evaluate(() => {
    const praise = 'You used great descriptive words such as "crowded," "peaceful," "calm," and "delicious" that fit your topic really well.';
    const point = 'You also wrote "in the same," which makes your meaning clear, though the natural English phrase is "in common."';
    const categories = {
        'Word Choice':praise,
        'Ideas & Details':'You described the “crowded” bus using specific details.',
        'Grammar':'You used the verb “could” correctly in your question.',
        'Flow':'You varied the rhythm with “Check the map!” and a longer sentence.',
        'Organization':'You organized several steps in a clear order.',
        'Spelling & Punctuation':'You placed the comma correctly after “Try again,” in your dialogue.',
        'Neatness':'You left clear spaces between the words “hard” and “messy.”'
    };
    const results=[];
    for (const [key,example] of Object.entries(categories)) {
        for (const score of [5,8,10,null]) {
            const item = {score, teacherComment:example, noticeRows:[{comment:point}]};
            const before = JSON.stringify(item);
            const feedback = buildStudentFeedbackForCategory(key,item);
            const fresh = getNotebookCategoryPrintData(key,item,false);
            const saved = getNotebookCategoryPrintData(key,feedback,true);
            results.push({key,score,example,teacher:feedback.teacherComment,notebook:fresh.teacherComment,
                tip:fresh.tip,saved:saved.teacherComment,unchanged:before===JSON.stringify(item)});
        }
    }
    return results;
 });
 for(const item of checks){
    assert.equal(item.teacher,item.score===null?'':item.example,item.key+' '+item.score);
    assert.equal(item.notebook,item.teacher);
    assert.equal(item.saved,item.notebook);
    assert.equal(item.tip,'');
    assert(item.unchanged);
 }

 // Verbatim fields from the fictional opinion assessment. No local editing, even when
 // the provider chose an imperfect example or gave a long suggestion.
 const comment = "Your opinion piece starts and ends with a clear plan, but a couple of off-topic details in the middle pause the reader's focus.";
 const tip = "Remove unrelated playground and favorite-food sentences from your middle paragraph so every paragraph does one clear job supporting your opinion about lunch time.";
 const note = 'I loved how thoughtfully you stood up for hungry students in your opinion piece—even offering a clever Monday-and-Tuesday noodle-line plan that any principal would want to read!';
 const sample=await page.evaluate(({comment,tip,note})=>{
    const reply = [
        '**4. Organization:** 7/10', '- Teacher Comment: '+comment, '- Growth Tip: '+tip,
        '**5. Flow:** 7/10', '- Teacher Comment:', '- What I Noticed:', '  - Area: Length',
        '    Comment: Keep this observation separate.', '- Growth Tip: [specific action]',
        '**Your Writing Strength:**', '**Your Grow Goal:** Check My Verbs', '**Try This Next Time:**',
        '**Keep Writing!** '+note
    ].join('\n');
    const detailed=parseDetailedAssessment(reply,'I think our school should gives us ten more minute for lunch.');
    const data={detailed,categoryScores:{Organization:7,Flow:7}};
    const saved={assessment:{version:1,categories:data.categoryScores},detailedFeedback:buildPortfolioDetailedFeedback(data),
        feedbackSummary:buildSessionFeedbackSummary(data),originalText:'A fictional opinion.'};
    const before=JSON.stringify(saved);
    const tree=document.createElement('template');
    function read(html) {
        tree.innerHTML=html;
        return [...tree.content.querySelectorAll('.category')].map(c=>({
            key:c.querySelector('.category-name').textContent,
            comment:c.querySelector('.evidence-block')?.textContent,
            tip:c.querySelector('.tip-block')?.textContent
        }));
    }
    const fresh=read(renderNotebookDetailedAssessment(detailed));
    const restored=read(buildNotebookPrintHtmlFromPortfolioSession('Test',saved));
    const original='<div class="page"><div class="assessment-grid"><div class="category"><div class="evidence-block"><strong>Teacher Comment:</strong> Read “no!” Read “no?”</div><div class="evidence-block"><strong>What I noticed:</strong> Keep this older observation.</div></div></div></div><div class="page"><div class="next-time-guide">Keep page two</div></div>';
    const reprint=refreshNotebookPage2Guide(original,'Test',{});
    return {fresh,restored,summary:saved.feedbackSummary,unchanged:JSON.stringify(saved)===before,
        reprint,review:getNotebookCategoryPrintData('Grammar',{score:null,review:true,teacherComment:comment,growthTip:tip}),
        emptyGuide:renderNotebookPrintGuide(ensureNotebookGuide({detailed:{}}),'')};
 },{comment,tip,note});
 assert.deepEqual(sample.fresh,sample.restored);
 assert.deepEqual(sample.fresh.find(c=>c.key==='Organization'),{key:'Organization',comment:'Teacher Comment: '+comment,tip:'Tip: '+tip});
 const flow=sample.fresh.find(c=>c.key==='Flow');
 assert.equal(flow.comment,undefined);
 assert.equal(flow.tip,undefined);
 assert.equal(sample.summary.closing,note);
 assert.equal(sample.summary.growGoal,'Check My Verbs');
 assert.equal(sample.summary.strength,'');
 assert.equal(sample.summary.nextTime,'');
 assert.equal(sample.emptyGuide,'');
 assert.deepEqual(sample.review,{teacherComment:'',tip:''});
 assert.equal(sample.unchanged,true);
 assert.match(sample.reprint,/Read “no!” Read “no\?”/);
 assert.match(sample.reprint,/Keep this older observation/);
 assert.match(sample.reprint,/Keep page two/);
 const result = await createNotebookGuideAssessment(page);
 assert.doesNotMatch(result.savedSnapshot,/What I noticed:/i);
 assert.match(result.savedSnapshot,/Teacher Comment:/);
 assertNotebookGuideAssessment(result);
 assertNotebookGuideOmissions(result);
 assertNotebookGuideSavedSnapshots(result);
 assert.deepEqual(errors,[]);
 const layout = await checkNotebookPrintPreview(page, result);
 await checkSavedNotebookPrint(page, result);
 console.log(JSON.stringify({passed:true,examples:result.count,areas:result.areas,layout,checks:['candidate parsing','exact source quotes','unchanged and placeholder examples rejected','malformed guide omitted','no synthetic coaching','verbatim model feedback','missing scores','new assessment rendering','saved portfolio rendering','legacy snapshot preservation','two-page print fit','no browser exceptions']}));
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
