/* Optionaler E2E-Test: nur SOFA-Dev, ausschließlich neue synthetische Modelle/Pools/Geräte. */
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
(async () => {
    const base = process.env.HARDWARE_TEST_BASE || 'https://sofa-dev';
    assert.equal(new URL(base).hostname, 'sofa-dev', 'Dieser schreibende Test darf nur gegen sofa-dev laufen.');
    const browser = await chromium.launch({headless:true,args:['--no-sandbox','--host-resolver-rules=MAP sofa-dev 127.0.0.1']});
    const context = await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1440,height:1000}});
    const page = await context.newPage(), errors = [], models = [], assets = [];
    const run = Date.now().toString(36).toUpperCase(), manufacturer = 'Synthetic SOFA H1.4';
    page.on('pageerror', e => errors.push(String(e)));
    const api = (path, method='GET', payload) => page.evaluate(async ({path,method,payload}) => {
        const r = await fetch('/api/hardware/'+path,{method,headers:{'Content-Type':'application/json'},...(payload ? {body:JSON.stringify(payload)} : {})});
        return {status:r.status,data:await r.json()};
    },{path,method,payload});
    const ready = () => page.locator('#hwCreate:not([disabled])').waitFor();
    const category = async code => { await page.locator(`[data-category=${code}]`).click(); await ready(); };
    const tab = async name => { await page.locator(`[data-tab=${name}]`).click(); await ready(); };
    const fill = (name,value) => page.locator(`#hwForm [name=${name}]`).fill(value);
    async function submit(path, method, status=200) {
        const pending = page.waitForResponse(r => new URL(r.url()).pathname === '/api/hardware/'+path && r.request().method() === method);
        await page.locator('#hwForm button[type=submit]').click();
        const response = await pending;
        assert.equal(response.status(),status,await response.text());
        const data = await response.json();
        if (status < 300) { await page.locator('#hwEditor').waitFor({state:'hidden'}); await ready(); }
        return data;
    }
    async function createModel(code) {
        await category(code); await tab('models'); await page.locator('#hwCreate').click();
        await fill('manufacturer',manufacturer); await fill('model_name',`${code} ${run}`);
        const result = await submit('models','POST',201); models.push(result); return result;
    }
    async function openAsset(id) {
        await page.locator(`#hwBody [data-asset="${id}"]`).first().click();
        await page.locator('#hwDetail [data-edit-asset]').waitFor();
    }
    async function action(id, name, extra) {
        await openAsset(id); await page.locator(`#hwDetail [data-asset-action=${name}]`).click();
        if(extra) await extra(); await fill('reason',`Synthetic ${name} ${run}`);
        return submit(`assets/${id}/${name}`,'POST');
    }
    async function book(modelId, type, quantity, why, holder='LAGER') {
        await tab('stock'); await page.locator(`[data-book="${modelId}"]`).click();
        await page.locator('#hwForm [name=movement_type]').selectOption(type);
        await page.locator('#hwForm [name=holder_type]').selectOption(holder);
        await fill('quantity',quantity); await fill('reason',why);
    }
    try {
        await page.goto(base+'/login');
        assert.equal(await page.evaluate(async()=>{ const r=await fetch('/health'); return (await r.json()).env; }), 'development');
        const login = await page.evaluate(async()=>{
            const r=await fetch('/api/session/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pnr:'SYNTH-H11',password:'synthetic-hardware-only'})});return r.status;
        });
        assert.equal(login,200);
        await page.goto(base+'/hardware'); await ready();
        const pc = await createModel('PC'), nb = await createModel('NB'), token = await createModel('TOKEN');
        console.log('synthetic models created for run '+run);
        await category('PC'); await page.locator('#hwCreate').click();
        await page.locator('#hwForm [name=model_id]').selectOption(String(pc.model_id));
        await fill('status_comment',`Synthetic new device ${run}`);
        const asset = await submit('assets','POST',201); assets.push(asset.asset_id);
        assert.equal(asset.serial_number,null); assert.equal(asset.identifier,null);
        await openAsset(asset.asset_id); await page.locator('[data-edit-asset]').click();
        await fill('serial_number','SYNTH-SOFA-'+run); await fill('reason','Synthetic serial capture '+run);
        const captured=await submit(`assets/${asset.asset_id}`,'PATCH');
        await openAsset(asset.asset_id); await page.locator('[data-edit-asset]').click();
        await fill('serial_number','UNSAVED-'+run); await fill('reason','Synthetic stale draft '+run);
        const concurrent=await api(`assets/${asset.asset_id}`,'PATCH',{expected_revision:captured.revision,reason:'Synthetic concurrency '+run,comment:'Concurrent '+run});
        assert.equal(concurrent.status,200);
        await submit(`assets/${asset.asset_id}`,'PATCH',409);
        assert.equal(await page.locator('#hwForm [name=serial_number]').inputValue(),'UNSAVED-'+run);
        assert(await page.locator('#hwForm button[type=submit]').isDisabled());
        await page.locator('[data-reconcile]').click(); await page.locator('#hwDetail [data-edit-asset]').waitFor();
        assert((await page.locator('#hwDetail').innerText()).includes('Concurrent '+run));
        await page.locator('[data-edit-asset]').click();
        await page.locator('#hwForm [name=category_code]').selectOption('NB');
        await page.locator('#hwForm [name=model_id]').selectOption(String(nb.model_id));
        await fill('reason','Synthetic category correction '+run);
        const reclassified=await submit(`assets/${asset.asset_id}`,'PATCH');
        assert.equal(reclassified.category_code,'NB');assert.equal(reclassified.asset_id,asset.asset_id);
        await action(asset.asset_id,'reactivate',()=>fill('identifier','SYNTH-A-'+run));
        await action(asset.asset_id,'identifier',()=>fill('identifier','SYNTH-B-'+run));
        await action(asset.asset_id,'move');
        const deactivated=await action(asset.asset_id,'deactivate');assert.equal(deactivated.identifier,null);assert.equal(deactivated.holder_type,'BUERO');
        const archived=await action(asset.asset_id,'archive');assert.equal(archived.status,'ARCHIVIERT');assert.equal(archived.holder_type,null);
        await page.locator('#hwStatus').selectOption('ARCHIVIERT');
        await openAsset(asset.asset_id);
        assert((await page.locator('#hwDetail').innerText()).includes('SYNTH-A-'+run));
        assert((await page.locator('#hwDetail').innerText()).includes('SYNTH-B-'+run));
        assert.equal(await page.locator('#hwDetail [data-asset-action]').count(),0);
        await page.locator('#hwDetail [data-close]').click();
        console.log('asset lifecycle, history and revision conflict passed');
        await category('TOKEN');
        await book(token.model_id,'ZUGANG','5','Synthetic delivery '+run);
        const access=await submit('stock/movements','POST',201); assert.equal(access.balance.lager,5);
        await book(token.model_id,'UMBUCHUNG','2','Synthetic transfer '+run);
        const moved=await submit('stock/movements','POST',201); assert.equal(moved.balance.lager,3); assert.equal(moved.balance.buero,2);
        await book(token.model_id,'ABGANG','4','Synthetic underflow '+run);
        const warning=await submit('stock/movements','POST',409);assert.equal(warning.detail.code,'confirmation_required');
        await page.locator('#hwForm [name=acknowledge]').check();
        await fill('reason','Synthetic changed underflow '+run); assert.equal(await page.locator('#hwForm [name=acknowledge]').count(),0);
        const warning2=await submit('stock/movements','POST',409);assert.notEqual(warning.detail.context.warnings[0].confirmation_key,warning2.detail.context.warnings[0].confirmation_key);
        await page.locator('#hwForm [name=acknowledge]').check();
        const underflow=await submit('stock/movements','POST',201);assert.equal(underflow.balance.lager,-1);assert(underflow.movement.acknowledged_warnings.length);
        await book(token.model_id,'KORREKTUR','0','Synthetic inventory '+run);await submit('stock/corrections','POST');
        await book(token.model_id,'KORREKTUR','0','Synthetic inventory office '+run,'BUERO');await submit('stock/corrections','POST');
        await book(token.model_id,'KORREKTUR','0','Synthetic inventory noop '+run);
        const noop=await submit('stock/corrections','POST');assert.equal(noop.movement,null);
        await book(token.model_id,'ZUGANG','18446744073709551615','Synthetic exact BIGINT '+run);
        const large=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/hardware/stock/movements' && r.request().method()==='POST');
        await page.locator('#hwForm button[type=submit]').click();const largeResponse=await large;assert.equal(largeResponse.status(),201);
        assert(largeResponse.request().postData().includes('"quantity":18446744073709551615'));
        await page.locator('#hwEditor').waitFor({state:'hidden'});await ready();
        assert((await page.locator('#hwBody').innerText()).includes('18.446.744.073.709.551.615'));
        await book(token.model_id,'KORREKTUR','0','Synthetic clear BIGINT '+run);await submit('stock/corrections','POST');
        console.log('quantity lifecycle, server-bound warnings and exact BIGINT passed');
        await book(token.model_id,'ZUGANG','1','Synthetic uncertain outcome '+run);
        let committed=0;
        await page.route('**/api/hardware/stock/movements?*',async route=>{
            if(route.request().method()!=='POST')return route.continue();
            try {
                // Der API-Request des Testtreibers nutzt nicht Chromiums host-resolver-rules.
                const target=route.request().url().replace(new URL(base).origin,'https://127.0.0.1');
                const response=await route.fetch({url:target,headers:{...await route.request().allHeaders(),host:new URL(base).host}});
                if(response.status()===201)committed++;
            } catch (_) { committed=-1; } finally { await route.abort('failed'); }
        },{times:1});
        await page.locator('#hwForm button[type=submit]').click();await page.locator('[data-reconcile]').waitFor();
        assert.equal(committed,1);assert(await page.locator('#hwForm button[type=submit]').isDisabled());
        await page.locator('[data-reconcile]').click();await ready();
        assert((await page.locator('#hwBody').innerText()).includes('Synthetic uncertain outcome '+run));
        await tab('models');await page.locator(`[data-model="${token.model_id}"]`).first().click();await page.locator('[data-edit-model]').click();
        await fill('model_name','Renamed '+run);await page.locator('#hwForm [name=is_active]').selectOption('false');await fill('reason','Synthetic inactive model '+run);
        await submit(`models/${token.model_id}`,'PATCH');
        await book(token.model_id,'KORREKTUR','0','Synthetic clear inactive pool '+run);await submit('stock/corrections','POST');
        await tab('journal');await page.locator('#hwSearch').fill('TOKEN '+run);
        assert((await page.locator('#hwBody').innerText()).includes('Synthetic delivery '+run));
        const history=await api(`assets/${asset.asset_id}/events`);assert(history.data.items.length>=8);
        await page.locator('#hwSearch').fill('');await page.locator('[data-sort=quantity]').click();
        const quantities=await page.locator('#hwBody tr td:nth-child(4)').allTextContents();
        const values=quantities.map(s=>BigInt(s.replace(/\./g,'')));
        assert.deepEqual(values,[...values].sort((a,b)=>a<b?-1:a>b?1:0));
        await page.screenshot({path:process.env.HARDWARE_SCREENSHOT || '/tmp/sofa-hardware-production-feature.png',fullPage:true});
        await page.setViewportSize({width:390,height:844});
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        assert.deepEqual(errors,[]);
        console.log(JSON.stringify({checks:'passed',run,models:models.length,assets:assets.length,errors}));
    } finally {
        // Ausschließlich die in diesem Lauf neu erzeugten synthetischen Objekte anfassen.
        for(const id of assets) {
            const r=await api(`assets/${id}`);if(r.status!==200)continue;
            let a=r.data;
            if(a.status==='AKTIV')a=(await api(`assets/${id}/deactivate`,'POST',{expected_revision:a.revision,reason:'Synthetic test cleanup'})).data;
            if(a.status==='DEAKTIVIERT')await api(`assets/${id}/archive`,'POST',{expected_revision:a.revision,reason:'Synthetic test cleanup'});
        }
        for(const model of models) {
            if(model.category_code==='TOKEN') {
                for(const holder of ['LAGER','BUERO']) {
                    const r=await api('stock/balances?model_id='+model.model_id);
                    if(r.status===200 && r.data.items[0])await api('stock/corrections','POST',{category_code:'TOKEN',model_id:model.model_id,holder_type:holder,counted_quantity:0,expected_revision:r.data.items[0].revision,reason:'Synthetic test cleanup'});
                }
            }
            const r=await api('models?category_code='+model.category_code+'&q='+encodeURIComponent(run));
            const current=r.data.items?.find(m=>m.model_id===model.model_id);
            if(current?.is_active)await api(`models/${model.model_id}`,'PATCH',{expected_revision:current.revision,reason:'Synthetic test cleanup',is_active:false});
        }
        await browser.close();
    }
})().catch(error=>{console.error(error);process.exit(1);});
