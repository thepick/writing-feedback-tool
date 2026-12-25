// Check the public release marker, HTML script URLs and unmodified JS bytes.
// Cloudflare can rewrite the HTML for font delivery and script loading.
const {execFileSync} = require('node:child_process');
const assert = require('node:assert/strict');
const base = 'https://wft.mtomlinson.ca/';
const git = (...args)=>execFileSync('git',args,{maxBuffer:4*1024*1024});
const commit = git('rev-parse','HEAD').toString().trim();
const scripts = html=>[...html.matchAll(/<script\b[^>]*\bsrc="((?:js\/app\/|google-drive-migration\.js)[^"]*)"/gi)].map(m=>m[1]);
const expected = scripts(git('show','HEAD:index.html').toString());
assert(expected.length && new Set(expected).size===expected.length);
async function read(file) {
    const url = new URL(file,base);
    assert.equal(url.origin,base.slice(0,-1));
    const response = await fetch(url,{signal:AbortSignal.timeout(20000),redirect:'error',cache:'no-store'});
    if (!response.ok) throw Error(file+' returned '+response.status);
    return Buffer.from(await response.arrayBuffer());
}
async function check(replay) {
    const marker = JSON.parse(await read('release.json?revision='+commit));
    if (marker.commit!==commit) throw Error('Waiting for release '+commit);
    const html = (await read('')).toString();
    assert.deepEqual(scripts(html),expected);
    const assets = new Map([[base,html]]);
    await Promise.all(expected.map(async file=>{
        const actual = await read(file);
        if (!actual.equals(git('show','HEAD:'+file.split('?')[0]))) throw Error('Different bytes for '+file);
        assets.set(new URL(file,base).href,actual);
    }));
    // Cloudflare may defer script execution. Cache its same-site loader too,
    // so the replay can render the delivered HTML without network access.
    if (replay) {
        const loaders = [...html.matchAll(/<script\b[^>]*\bsrc="(\/cdn-cgi\/scripts\/[\w-]+\/cloudflare-static\/rocket-loader\.min\.js)"/gi)];
        for (const file of new Set(loaders.map(m=>m[1]))) assets.set(new URL(file,base).href,await read(file));
    }
    console.log('Verified',commit,'and',expected.length,'scripts on',base);
    return {base,assets,commit};
}
async function verifySite(replay=false) {
    for (let attempt=1;;attempt++) {
        try { return await check(replay); }
        catch (e) {
            if (attempt>=30) throw e;
            console.log('Attempt',attempt,e.message.slice(0,180));
            await new Promise(resolve=>setTimeout(resolve,15000));
        }
    }
}
module.exports = verifySite;
if (require.main===module) verifySite().catch(error=>{ console.error(error.message);process.exitCode=1; });
