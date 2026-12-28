// Synthetic replies only. Exercise the real UI, response parser, guarded retry and local commit.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium} = require('./support/previous-workspace');
const local = require('./support/local-app-route');
const root = path.resolve(__dirname, '..');
const cases = [];
async function check(name, run) {
    try { await run(); cases.push({name, passed:true}); }
    catch (e) { cases.push({name, passed:false, error:e.message.slice(0,255)}); console.error(name, e.message.slice(0,230)); }
}

(async () => {
    const browser = await chromium.launch({channel:'msedge'});
    const context = await browser.newContext();
    const errors = [];
    await context.route('**/*', r => local(r,root));
    const page = await context.newPage();
    page.on('pageerror', e=>errors.push(e.message));
    page.on('dialog', d=>d.dismiss());
    await page.goto('http://127.0.0.1:8765/');
    async function fresh() {
        await page.evaluate(()=>{localStorage.clear();sessionStorage.clear()});
        await page.reload();
        await page.evaluate(()=>{
            addStudent('Robin'); addStudent('Pip');
            window.el = id=>document.getElementById(id);
            window.typePaper = text=>{el('studentWriting').value=text;el('studentWriting').dispatchEvent(new Event('input',{bubbles:true}))};
            window.paper = 'Yesterday I went to the park with my family and we played near the big trees. My sister brought a red ball and we took turns throwing it to each other. We ate lunch in the shade and watched the birds on the grass.';
            typePaper(paper);
            el('apiKeyInput').value='synthetic-only';
            window.quick='**Quick Rubric:**\n'+CATEGORY_KEYS.map(k=>'- '+k+': 8/10 - Details support your main idea.').join('\n');
            window.detail=CATEGORY_KEYS.map((k,i)=>'**'+(i+1)+'. '+k+':** 8/10\n- Evidence: You describe the red ball.\n- Growth Tip: Add a detail about the park.').join('\n');
            window.calls=0; window.answers=[];
            window.fetch=async ()=>{
                const value=answers[calls++];
                const choice=typeof value === 'object' ? value : {message:{content:value || ''},finish_reason:'stop'};
                return new Response(JSON.stringify({choices:[choice]}));
            };
            window.practice=async()=>{typePaper('A fish swam by.');await requestWritingAnalysis()};
        });
    }
    try {
        for(const [mode,expected] of [['refused',1],['length',1],['empty',1],['no rubric',2],['unsupported mark',2],['range',2],['second rating',2],['conflicting marks',2],['no detail',3],['truncated detail',3]]) {
            await check(mode,async()=>{
                await fresh();
                const result=await page.evaluate(async mode=>{
                    const truncated={message:{content:paper.split('.')[0]+'.'},finish_reason:'length'};
                    answers=[paper,quick,detail];
                    if(mode==='refused') answers.fill('Sorry, I cannot grade this.');
                    if(mode==='length') answers[0]=truncated;
                    if(mode==='empty') answers.unshift('');
                    if(mode==='no rubric') answers[1]=answers[2]='No rubric available.';
                    if(mode==='range') answers[1]=quick.replace('Flow: 8/10','Flow: 8-9/10');
                    if(mode==='second rating') answers[1]=quick.replace('Flow: 8/10','Flow: 8/10 - 6/10');
                    if(mode==='unsupported mark') answers[1]=quick.replace('Word Choice: 8/10 - Details support your main idea.','Word Choice: 10/10');
                    if(mode==='conflicting marks') answers[1]=quick+'\n- Flow: 4/10 - Repetition.';
                    if(mode==='no detail') answers[2]='I cannot provide a score.';
                    if(mode==='truncated detail') answers[2]={...truncated,message:{content:detail}};
                    await requestWritingAnalysis();
                    return [calls,!!latestAnalysisData,!!getPendingPortfolioSync(),el('studentWriting').value===paper,
                        !el('analysisIssue').hidden,el('analysisRetry')?.hidden===false];
                },mode);
                assert.deepEqual(result,[expected,false,false,true,true,true]);
            });
        }
        await check('score-only feedback never publishes a report and retries only the comments',async()=>{
            await fresh();
            assert.deepEqual(await page.evaluate(async()=>{
                answers=[paper,quick,'**1. Grammar:** 8/10','**1. Grammar:**\n- Teacher Comment: 8/10\n- Growth Tip: **8/10**',detail];
                await requestWritingAnalysis();
                return [calls,!!latestAnalysisData,!!getPendingPortfolioSync(),el('analysisRetry').hidden,el('studentWriting').value===paper];
            }),[3,false,false,false,true]);
            await page.evaluate(()=>retryWritingStep());
            assert.deepEqual(await page.evaluate(()=>[calls,!!latestAnalysisData,!!getPendingPortfolioSync()]),[4,false,false]);
            await page.locator('#analysisRetry').click();
            await page.waitForFunction(()=>!isAnalyzing && !!latestAnalysisData,null,{timeout:5000});
            assert.deepEqual(await page.evaluate(()=>[calls,latestAnalysisData.overall,!!getPendingPortfolioSync()]),[5,71,true]);
            assert.match(await page.locator('#growGoalBox').innerText(),/missing/i);
            assert.doesNotMatch(await page.locator('#analysisAnnouncement').textContent(),/Waiting to save|Report ready/i);
            assert.match(await page.locator('#analysisAnnouncement').textContent(),/incomplete/i);
        });
        await check('only retry the failed detail step',async()=>{
            await fresh();
            const result=await page.evaluate(async()=>{
                answers=[paper,quick,'',detail];
                await requestWritingAnalysis();
                el('analysisRetry').click();
            });
            await page.waitForFunction(()=>!isAnalyzing && !!latestAnalysisData,null,{timeout:5000});
            assert.deepEqual(await page.evaluate(()=>[calls,latestAnalysisData.overall,!!getPendingPortfolioSync()]),[4,71,true]);
        });
        await check('new analysis cannot inherit a previous retry',async()=>{
            await fresh();
            assert.deepEqual(await page.evaluate(async()=>{
                answers=[paper,quick,'', '',paper,quick,detail];
                await requestWritingAnalysis();
                await requestWritingAnalysis();
                const newPhase=writingRetry.phase;
                await retryWritingStep();
                return [newPhase,calls,latestAnalysisData.overall];
            }),['correction',7,71]);
        });
        await check('editing and reverting the paper invalidates a retry',async()=>{
            await fresh();
            assert.deepEqual(await page.evaluate(async()=>{
                answers=[paper,quick,'',detail];
                await requestWritingAnalysis();
                typePaper(paper+' Changed.');typePaper(paper);
                await retryWritingStep();
                return [calls,!!latestAnalysisData,!!getPendingPortfolioSync()];
            }),[3,false,false]);
        });
        await check('changed student cannot reuse retry',async()=>{
            await fresh();
            assert.deepEqual(await page.evaluate(async()=>{
                answers=[paper,quick,'No rubric available.'];
                await requestWritingAnalysis();
                el('studentSelect').value='Robin';el('studentSelect').dispatchEvent(new Event('change'));
                el('analysisRetry').click();
                return [selectedStudent,calls,!!latestAnalysisData,!!getPendingPortfolioSync()];
            }),['Robin',3,false,false]);
        });
        await check('explicit missing survives print, save, export and reload ungraded',async()=>{
            await fresh();
            const result=await page.evaluate(async()=>{
                answers=[paper,quick.replace('Word Choice: 8/10','Word Choice: Missing'),detail];
                await requestWritingAnalysis();
                fillNotebookSummary();
                const pending=getPendingPortfolioSync().sessionData;
                const ok=commitPendingPortfolioSync();
                const entry=getPortfolioData().Pip;
                return [latestAnalysisData.overall,latestAnalysisData.categoryScores['Word Choice'],
                    el('overallScore').textContent,el('notebookOverallScore').textContent,pending.overall,ok,
                    entry.sessions[0].overall,portfolioScoreHistory(entry.sessions).overalls,
                    buildStudentPortfolioHtml('Pip',entry,'2026').includes('Partial feedback')];
            });
            assert.deepEqual(result,[null,null,'Partial feedback','Partial feedback',null,true,null,[null],true]);
            await page.reload();
            assert.equal(await page.evaluate(()=>getPortfolioData().Pip.sessions[0].overall),null);
        });
        await check('removing a negation withholds grades and saves the reason',async()=>{
            await fresh();
            const result=await page.evaluate(async()=>{
                typePaper(paper+' The water was not blue.');
                answers=[paper+' The water was blue.',quick,detail];
                await requestWritingAnalysis();
                fillNotebookSummary();
                const report=latestAnalysisData.assessment;
                return [report.basis.Grammar.source,report.categories.Grammar,report.overall,
                    report.review,el('notebookDetailedAssessment').textContent,commitPendingPortfolioSync()];
            });
            assert.deepEqual(result.slice(0,3),['review',null,null]);
            assert.match(result[3],/Removed “not”.*withheld/);
            assert.match(result[4],/GrammarMissingSpelling/);
            assert.doesNotMatch(result[4],/check the correction with your teacher/i);
            assert.equal(result[5],true);
            await page.reload();
            assert.equal(await page.evaluate(()=>getPortfolioData().Pip.sessions[0].assessment.review),result[3]);
        });
        await check('reserved names rejected, similar spelling allowed',async()=>{
            await fresh();
            assert.deepEqual(await page.evaluate(()=>{
                ['updatedAt','syncMeta','__syncMeta','lastSyncedAt','lastSyncStatus','_meta','UpdatedAt','Chris'].forEach(n=>addStudent(n));
                return students.slice().sort();
            }),['Chris','Pip','Robin','UpdatedAt']);
        });
        await check('reserved names block rename and the entire imported list',async()=>{
            await fresh();
            await page.evaluate(async()=>{
                window.nameWarnings=[];
                window.alert=msg=>nameWarnings.push(msg);
                renderStudentList();
                wftTextInput=async()=>'syncMeta';
                await renameStudent('Pip');
            });
            await page.locator('#importFile').setInputFiles({
                name:'students.csv',mimeType:'text/csv',buffer:Buffer.from('Jess, lastSyncStatus, Lea')
            });
            await page.waitForFunction(()=>nameWarnings.length>=2,null,{timeout:5000});
            const result=await page.evaluate(()=>[students.slice().sort(),nameWarnings]);
            assert.deepEqual(result[0],['Pip','Robin']);
            assert.match(result[1][0],/syncMeta.*reserved/);
            assert.match(result[1][1],/lastSyncStatus.*reserved/);
        });
        await check('old collision stays untouched and recoverable',async()=>{
            await fresh();
            const raw=await page.evaluate(()=>{
                const raw=JSON.stringify({updatedAt:{sessions:[{id:'old',originalText:paper}]}});
                wftLocal.setItem('wft_portfolio',raw);
                return raw;
            });
            await page.reload();
            assert.deepEqual(await page.evaluate(()=>[wftLocal.getItem('wft_portfolio'),!!wftIdentityFailure,
                buildWftEmergencyBackupObject().contents.wft_portfolio.updatedAt.sessions[0].id]),[raw,true,'old']);
        });
        for(const mode of ['lost','wrong content','wrong owner','lost clear']) {
            await check('commit rejects '+mode,async()=>{
                await fresh();
                const result=await page.evaluate(async mode=>{
                    await practice();
                    const write=wftLocal.setItem, remove=wftLocal.removeItem;
                    let once=true;
                    wftLocal.setItem=function(k,v){
                        if(k==='wft_portfolio' && once) {
                            once=false;
                            if(mode==='lost')return;
                            const obj=JSON.parse(v),s=obj.Pip.sessions[0];
                            if(mode==='wrong content')s.originalText='different';
                            if(mode==='wrong owner')s.studentId='other';
                            v=JSON.stringify(obj);
                        }
                        return write.call(this,k,v);
                    };
                    if(mode==='lost clear')wftLocal.removeItem=function(k){if(k!==PENDING_PORTFOLIO_SYNC_KEY)return remove.call(this,k)};
                    const ok=commitPendingPortfolioSync(), kept=!!getPendingPortfolioSync();
                    wftLocal.setItem=write;wftLocal.removeItem=remove;
                    const retry=commitPendingPortfolioSync();
                    return [ok,kept,retry,getPortfolioData().Pip?.sessions.length];
                },mode);
                assert.deepEqual(result,[false,true,true,1]);
            });
        }
        for (const replacement of [false,true]) {
            await check('resume interrupted cleanup, replacement '+replacement,async()=>{
                await fresh();
                await page.evaluate(async replacement=>{
                    await practice();
                    if (replacement) {
                        const old=getPendingPortfolioSync().sessionData.id;
                        if(!commitPendingPortfolioSync()) throw Error('Initial commit failed');
                        activePortfolioReassessmentSource={sourceStudentName:'Pip',sourceSessionId:old};
                        typePaper('Another fish swam by.');
                        await requestWritingAnalysis();
                    }
                    const raw=wftLocal.getItem(PENDING_PORTFOLIO_SYNC_KEY);
                    if (!commitPendingPortfolioSync()) throw Error('Commit failed');
                    wftLocal.setItem(PENDING_PORTFOLIO_SYNC_KEY,raw);
                },replacement);
                await page.reload();
                assert.deepEqual(await page.evaluate(()=>[commitPendingPortfolioSync(),!!getPendingPortfolioSync(),
                    getPortfolioData().Pip.sessions.map(s=>s.originalText)]),[true,false,[replacement?'Another fish swam by.':'A fish swam by.']]);
            });
        }
        await check('silent loss of pending record never claims durable save',async()=>{
            await fresh();
            assert.deepEqual(await page.evaluate(async()=>{
                const set=wftLocal.setItem;
                wftLocal.setItem=(k,v)=>{if(k!==PENDING_PORTFOLIO_SYNC_KEY)set(k,v)};
                await practice();
                return [pendingPortfolioSyncPersistence,!!getPendingPortfolioSync()];
            }),['memory',true]);
        });
        await check('do not overwrite a peer edit with unchanged ID',async()=>{
            await fresh();
            assert.deepEqual(await page.evaluate(async()=>{
                await practice();
                const other=JSON.parse(wftLocal.getItem(PENDING_PORTFOLIO_SYNC_KEY));
                other.sessionData.feedbackSummary={strength:'Other tab'};
                wftLocal.setItem(PENDING_PORTFOLIO_SYNC_KEY,JSON.stringify(other));
                return [commitPendingPortfolioSync(),JSON.stringify(other)===wftLocal.getItem(PENDING_PORTFOLIO_SYNC_KEY)];
            }),[false,true]);
        });
        await check('long off-topic reply and long prefix are not corrections',async()=>{
            await fresh();
            assert.deepEqual(await page.evaluate(()=>[
                'The computer cannot process a long request because the incoming service is unavailable. Please try later or choose a different model for analysis.',
                paper.slice(0,paper.lastIndexOf(' We ate'))
            ].map(value=>{try{requireCorrection(value,paper);return false}catch{return true}})),[true,true]);
        });
        await check('manual extraction checks the original revision',async()=>{
            await fresh();
            assert.equal(await page.evaluate(async()=>{
                selectedImages=[{name:'page.png',dataUrl:'data:image/png;base64,AAAA'}];
                syncSelectedImageState();
                typePaper('');
                let release;
                callOpenRouterImage=()=>new Promise(r=>{release=r});
                const run=extractTextFromSelectedImage(false);
                await Promise.resolve();
                typePaper('Another revision');typePaper('');
                release('Old page');
                try{await run}catch{}
                return el('studentWriting').value;
            }),'');
        });
        await check('fresh grades, comment-only retry, comparison and saved review',async()=>{
            await fresh();
            await page.evaluate(async()=>{
                window.prose=detail.replaceAll(' 8/10','').replaceAll('Evidence:','Teacher Comment:');
                answers=[paper,quick,prose, '**1. Clear Ideas & Details:**', prose.replace('the red ball','your sister'),
                    paper,quick.replace('Word Choice: 8','Word Choice: 4'),detail,
                    paper,quick.replace('Word Choice: 8','Word Choice: 4'),detail,prose];
                await requestWritingAnalysis();
            });
            const snapshot=()=>page.evaluate(()=>({calls,original:el('studentWriting').value,
                id:getPendingPortfolioSync()?.sessionData.id,marks:latestAnalysisData?.categoryScores,
                grade:latestAnalysisData?.overall,comment:latestAnalysisData?.detailed.categories['Ideas & Details'].teacherComment}));
            const first=await snapshot();
            assert.equal(first.comment,'You describe the red ball.');
            assert.equal(first.calls,3);
            const click=async text=>page.getByRole('dialog').getByRole('button',{name:text,exact:true}).click({timeout:5000});
            const run=async action=>{
                await page.locator('#analyzeBtn').click();
                await click(action);
            };
            const wait=async()=>page.waitForFunction(()=>!isAnalyzing,null,{timeout:7000});
            assert.ok(await page.locator('#assessmentActions').isVisible());
            await page.locator('#regenerateFeedbackBtn').click();
            await page.waitForFunction(()=>calls===4 && !isAnalyzing,null,{timeout:7000});
            assert.deepEqual(await snapshot(),{...first,calls:4});
            await page.locator('#analysisRetry').click({timeout:5000});
            // The retry acquires a browser lock asynchronously before isAnalyzing flips.
            await page.waitForFunction(()=>calls===5 && !isAnalyzing,null,{timeout:10000});
            const second=await snapshot();
            assert.notEqual(second.id,first.id);
            assert.deepEqual(second,{...first,calls:5,id:second.id,comment:'You describe your sister.'});
            await page.locator('#reassessWritingBtn').click();
            await page.getByText('Compare grades',{exact:true}).waitFor({timeout:5000});
            assert.match(await page.locator('.wft-confirm-body').textContent(),/Word Choice\s+8 → 4/);
            await click('Keep previous report');
            await wait();
            assert.equal(await page.locator('#analysisAnnouncement').textContent(),'');
            assert.deepEqual(await snapshot(),{...second,calls:8});
            await run('Reassess Writing');
            await click('Use new assessment');
            await wait();
            const third=await snapshot();
            assert.equal(third.calls,11);
            assert.equal(third.marks['Word Choice'],4);
            assert.ok(third.grade<first.grade);
            await page.evaluate(async()=>{
                if(!await commitPendingPortfolioSync()) throw Error('commit');
                window.loadingReview=reassessPortfolioSession(selectedStudent,latestAnalysisData.portfolioSessionId);
            });
            await click('Load for Reassessment');
            await page.evaluate(()=>loadingReview);
            assert.equal(await page.locator('#assessmentOwner').textContent(),'Reopened draft for '+await page.evaluate(()=>selectedStudent));
            await page.locator('#regenerateFeedbackBtn').click({timeout:5000});
            await page.waitForFunction(()=>calls===12 && !isAnalyzing,null,{timeout:7000});
            const saved=await snapshot();
            assert.deepEqual(saved.marks,third.marks);
            assert.equal(saved.calls,12);
            assert.equal(await page.evaluate(()=>getPendingPortfolioSync().replaceSource.sourceSessionId),third.id);
            assert.equal(await page.evaluate(async()=>await commitPendingPortfolioSync() && getPortfolioData()[selectedStudent].sessions.length),1);
        });
        await check('a shortened draft cannot silently replace a partial assessment',async()=>{
            await fresh();
            await page.evaluate(async()=>{
                answers=[paper,quick.replace('Word Choice: 8/10','Word Choice: Missing'),detail];
                await requestWritingAnalysis();
                const session=getPendingPortfolioSync().sessionData;
                if(session.overall!==null || !await commitPendingPortfolioSync()) throw Error('partial setup');
                window.restore=reassessPortfolioSession(selectedStudent,session.id);
            });
            await page.getByRole('button',{name:'Load for Reassessment'}).click({timeout:5000});
            await page.evaluate(()=>restore);
            await page.locator('#studentWriting').fill('A fish swam by.');
            await page.locator('#analyzeBtn').click();
            await page.locator('.wft-confirm-ok').click({timeout:5000});
            await page.getByText('Compare grades',{exact:true}).waitFor({timeout:5000});
            assert.match(await page.locator('.wft-confirm-body').textContent(),/Organization\s+8 → —/);
            await page.getByRole('button',{name:'Keep previous report'}).click();
            assert.deepEqual(await page.evaluate(()=>[calls,!!getPendingPortfolioSync(),
                getPortfolioData()[selectedStudent].sessions[0].categoryScores.Organization]),[3,false,8]);
        });
        await check('pending report actions survive reload and cannot silently rescore',async()=>{
            await fresh();
            const marks=await page.evaluate(async()=>{
                answers=[paper,quick,detail];
                await requestWritingAnalysis();
                return latestAnalysisData.categoryScores;
            });
            await page.reload();
            await page.locator('#regenerateFeedbackBtn').waitFor({timeout:7000});
            await page.evaluate(()=>{
                window.attempts=[];
                callOpenRouter=async()=>{attempts.push(activeAnalysisContext.phase);return '**2. Grammar:**\n- Teacher Comment: The verbs show when you played.'};
                document.getElementById('grammarStrictness').value='5';
                syncUiState();
            });
            assert.ok(await page.locator('#regenerateFeedbackBtn').isDisabled());
            assert.ok(await page.locator('#reassessWritingBtn').isEnabled());
            await page.evaluate(()=>requestWritingAnalysis('regenerate'));
            assert.deepEqual(await page.evaluate(()=>attempts),[]);
            await page.evaluate(()=>{
                document.getElementById('grammarStrictness').value=String(getPendingPortfolioSync().sessionData.assessmentPolicy.grammarStrictness);
                syncUiState();
            });
            await page.locator('#regenerateFeedbackBtn').click({timeout:5000});
            await page.waitForFunction(()=>attempts.length && !isAnalyzing,null,{timeout:7000});
            assert.deepEqual(await page.evaluate(()=>[attempts,latestAnalysisData?.categoryScores,document.activeElement.id]),
                [['detailed feedback'],marks,'reviewHeading']);
        });
        await check('changed settings, text or photo cannot reuse grading',async()=>{
            await fresh();
            assert.deepEqual(await page.evaluate(async()=>{
                answers=[paper,quick,detail];
                await requestWritingAnalysis();
                const input=captureCurrentWritingContext(), policy=captureAssessmentPolicy(), saved=getPendingPortfolioSync().sessionData;
                return [canRegenerate(saved,input,policy),canRegenerate(saved,{...input,writingText:paper+'!'},policy),
                    canRegenerate(saved,{...input,images:[{dataUrl:'new'}]},policy),
                    ...['targetWords','genreChoice','grammarStrictness','neatnessActive','gradeProfileVersion'].map(k=>
                        canRegenerate(saved,input,{...policy,[k]:'changed'}))];
            }),[true,false,false,false,false,false,false,false]);
        });
        await check('no page errors',async()=>assert.deepEqual(errors,[]));
    } finally {await browser.close()}
    if(process.env.WFT_TEST_REPORT)fs.writeFileSync(process.env.WFT_TEST_REPORT,JSON.stringify({cases},null,2));
    console.log(cases.filter(x=>x.passed).length+'/'+cases.length+' passed');
    if(cases.some(x=>!x.passed))process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});
