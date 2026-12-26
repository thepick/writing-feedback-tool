// Historical contract tests seed the previous deployment's unprefixed keys.
// Supply that deployment constant only in their isolated browser contexts.
// Fresh Drive and release-version suites use unmodified Playwright.
const playwright=require('playwright');
const chromium=Object.create(playwright.chromium);
chromium.launch=async options=>{
    const browser=await playwright.chromium.launch(options);
    const newContext=browser.newContext.bind(browser);
    browser.newContext=async options=>{
        const context=await newContext(options);
        await context.addInitScript(()=>Object.defineProperty(window,'WFT_STORAGE_ROOT',{value:''}));
        return context;
    };
    return browser;
};
module.exports={chromium};
