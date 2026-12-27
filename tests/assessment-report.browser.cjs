// Run in Edge with local assets, a fresh profile and fictional replies only.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const {chromium} = require('./support/previous-workspace');
const local = require('./support/local-app-route');
const root = path.resolve(__dirname,'..');
const cases = [], examples = [];
const sample = "I don't like cold water in my shoes. My sister likes to walk in the mud. We always wash our feet before we go inside the house and have a snack with Mom after we finish playing outside together.";
const paper = 'Yesterday I was playing in the park with my family and we played near the big trees. My sister brought a red ball and we took turns throwing it to each other. We ate lunch in the shade and watched the birds on the grass.';
function check(name, fn) {
    try { fn(); cases.push({name,passed:true}); }
    catch(e){ cases.push({name,passed:false,error:e.message.slice(0,240)}); console.error(name,e.message.slice(0,160)); }
}
(async()=>{
    const browser=await chromium.launch({channel:'msedge'});
    const ctx=await browser.newContext(), errors=[];
    await ctx.route('**/*',r=>local(r,root));
    const p=await ctx.newPage();
    p.on('pageerror',e=>errors.push(e.message));
    p.on('dialog',d=>d.dismiss());
    try {
        await p.goto('http://127.0.0.1:8765/');
        const metrics=await p.evaluate(sample=>{
            const speech="Birds fly high over green mountains at dawn. Fish swim beneath wide bridges near sunset. Frogs jump next to long quiet creeks at noon without much noise or any sign of heavy rain just before dawn on Friday or Saturday.";
            const tests=[sample,sample.replace("'","’"),sample.replace("cold","very cold")];
            return {
                speech:['"'+speech+'"','“'+speech+'”'].map(t=>getSampleStatusData(t,GRADE_PROFILES[5]).status),
                status:tests.map(t=>{const v=getSampleStatusData(t,GRADE_PROFILES[5]);return [v.wordCount,v.sentenceCount,v.status]}),
                lengths:getSentenceLengths('Dr. J. Lee paid $3.50.\n“José can’t go,” she said. A red-tailed bird flew.'),
                list:getSampleStatusData('apples, bananas, grapes, pears, figs, lemons, limes, dates, berries, cherries').status,
                title:splitSentences('A Day Out\n\nI ran. She waited.').length,
                fallback:Object.values(GRADE_PROFILES).map(g=>{
                    const n=Math.round(g.sampleStatusMinWords.scorable*g.strongWordFallbackMultiplier);
                    return getSampleStatusData('I like '+ 'blue '.repeat(n-3)+'birds.',g).status;
                })
            };
        },sample);
        check('apostrophes and Grade 5 boundary',()=>assert.deepEqual(metrics.status,[[39,3,'limited'],[39,3,'limited'],[40,3,'scorable']]));
        check('initials, decimals, speech, accented words and hyphens',()=>assert.deepEqual(metrics.lengths,[5,5,4]));
        check('curly and straight closing quotes',()=>assert.deepEqual(metrics.speech,['scorable','scorable']));
        check('list and title',()=>assert.deepEqual([metrics.list,metrics.title],['insufficient',2]));
        check('long sample exception at every grade',()=>assert(metrics.fallback.length && metrics.fallback.every(s=>s==='scorable')));
        const pairs=[
            ['José met a red-tailed hawk at 3:30 p.m. It cost $3.50.',null,0],
            ['We was play outside.','We **were** **playing** outside.',1],
            ['I I ran home.','I ran home.',1],
            ['I ran home.','I ran home!',0],
            ['She say I go home.','She said, "I went home."',1],
            ['I read.','I often read.',1],
            ['I can’t stay.',"I can't stay.",0],
            ['A <b>cat</b> & a dog.',null,0]
        ];
        for(const [a,b,n] of pairs){
            const out=await p.evaluate(([a,b])=>{
                const parsed=parseStep1(b,a,0);
                const div=document.createElement('div');
                div.innerHTML=renderCorrected(a,parsed.correctedStory);
                return [div.textContent,parsed.errorCounts.grammar,!!div.querySelector('b,script,img'),parsed.corrections?.edits];
            },[a,b||a]);
            check('correction '+a,()=>{
                const plain=(b||a).replaceAll('**','');
                assert.deepEqual(out.slice(0,3),[plain,n,false]);
                assert(Array.isArray(out[3]));
                for(const e of out[3]){
                    assert.equal(a.slice(e.from,e.to),e.before);
                    assert.equal(plain.slice(e.start,e.end),e.after);
                }
            });
        }
        const extra=await p.evaluate(()=>{
            const pairs=[
                ['I dont like apples.',"I don't like apples."],
                ['i can see jose.','I can see Jose.'],
                ['I walked home. It was so cold. I wished I could stay.','I walked home. It rained. I wished I could stay.'],
                ['We was surprise.','We were surprised.'],
                ['The water was not blue.','The water was blue.'],
                ['They go home.','They **go** home.'],
                ['Use two same cups.','Use two cups that are the same.'],
                ['Use two same cups.','Use two cups.'],
                ['Use two blue cups.','Use two cups that are green.']
            ];
            return pairs.map(([a,b])=>{
                const c=compareCorrection(a,b);
                return [c.groups.length,c.edits.map(e=>e.type),!!c.review];
            });
        });
        check('conventions and ambiguous rewrites',()=>assert.deepEqual(extra,[
            [0,['punctuation'],false],[0,['capitalization','capitalization'],false],[0,['review'],true],
            [1,['grammar'],false],[0,['review'],true],[0,[],false],
            [1,['grammar'],false],[0,['review'],true],[1,['review','grammar'],true]
        ]));
        const verb=paper.replace('was playing','were play');
        const specs=[
            ['Complete',paper,paper],['Straight',sample,sample],['Curly',sample.replace("'","’"),sample.replace("'","’")],
            ['One span',verb,paper.replace('was playing','**was playing**')],
            ['Split spans',verb,paper.replace('was playing','**was** **playing**')],
            ['No spans','  '+verb,paper],['Misleading spans',verb,paper.replace('trees','**trees**')],
            ['Repeated word',paper.replace('my family','my my family'),paper],
            ['Removed clause',paper,paper.replace(' and we played near the big trees','')],
            ['Punctuation',paper,paper.replace('trees.','trees!')],
            ['Missing score',paper,paper],
            ['Verbatim',paper+' José saw a red-tailed hawk at 3:30 p.m. It cost $3.50.',null]
        ];
        for(const [name,text,reply] of specs){
            await p.evaluate(()=>{localStorage.clear();sessionStorage.clear()});
            await p.reload();
            const out=await p.evaluate(async ({name,text,reply})=>{
                const el=id=>document.getElementById(id);
                addStudent('Pip');el('apiKeyInput').value='fictional';
                el('studentWriting').value=text;el('studentWriting').dispatchEvent(new Event('input',{bubbles:true}));
                const answers=[reply||text,'**Quick Rubric:**\n'+CATEGORY_KEYS.map(k=>'- '+k+': '+(name==='Missing score'&&k==='Word Choice'?'Missing':'8/10')+' - Clear events.').join('\n'),
                    CATEGORY_KEYS.map((k,i)=>'**'+(i+1)+'. '+k+':** '+(name==='Missing score'&&k==='Word Choice'?'Missing':'8/10')+'\n- Evidence: You describe what happened.\n- Growth Tip: Add a detail about the setting.').join('\n')];
                window.fetch=async()=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:answers.shift()}}]}));
                await requestWritingAnalysis();
                const data=latestAnalysisData,pending=getPendingPortfolioSync()?.sessionData;
                if(!pending)return {name,error:el('analysisError').innerText};
                fillNotebookSummary();
                const screen=el('overallScore').textContent, print=el('notebookOverallScore').textContent;
                const ok=commitPendingPortfolioSync(),record=getPortfolioData().Pip;
                const saved=record?.sessions[0];
                if(!ok||!saved)return {name,error:'commit'};
                const csv=buildStudentSessionsCsv('Pip',record);
                const live=el('studentPanelLiveWordCount').textContent;
                const html=buildStudentPortfolioHtml('Pip',record,'2026');
                const snapshot=saved.notebookPrintHtml;
                const rebuilt=buildNotebookPrintHtmlFromPortfolioSession('Pip',saved);
                const doc=buildNotebookPrintDocument(snapshot,'Pip',saved.title,{});
                const score=data.overall==null?data.sampleStatus.label:data.overall+'%';
                return {name,text,reply:reply||text,csv,live,words:data.actualWords,overall:data.overall,grammar:data.categoryScores.Grammar,
                    groups:data.grammarAudit?.totalErrors,corrected:saved.correctedPlainText,report:data.assessment,
                    screen,print,preview:snapshot.includes(score),rebuilt:rebuilt.includes(score),exported:html.includes(score),
                    reconstruction:!rebuilt.includes('before printable notebook snapshots') &&
                        (data.overall==null || rebuilt.includes(saved.detailedFeedback.categories.Grammar.teacherComment)),
                    card:renderWftPortfolioSessionCardHtml('Pip',saved,0).includes('Removed'),
                    pending:pending.overall,saved:saved.overall,history:portfolioScoreHistory(record.sessions).overalls,
                    same:JSON.stringify(data.assessment)===JSON.stringify(saved.assessment),doc};
            },{name,text,reply});
            if(process.env.WFT_GALLERY && out.doc)fs.writeFileSync(path.join(process.env.WFT_GALLERY,name+'.html'),out.doc);
            delete out.doc;
            await p.reload();
            const stored=await p.evaluate(()=>getPortfolioData().Pip?.sessions[0]);
            examples.push(out);
            check(name+' report and reopen',()=>{
                assert(!out.error,out.error);
                assert.equal(out.corrected,(reply||text).replaceAll('**',''));
                assert.equal(out.report.version,1);
                assert.equal(out.live,out.words+' words');
                const counts=out.report.counts;
                const practice=out.report.status==='practice';
                assert(out.csv.includes(','+counts.words+','+(practice?'':counts.correctedWords)+','));
                assert(out.csv.includes((practice?'Practice only':out.overall==null?'Partial feedback':'Scored')+','));
                if (!practice) assert(out.csv.includes(JSON.stringify(out.report.categories).replaceAll('"','""')));
                if (name==='Removed clause' || name==='Repeated word') assert(out.card);
                for (const edit of stored.assessment.edits) {
                    assert.equal(stored.originalText.slice(edit.from,edit.to),edit.before);
                    assert.equal(stored.correctedPlainText.slice(edit.start,edit.end),edit.after);
                }
                assert.equal(out.report.status, ['Straight','Curly'].includes(name)?'practice':['Removed clause','Missing score'].includes(name)?'partial':'complete');
                assert(out.same);assert.deepEqual(stored.assessment,out.report);
                assert.deepEqual([out.pending,out.saved,stored.overall],[out.overall,out.overall,out.overall]);
                assert.deepEqual(stored.categoryScores,out.report.categories);
                if(out.report.status!=='practice'){
                    assert.deepEqual(out.history,[out.overall]);
                    assert.equal(out.screen,out.print);
                    assert(out.preview && out.rebuilt && out.exported && out.reconstruction);
                }
            });
        }
        check('one correction regardless of provider emphasis',()=>{
            const v=examples.slice(3,7);
            for(const x of v)assert.deepEqual([x.groups,x.grammar,x.overall],[1,v[0].grammar,v[0].overall]);
        });
        check('ambiguous removal withholds grammar and overall',()=>{
            const x=examples.find(x=>x.name==='Removed clause');
            assert.deepEqual([x.grammar,x.overall],[null,null]);
            assert(x.report.review.includes('and we played near the big trees'));
        });
        check('no uncaught errors',()=>assert.deepEqual(errors,[]));
    } finally {await browser.close()}
    if(process.env.WFT_TEST_REPORT)fs.writeFileSync(process.env.WFT_TEST_REPORT,JSON.stringify({cases,examples},null,2));
    console.log(cases.filter(c=>c.passed).length+'/'+cases.length);
    if(cases.some(c=>!c.passed)) process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});
