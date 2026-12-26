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
  const categories=Object.fromEntries(Object.keys(scores).map(key=>[key,{score:scores[key],evidence:'Your ideas are clear.',growthTip: key==='Flow' ? 'Vary sentence openings.' : key==='Word Choice' ? 'Choose precise vocabulary.' : 'Use past tense.'}]));
  const response='**Writing Title:** A Friendly Dog\n## Notebook Guide Candidate JSON\n```json\n'+JSON.stringify({candidates})+'\n```';
  const parsed=parseDetailedAssessment(response,original,{mainGenre:'Narrative / Story'});
  const data={overall:70,categoryScores:scores,detailed:{categories,notebookGuideCandidates:parsed.notebookGuideCandidates,growGoal:'Improve sentence flow.'},correctedStory:original.replace('I play','I played'),actualWords:24,targetWords:100,sampleStatus:{status:'scorable'},writingGenre:{mainGenre:'Narrative / Story'}};
  const guide=ensureNotebookGuide(data,original);
  const invalid=sanitizeNotebookGuideCandidate({...candidates[0],originalQuote:'A sentence that the student never wrote.'},original,data.writingGenre);
  const generic=sanitizeNotebookGuideCandidate({...candidates[0],nextTimeExample:'Try using stronger words.'},original,data.writingGenre);
  const malformed=parseNotebookGuideCandidatesFromStep3Text('## Notebook Guide Candidate JSON\n{oops',original,data.writingGenre);
  const low=ensureNotebookGuide({sampleStatus:{status:'insufficient'},writingGenre:data.writingGenre},'dog');
  const missing=buildNotebookGuidePriorities({categoryScores:{Flow:4,Grammar:null}});
  if (addStudent('Test Student')!=='Test Student') throw Error('Could not create test student');
  document.getElementById('studentWriting').value=original;
  latestAnalysisData=data;
  data.inputContext=captureCurrentWritingContext();
  fillNotebookSummary();
  const prompt=buildStep3Prompt(data.correctedStory,'',{},100,24,getGradeProfile(),data.writingGenre,original,buildNotebookGuidePriorities(data));
  saveCurrentSessionToPortfolio(data);
  const saved=pendingPortfolioSync && pendingPortfolioSync.sessionData;
  const newSnapshot=document.getElementById('notebookPrintDocument').innerHTML;
  const session={originalText:original,correctedPlainText:data.correctedStory,categoryScores:scores,detailedFeedback:{categories},feedbackSummary:{strength:"Your details help us picture the dog."},notebookGuide:guide,notebookGuideVersion:3,title:'A Friendly Dog',overall:70,writingGenre:'Narrative / Story'};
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
  checkGoal(newSnapshot);
  checkGoal(saved.notebookPrintHtml,savedGoal);
  checkGoal(legacy,savedGoal);
  checkGoal(refreshNotebookPage2Guide(newSnapshot,'Test Student',session),savedGoal);
  const custom='Check my grammar & use <img> as plain text.';
  const customSession={...session,feedbackSummary:{growGoal:custom},categoryScores:{...scores,Grammar:3}};
  const before=JSON.stringify(customSession);
  const customHtml=buildNotebookPrintHtmlFromPortfolioSession('Test Student',customSession);
  checkGoal(customHtml,custom);
  if(JSON.stringify(customSession)!==before || !customHtml.split('EXAMPLE 1')[1].split('EXAMPLE 2')[0].includes('Use past tense')) throw Error('Grow goal example or saved guide changed');
  return {prompt,savedCount:saved && saved.notebookGuide.examples.length,savedSnapshot:saved && saved.notebookPrintHtml,count:guide.examples.length,areas:guide.examples.map(e=>e.page1Connection),parsed:parsed.notebookGuideCandidates.length,invalid,generic,malformed,low,missing,refreshed,legacy,rendered:document.getElementById('notebookPage2Content').innerText,html:buildNotebookPrintDocument(newSnapshot,'Test Student','A Friendly Dog'),portfolioHtml:buildNotebookPrintDocument(reconstructed,'Test Student','A Friendly Dog')};
 });
 return result;
}

function assertNotebookGuideAssessment(result) {
 assert.equal(result.parsed,3);
 assert.match(result.prompt,/Notebook Guide Candidate JSON/);
 assert.match(result.prompt,/one next step.*Grow Goal/i);
 assert.match(result.prompt,/I play with the dog yesterday/);
 assert.equal(result.savedCount,3);
 assert.match(result.savedSnapshot,/Next Time Writing Guide/);
 assert.equal(result.count,3);
 assert.deepEqual(new Set(result.areas),new Set(['Flow','Word Choice','Grammar']));
}

