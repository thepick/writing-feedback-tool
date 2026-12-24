// Run from the repository root. Preview locally with --preview. No site
// build tools, student data, test fixtures or credentials enter this tree.
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const repo = 'thepick/writing-feedback-tool';
const branch = 'wft-pages';
const preview = process.argv[2] === '--preview';
const run = (command, args, options={}) => execFileSync(command,args,{encoding:'utf8',...options}).trim();
const git = (...args) => run('git',args);
const sha = git('rev-parse','HEAD');
const files = ['index.html','privacy.html','CNAME','google-drive-migration.js',
    ...git('ls-files','js/app/*.js','favicon-*.png','apple-touch-icon*.png').split('\n')];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'wft-site-'));
const env = {...process.env, GIT_INDEX_FILE:path.join(tmp,'index')};
function staged(args, input) { return run('git',args,{env,input}); }
let tree;
try {
    const entries = git('ls-tree','-r',sha,'--',...files).split('\n');
    if (entries.length !== files.length || entries.some(line=>!line.startsWith('100644 blob '))) {
        throw Error('Incomplete or non-regular site files');
    }
    staged(['update-index','--index-info'],entries.join('\n')+'\n');
    for (const [name,text] of [['.nojekyll',''],['release.json',JSON.stringify({commit:sha})+'\n']]) {
        const blob = staged(['hash-object','-w','--stdin'],text);
        staged(['update-index','--add','--cacheinfo','100644',blob,name]);
    }
    tree = staged(['write-tree']);
} finally {
    fs.rmSync(tmp,{recursive:true,force:true});
}
if (git('show',tree+':CNAME') !== 'wft.mtomlinson.ca') throw Error('Unexpected site domain');
console.log('Site tree',tree,'from',sha);
if (!preview) {
    if (process.env.GITHUB_REPOSITORY!==repo || process.env.GITHUB_SHA!==sha ||
        process.env.GITHUB_REF!=='refs/heads/main' || !['push','workflow_dispatch'].includes(process.env.GITHUB_EVENT_NAME)) {
        throw Error('Expected a tested main run');
    }
    const api = (...args)=>run('gh',['api',...args]);
    const pages = JSON.parse(api('repos/'+repo+'/pages'));
    if (pages.source.branch!==branch || pages.source.path!=='/' || pages.cname!=='wft.mtomlinson.ca') {
        throw Error('Verify the configured Pages source and domain before publishing');
    }
    git('fetch','--depth=1','origin','refs/heads/'+branch);
    const parent = git('rev-parse','FETCH_HEAD');
    if (api('repos/'+repo+'/git/ref/heads/main','--jq','.object.sha')!==sha) throw Error('Superseded main revision');
    let target = parent;
    if (git('rev-parse',parent+'^{tree}')!==tree) {
        target = git('-c','user.name=github-actions[bot]','-c','user.email=41898282+github-actions[bot]@users.noreply.github.com',
            'commit-tree',tree,'-p',parent,'-m','Publish '+sha);
        git('-c','credential.helper=','-c','credential.helper=!gh auth git-credential','push','origin',target+':refs/heads/'+branch);
    }
    // Pages may queue a build on push. A second request can cancel the first.
    // Give the queue time to reflect the push before requesting a fallback.
    async function ensureBuild() {
        for (let attempt = 0; attempt < 4; attempt++) {
            if (attempt) await new Promise(resolve => setTimeout(resolve, 5000));
            const latest = JSON.parse(api('repos/'+repo+'/pages/builds/latest'));
            if (latest.commit === target && ['queued','building','built'].includes(latest.status)) {
                console.log('Reusing Pages build', target, latest.status);
                return;
            }
        }
        if (api('repos/'+repo+'/git/ref/heads/'+branch,'--jq','.object.sha') !== target) {
            throw Error('Superseded Pages revision');
        }
        console.log('Requesting Pages build', target);
        api('--method','POST','repos/'+repo+'/pages/builds');
    }
    ensureBuild().catch(error => { console.error(error.message); process.exitCode = 1; });
}