function assertNotebookGuideFallbacks(result) {
 assert.equal(result.invalid,null);
 assert.equal(result.generic,null);
 assert.deepEqual(result.malformed,[]);
 assert.equal(result.low.examples.length,0);
 assert.match(result.low.focusItems[0],/what happened, where it happened, or why it matters/);
 assert.equal(result.missing[0].category,'Flow');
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
    const longRow = praise+' '+point+' In addition, you used "very" several times.';
    const legacy = 'Your word choice is mostly clear, but '+praise.charAt(0).toLowerCase()+praise.slice(1)+' '+longRow;
    const original = '<div class="page"><div class="assessment-grid"><div class="category"><div class="evidence-block"><strong>Teacher Comment:</strong> '+legacy+'</div></div></div></div><div class="page"><div class="next-time-guide">Keep guide</div></div>';
    const reprint = document.createElement('template');
    reprint.innerHTML = refreshNotebookPage2Guide(original,'Test Student',{});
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
        const text = key==='Word Choice' ? longRow : example+' '+example;
        for (const score of [5,8,10]) {
            const item = {score, noticeRows:[{comment:text}]};
            const before = JSON.stringify(item);
            const feedback = buildStudentFeedbackForCategory(key,item);
            const fresh = getNotebookCategoryPrintData(key,item,false);
            const saved = getNotebookCategoryPrintData(key,feedback,true);
            results.push({key,score,example,teacher:feedback.teacherComment,notebook:fresh.teacherComment,
                saved:saved.teacherComment,unchanged:before===JSON.stringify(item)});
        }
    }
    return {old:combineNotebookComment('Your handwriting is mostly clear, but many letters are hard to read. Many letters are hard to read.',[]),
        separate:combineNotebookComment('Your grammar is mostly clear, but some sentences need periods.',[{comment:'Some sentences need periods.'}]),
        genuine:combineNotebookComment('Your grammar is mostly clear, but you need to check your past tense.',[]),
        richer:combineNotebookComment('You use strong verbs. You use strong verbs when the rabbit jumps.',[]),
        results,praise,point,legacy:reprint.content.querySelector('.evidence-block').textContent,
        repetition:combineNotebookComment('You used clear verbs.',[{comment:'You used clear verbs. You used clear verbs. Your verb “sprinted” shows speed.'}]),
        quote:buildTeacherComment('Word Choice',{score:8,teacherComment:'You used “perfect” to describe the sky.'},[{comment:'You used “perfect” to describe the sky.'}]),
        spacing:buildActionGrowthTip('Neatness',{score:8},[{comment:'You wrote “crowded” neatly.'}])};
 });
 for(const item of checks.results){
    assert.equal(item.teacher,item.example,item.key+' '+item.score);
    assert.equal(item.notebook,item.key==='Word Choice'?checks.praise+' '+checks.point:item.example);
    assert.equal(item.saved,item.notebook);
    assert(item.unchanged);
 }
 assert.equal(checks.old,'Many letters are hard to read.');
 assert.equal(checks.separate,'Some sentences need periods.');
 assert.equal(checks.genuine,'Your grammar is mostly clear, but you need to check your past tense.');
 assert.equal(checks.richer,'You use strong verbs when the rabbit jumps.');
 assert.equal(checks.legacy,'Teacher Comment: '+checks.praise+' '+checks.point+' In addition, you used "very" several times.');
 assert.equal(checks.repetition,'You used clear verbs. Your verb “sprinted” shows speed.');
 assert.equal(checks.quote,'You used “perfect” to describe the sky.');
 assert.doesNotMatch(checks.spacing,/finger-width/);
 const sample=await page.evaluate(()=>{
    const draft='Yesterday I get in line at twelve. I sit down at twelve fifteen. The bell ring at twelve twenty.';
    const criticism='A few present-tense verbs appear in sentences about yesterday ("get", "sit", and "ring" instead of "got", "sat", and "rang").';
    const details='Your lunch timeline shows how little time you have to eat.';
    const scores={Grammar:10,'Ideas & Details':8,Flow:7};
    const categories={Grammar:{score:10,evidence:criticism,teacherComment:criticism,
        noticeRows:[{area:'Grammar',comment:criticism}],growthTip:'Check past tense ("got", "sat", "rang") and subject agreement ("teachers say", "nobody misses").'},
        'Ideas & Details':{score:8,teacherComment:details,evidence:details},Flow:{score:7}};
    const detailed={categories,strength:'Ideas & Details (8/10) — '+details,writingGenre:getManualGenreInfo('opinion')};
    polishFeedback({},detailed,draft,draft,null);
    const data={detailed,categoryScores:scores,writingGenre:detailed.writingGenre};
    const pick=()=>chooseWritingStrength(detailed,scores);
    const positive=detailed.strength;
    const lunch='Your real lunch schedule and fair math reply make your opinion piece persuasive and relatable to readers.';
    const selected=chooseWritingStrength({...detailed,strength:'Clear Ideas & Details — '+lunch},scores);
    if (positiveObservation(selected)!==lunch) throw Error('Dropped the provided strength');
    const why='Changing turn, say, and is to past tense shows readers that the storm already happened.';
    const guideText=renderNotebookGuideExamples({examples:[{area:'Grammar',whyThisWorks:why}]},{});
    if (guideText.includes('turn, say') || !guideText.includes('past tense')) throw Error('Too many verbs in the explanation');
    const conventions=getNotebookCategoryPrintData('Spelling & Punctuation',{
      teacherComment:'Check your capitals and apostrophes, like writing "dont" without an apostrophe and "monday" without a capital.',
      growthTip:'Capitalize days like "monday" and "tuesday" in paragraph three.'},true);
    if (conventions.teacherComment.includes('dont') || !conventions.tip.includes('tuesday')) throw Error('Count examples across the comment and tip');
    const timeline='Your minute-by-minute timeline shows how little time is left.';
    if (chooseWritingStrength({...detailed,strength:timeline},scores)!==timeline) throw Error('Reinterpreted a hyphenated word as a category');
    const invented={categories:structuredClone(categories),strength:'Ideas & Details (8/10) — Your vivid “dolphins” detail helps the reader.'};
    polishFeedback({},invented,draft,draft,null);
    if (invented.strength.includes('dolphins')) throw Error('Invented strength');
    const list='You switched between “go”, “went”, and “goes”.';
    if (getNotebookCategoryPrintData('Grammar',{score:9,noticeRows:[{comment:list}]}).teacherComment.includes('goes')) throw Error('Long error list');
    const old='<div class="page"><div class="info-box"><div class="box-label">My Strength</div><p id="notebookStrength">Your ideas are clear. You missed three past tense verbs.</p></div></div><div class="page"><div class="next-time-guide">Keep this guide</div></div>';
    const reprint=refreshNotebookPage2Guide(old,'Test',{});
    if (/missed/.test(reprint) || !reprint.includes('Your ideas are clear.')) throw Error('Mixed saved strength '+reprint);

    detailed.strength='Grammar (10/10) — '+criticism;
    const fallback=pick(),closing=pickTeacherComment(data);
    const shown=getNotebookCategoryPrintData('Grammar',categories.Grammar);
    return {positive,fallback,closing,shown,details};
 });
 assert.equal(sample.positive,sample.details);
 assert.equal(sample.fallback,sample.details);
 assert.doesNotMatch(sample.closing,/strength in Grammar/);
 assert.doesNotMatch(sample.shown.teacherComment,/instead of/);
 assert.match(sample.shown.tip,/past tense|yesterday/i);
 assert.match(sample.shown.tip,/got/i);
 assert.ok((sample.shown.tip.match(/"[^"]+"/g)||[]).length<=2);
 const concise = await page.evaluate(() => {
    const praise='You mix crisp, punchy sentences with longer thoughts.';
    const flow={score:7,teacherComment:praise,patternNotes:[{area:'Sentence length',comment:'The writing uses a mix of sentence lengths. Keep varying the rhythm as you revise.'},{area:'Sentence starters',comment:'Many sentences begin with "i".'}]};
    const sentence='You use “red” for the sky.';
    const other='You use “red” for the sea.';
    const neg='You use “red” for the sky, but not for the sea.';
    const goal='Check your action words for past tense.';
    const note='Your sister might disagree with the plan.';
    const closing=pickTeacherComment({categoryScores:{Grammar:6,Flow:8},detailed:{categories:{Grammar:{score:6,growthTip:goal},Flow:{score:8,teacherComment:note,evidence:note}}}});
    const original = 'Your story uses “the story” twice.';
    if (sanitizeGenreReferenceInFeedback(original,getManualGenreInfo('opinion')) !== 'your opinion piece uses “the story” twice.') throw Error('Changed student quote');
    const contrast=distinctTeacherSentences('You wrote "no!" You wrote "no?" You wrote "no more."');
    return {contrast, praise,printed:getNotebookCategoryPrintData('Flow',flow).teacherComment,
        quotes:combineNotebookComment(sentence,[{comment:other}]), neg:distinctTeacherSentences(sentence+' '+neg),closing};
 });
 assert.equal(concise.printed,concise.praise);
 const notes=await page.evaluate(()=>{
    const data={categoryScores:{Grammar:5,Flow:7},originalText:'The ice melted.',detailed:{categories:{Grammar:{score:5},Flow:{score:7,teacherComment:'You varied your sentences.'}}}};
    const note='The melting ice made me curious. Check if your verbs show when it melted.';
    return [note,...[note,'You varied your sentences.', 'You wrote "the fire".', 'Fix "ran", "came", and "went".',
      'Great job!', 'Fix tense, agreement, spelling, and punctuation.', 'Your ice made me curious. Check your spelling.'].map(s=>{
      data.detailed.keepWriting=s;
      return pickTeacherComment(data);
    })];
 });
 assert.equal(notes[0],notes[1]);
 assert.doesNotMatch(notes.slice(2).join(' '),/varied|fire|went|Great job|agreement|spelling/);
 assert.match(concise.quotes,/sky.*sea/);
 assert.equal(concise.neg.length,2);
 assert.equal(concise.contrast.length,3);
 assert.doesNotMatch(concise.closing,/sister|Check your action words/);
 const examples = await page.evaluate(() => {
    const summary = 'You put the events in a clear order.';
    const detail = 'You describe the bus ride before the picnic.';
    const tip = 'Add a transition.';
    const feedback = {score:8, teacherComment:summary, growthTip:tip,
        noticeRows:[{area:'Order',comment:'The events are in a clear order.'},{area:'Sequence',comment:detail}]};
    const fresh = renderNotebookDetailedAssessment({categories:{Organization:feedback}},true);
    const snapshot = '<div class="page"><div class="assessment-grid"><div class="category">' +
        '<div class="evidence-block"><strong>Teacher Comment:</strong> ' + summary + '</div>' +
        '<div class="evidence-block"><strong>What I noticed:</strong> Sequence: ' + detail + '</div>' +
        '<div class="tip-block"><strong>Tip:</strong> ' + tip + '</div></div></div></div>' +
        '<div class="page"><div class="next-time-guide">Keep page two</div></div>';
    return {fresh, reprint:refreshNotebookPage2Guide(snapshot,'Test Student',{}), summary, detail,
        extended:combineNotebookComment(summary,[{comment:summary+' '+detail}]),
        richer:combineNotebookComment('You used clear details in your story.',[{comment:'You used clear details in your story about camping.'}]),
        review:getNotebookCategoryPrintData('Grammar',{review:true}).teacherComment,
        repeated:combineNotebookComment(summary,[{comment:summary}]),
        missing:combineNotebookComment('',[{comment:detail}]),
        score:combineNotebookComment(summary,[{comment:'You made 3 errors.'}])};
 });
 for (const html of [examples.fresh,examples.reprint]) {
    assert.equal((html.match(/Teacher Comment:/g)||[]).length,1);
    assert(!/What I noticed/i.test(html));
    assert(html.includes(examples.summary+' '+examples.detail),html);
    assert(html.includes('Add a transition.'));
 }
 assert(examples.reprint.includes('Keep page two'));
 assert.equal(examples.extended,examples.summary+' '+examples.detail);
 assert.equal(examples.richer,'You used clear details in your story about camping.');
 assert.match(examples.review,/No grammar score was assigned/);
 assert.equal(examples.repeated,examples.summary);
 assert.equal(examples.missing,examples.detail);
 assert.equal(examples.score,examples.summary);
 const result = await createNotebookGuideAssessment(page);
 assert.doesNotMatch(result.savedSnapshot,/What I noticed:/i);
 assert.match(result.savedSnapshot,/Teacher Comment:/);
 assertNotebookGuideAssessment(result);
 assertNotebookGuideFallbacks(result);
 assertNotebookGuideSavedSnapshots(result);
 assert.deepEqual(errors,[]);
 const layout = await checkNotebookPrintPreview(page, result);
 await checkSavedNotebookPrint(page, result);
 console.log(JSON.stringify({passed:true,examples:result.count,areas:result.areas,layout,checks:['candidate parsing','exact source quotes','generic advice rejection','malformed response fallback','low sample coaching','missing scores','new assessment rendering','saved portfolio rendering','legacy snapshot preservation','two-page print fit','no browser exceptions']}));
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
