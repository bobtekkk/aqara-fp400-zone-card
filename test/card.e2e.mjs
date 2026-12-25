// Drives the FP400 zone card in test/preview.html with real mouse and keyboard input.
// Run: npm run e2e   (ONLY=A,C to pick scenarios). Needs Playwright's Chromium in ~/.cache/ms-playwright
// (npx playwright-core install chromium-headless-shell). Nothing here talks to Home Assistant.
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {join, extname} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const server = createServer(async (req, res) => {
    const file = join(root, new URL(req.url, 'http://local').pathname);
    try {
        if (!file.startsWith(root)) throw new Error('outside');
        const body = await readFile(file);
        res.writeHead(200, {'content-type': extname(file) === '.html' ? 'text/html' : 'text/javascript'}).end(body);
    } catch { res.writeHead(404).end(); }
}).listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const BASE = process.env.BASE ?? `http://127.0.0.1:${server.address().port}/test/preview.html`;
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
let failures = 0, passes = 0;
function check(name, ok, detail) {
    ok ? passes++ : failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '\n      → ' + JSON.stringify(detail)}`);
}

const browser = await chromium.launch();
async function open(query = '', options = {}) {
    const page = await browser.newPage({viewport: {width: 1440, height: 900}, ...options});
    page.errors = [];
    page.on('pageerror', e => page.errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') page.errors.push(m.text()); });
    await page.goto(BASE + query);
    await page.waitForFunction(() => document.querySelector('fp400-zone-card')?.loaded?.size === 8);
    // A fixed view so world coordinates below are always on screen.
    await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); c.view = {x: -400, y: -50, width: 800, height: 900}; c.render(); });
    return page;
}
const btn = (page, action) => page.locator(`fp400-zone-card [data-action="${action}"]`);
// The card as it first shows: loaded and fitted to the room, without the fixed view open() sets.
async function openFit(query = '', options = {}) {
    const page = await browser.newPage({viewport: {width: 1440, height: 900}, ...options});
    page.errors = [];
    page.on('pageerror', e => page.errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') page.errors.push(m.text()); });
    await page.goto(BASE + query);
    await page.waitForFunction(() => { const c = document.querySelector('fp400-zone-card'); return c?.loaded?.size === 8 && c.firstFit; });
    await page.waitForTimeout(300);
    return page;
}
async function screen(page, x, y) {
    return page.evaluate(([x, y]) => {
        const svg = document.querySelector('fp400-zone-card').shadowRoot.querySelector('svg');
        const p = svg.createSVGPoint(); p.x = x; p.y = -y;
        const s = p.matrixTransform(svg.getScreenCTM()), r = svg.getBoundingClientRect();
        if (s.x < r.left || s.x > r.right || s.y < r.top || s.y > r.bottom) throw new Error(`world ${x},${y} is off screen`);
        return {x: s.x, y: s.y};
    }, [x, y]);
}
async function drag(page, from, to, opts = {}) {
    const a = await screen(page, ...from), b = await screen(page, ...to);
    await page.mouse.move(a.x, a.y); await page.mouse.down();
    await page.mouse.move(b.x, b.y, {steps: 10});
    if (opts.back) await page.mouse.move(a.x + 2, a.y + 1, {steps: 10});
    if (opts.escapeBeforeUp) await page.keyboard.press('Escape');
    await page.mouse.up();
}
async function clickAt(page, x, y) { const p = await screen(page, x, y); await page.mouse.click(p.x, p.y); }
// A human-length press: 120 ms between mouse down and up.
async function slowClick(locator, page) {
    let box = null;
    for (let i = 0; i < 50 && !box; i++) box = await locator.boundingBox({timeout: 1000}).catch(() => null);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down(); await page.waitForTimeout(120); await page.mouse.up();
}
const st = page => page.evaluate(() => {
    const c = document.querySelector('fp400-zone-card'), r = c.shadowRoot, q = s => r.querySelector(s);
    return {
        mode: c.mode, selected: c.selected, saving: c.saving, target: c.target, panel: c.panel, areaType: c.areaType, areaTool: c.areaTool,
        pending: (c.pendingAreas ?? []).map(o => [o.rect.x_min, o.rect.x_max, o.rect.y_min, o.rect.y_max]),
        ops: (c.pendingAreas ?? []).map(o => `${o.type}:${o.op}`),
        pendingClear: c.pendingClears.size > 0,
        dashed: r.querySelectorAll('#pending-areas rect.area-pending').length,
        cells: r.querySelectorAll('#areas rect.area-cell:not(.gone)').length,
        gone: r.querySelectorAll('#areas rect.area-cell.gone').length,
        areasLabel: q('[data-action="areas"]').textContent.trim(),
        areasActive: q('[data-action="areas"]').classList.contains('active'),
        areasDisabled: q('[data-action="areas"]').disabled,
        drawLabel: q('[data-action="draw"]').textContent.trim(),
        saveLabel: q('[data-action="save"]').textContent.trim(),
        saveDisabled: q('[data-action="save"]').disabled,
        discardDisabled: q('[data-action="discard"]').disabled,
        message: q('#message').textContent.trim(),
        inspector: q('#inspector').textContent.replace(/\s+/g, ' ').trim(),
        view: {...c.view},
    };
});
const AREA_KEY = /_(interference|entry_exit|edge)_(zone_add|zone_remove|clear)$/;
const sim = page => page.evaluate(key => {
    const c = document.querySelector('fp400-zone-card'), mask = t => c._hass.states[`sensor.0x54ef440000000001_${t}_mask_hex`]?.state;
    return {
        calls: window.__sim.calls.filter(x => new RegExp(key).test(x.entity_id)).map(x => `${x.entity_id.match(new RegExp(key)).slice(1).join('_')}=${x.value}`),
        mask: mask('interference'), entry: mask('entry_exit'), edge: mask('edge'),
    };
}, AREA_KEY.source);
const calls = page => page.evaluate(() => window.__sim.calls.filter(c => !/_(interference|entry_exit|edge)_/.test(c.entity_id)).map(c => ({...c, entity_id: c.entity_id.replace('0x54ef440000000001_', '')})));
const waitIdle = (page, ms = 25000) => page.waitForFunction(() => !document.querySelector('fp400-zone-card').saving, null, {timeout: ms});
const waitMessage = (page, re, ms = 10000) => page.waitForFunction(src => new RegExp(src).test(document.querySelector('fp400-zone-card').shadowRoot.querySelector('#message').textContent), re.source, {timeout: ms});
function bitsOf(rects, start = 0) {
    const set = new Set();
    for (const [x0, x1, y0, y1] of rects) {
        for (let row = Math.max(0, Math.floor((y0 - start) / 50)); row <= Math.min(19, Math.ceil((y1 - start) / 50) - 1); row++)
            for (let col = Math.max(0, 8 - Math.ceil(x1 / 50)); col <= Math.min(15, 7 - Math.floor(x0 / 50)); col++) set.add(row * 16 + col);
    }
    return set;
}
function maskSet(hex) {
    const set = new Set();
    for (let bit = 0; bit < 320; bit++) if (parseInt(hex.substr((bit >> 3) * 2, 2), 16) & (0x80 >> (bit % 8))) set.add(bit);
    return set;
}
const sameBits = (a, b) => a.size === b.size && [...a].every(x => b.has(x));
const noErrors = (tag, page) => check(`${tag} no page errors`, page.errors.length === 0, page.errors);
const typeBtn = (page, type) => page.locator(`fp400-zone-card .area-type[data-type="${type}"]`);
const toolBtn = (page, tool) => page.locator(`fp400-zone-card [data-action="area-tool"][data-tool="${tool}"]`);
const setting = (page, key) => page.locator(`fp400-zone-card [data-setting$="_${key}"]`);
// The box (x_min, x_max, y_min, y_max) covered by the drawn cells of one area type.
const cellBox = (page, type) => page.evaluate(type => {
    const cs = [...document.querySelector('fp400-zone-card').shadowRoot.querySelectorAll(`#areas rect.area-cell[data-type="${type}"]:not(.gone)`)].map(r => ({x: +r.getAttribute('x'), y: -r.getAttribute('y') - 50}));
    return cs.length ? [Math.min(...cs.map(c => c.x)), Math.max(...cs.map(c => c.x + 50)), Math.min(...cs.map(c => c.y)), Math.max(...cs.map(c => c.y + 50))] : null;
}, type);

async function nativeMode(page){
    await btn(page,'zone-mode').click();
    await page.evaluate(()=>{const c=document.querySelector('fp400-zone-card');c.view={x:-400,y:-50,width:800,height:900};c.render();});
}
// Real touch input through Chrome's DevTools protocol. A point is [x, y] on screen, or [x, y, finger]; the fingers are
// numbered in order. A touchEnd that lists fingers lifts just those; an empty one lifts them all.
async function fingers(page) {
    const cdp = await page.context().newCDPSession(page);
    const send = (type, points) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints: points.map((point, i) => ({x: point[0], y: point[1], id: point[2] ?? i}))});
    const between = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    return {
        send,
        async tap(a) { await send('touchStart', [a]); await page.waitForTimeout(60); await send('touchEnd', []); await page.waitForTimeout(100); },
        // One finger from a to b, then lifted.
        async swipe(a, b, steps = 10) {
            await send('touchStart', [a]);
            for (let i = 1; i <= steps; i++) await send('touchMove', [between(a, b, i / steps)]);
            await send('touchEnd', []); await page.waitForTimeout(150);
        },
        // Two fingers down (the second a moment after the first), moved from a1, a2 to b1, b2, then both lifted.
        async two(a1, a2, b1, b2, steps = 10) {
            await send('touchStart', [a1]); await send('touchStart', [a1, a2]);
            for (let i = 1; i <= steps; i++) await send('touchMove', [between(a1, b1, i / steps), between(a2, b2, i / steps)]);
            await send('touchEnd', []); await page.waitForTimeout(150);
        },
    };
}
// The page scrolled back to the top once a fling has run out.
async function scrollTop(page) {
    await page.waitForTimeout(400); await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(100); await page.evaluate(() => window.scrollTo(0, 0));
}
const focused = page => page.evaluate(() => {
    const a = document.querySelector('fp400-zone-card').shadowRoot.activeElement;
    if (!a) return document.activeElement === document.body ? 'body' : document.activeElement?.localName ?? null;
    return a.localName + ['action', 'type', 'zone', 'field', 'setting'].map(k => a.getAttribute(`data-${k}`) === null ? '' : `[${k}=${a.getAttribute(`data-${k}`)}]`).join('');
});
const scenarios = {
    async EDIT1() { // audit card-logic-8: Esc in a Settings field only leaves that field; unsaved area edits stay
        const page = await open();
        await btn(page, 'areas').click();
        await drag(page, [-300, 250], [-150, 400]);
        await page.locator('fp400-zone-card header [data-action="settings"]').click();
        await setting(page, 'installation_height').click(); await page.keyboard.press('End'); await page.keyboard.type('5');
        await page.keyboard.press('Escape');
        let s = await st(page);
        check('EDIT1.1 Esc while typing in a number field keeps the unsaved area edit', s.pending.length === 1 && s.dashed === 1 && s.mode === 'areas' && !/removed/.test(s.message), s);
        await page.keyboard.press('Backspace'); // the typing is undone, so leaving the field changes nothing
        await setting(page, 'presence_sensitivity').focus(); await page.keyboard.press('Escape');
        s = await st(page);
        check('EDIT1.2 Esc in a select keeps it too', s.pending.length === 1 && s.mode === 'areas' && !/removed/.test(s.message), s);
        await page.locator('fp400-zone-card header [data-action="settings"]').click();
        await page.locator('fp400-zone-card svg.map').focus(); await page.keyboard.press('Escape');
        s = await st(page);
        check('EDIT1.3 Esc on the map leaves Areas and keeps the area edit for Save or Discard (F2)', s.pending.length === 1 && s.dashed === 1 && s.mode === 'select' && s.message === '1 unsaved area edit. Save to apply, or Discard to drop it.', s);
        check('EDIT1.4 nothing was sent', (await calls(page)).length === 0 && (await sim(page)).calls.length === 0, await calls(page));
        noErrors('EDIT1.5', page); await page.close();
    },
    async EDIT2() { // audit card-logic-9: a language change during a drag waits for the drag to end, so touch keeps working
        const page = await open('?lang=en&latency=50', {hasTouch: true});
        const f = await fingers(page), cdp = f.send;
        const look = () => page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); return {drag: c.drag?.kind ?? null, title: c.shadowRoot.querySelector('h1').textContent, y: c.view.y, bed: c.drafts[2].y_min}; });
        // One finger works the map only on the selected zone (F5), so the finger taps Bed first and then drags it.
        const a = await screen(page, 85, 265);
        await f.tap([a.x, a.y]);
        await cdp('touchStart', [[a.x, a.y]]); await cdp('touchMove', [[a.x, a.y + 10]]);
        await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); c._hass.locale.language = 'it'; c.hass = {...c._hass}; });
        let v = await look();
        check('EDIT2.1 the card waits for the drag to end before it redraws in the new language', v.drag === 'move' && v.title === 'Room zones', v);
        await cdp('touchMove', [[1400, 300]]); await cdp('touchEnd', []); // the finger lifts over the sidebar
        v = await look();
        check('EDIT2.2 lifting the finger outside the map ends the drag, and then the card is in Italian', v.drag === null && v.title === 'Zone della stanza', v);
        await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); c.view = {x: -400, y: -50, width: 800, height: 900}; c.render(); });
        const before = -50, b = await screen(page, 300, 600); // empty grid
        await f.two([b.x - 40, b.y], [b.x + 40, b.y], [b.x - 40, b.y + 60], [b.x + 40, b.y + 60]);
        v = await look();
        check('EDIT2.3 a new two-finger pan still moves the map', v.drag === null && v.y !== before, {before, v});
        noErrors('EDIT2.4', page); await page.close();
    },
    async EDIT3() { // audit card-security-3: a malformed live message is dropped; the card keeps drawing and stays responsive
        const page = await open('?mqtt=1&latency=50&tick=600000'); // dots are sent only when this scenario says so
        const dots = () => page.evaluate(() => { const r = document.querySelector('fp400-zone-card').shadowRoot; return {dots: r.querySelectorAll('#targets .target:not(.lost)').length, badge: r.querySelector('#live').textContent.trim()}; });
        await page.waitForFunction(() => window.__sim.listener); await page.evaluate(() => window.__sim.sendTargets());
        await page.waitForFunction(() => document.querySelector('fp400-zone-card').shadowRoot.querySelectorAll('#targets .target').length === 2);
        await page.evaluate(() => { const bad = {toString: 0}; window.__sim.listener({payload: JSON.stringify({targets_xy: 5, tracking_targets: [{id: 1, type: bad}], tracking_status: 'valid', tracking_last_update: bad, interference_mask_hex: bad, edge_mask_hex: [1], learning_result_time: bad})}); });
        await page.waitForTimeout(1300); // the live clock ticks at least once
        check('EDIT3.1 a malformed message breaks nothing: no errors, no dots from it', page.errors.length === 0 && (await dots()).dots === 0, {errors: page.errors, ...(await dots())});
        await page.evaluate(() => window.__sim.sendTargets());
        let d = await dots();
        check('EDIT3.2 the next good report draws the dots again', d.dots === 2 && d.badge === 'Live · 2 targets', d);
        await page.evaluate(() => { const n = 20000; window.__sim.listener({payload: JSON.stringify({targets_xy: Array.from({length: n}, (_, i) => `${i}:0:${i % 900}`).join(';'), tracking_targets: Array.from({length: n}, (_, i) => ({id: i, moving: true})), tracking_status: 'valid', tracking_last_update: new Date().toISOString()})}); });
        await page.waitForTimeout(1300);
        d = await dots();
        check('EDIT3.3 a huge target list is not drawn', d.dots <= 32, d);
        await page.evaluate(() => window.__sim.sendTargets());
        d = await dots();
        check('EDIT3.4 and real dots come back after it', d.dots === 2, d);
        noErrors('EDIT3.5', page); await page.close();
    },
    async RENAMED() {
        for(const admin of [false,true]) {
            const page=await open(`?renamedsettings=1&latency=20${admin?'&admin=1':''}`);
            await btn(page,'settings').click();
            const input=id=>page.locator(`fp400-zone-card [data-setting="${id}"]`);
            await input('number.office_delay').fill('5');await input('number.office_delay').press('Tab');
            await waitMessage(page,/Saved: Empty after/);
            await input('select.office_detection').selectOption('high');await waitMessage(page,/Saved: Sensitivity/);
            await input('switch.office_recognition').check();await waitMessage(page,/Saved: Better person recognition/);
            const sent=await calls(page);
            check(`RENAMED writes renamed controls (admin=${admin})`,['number.office_delay','select.office_detection','switch.office_recognition'].every(id=>sent.some(c=>c.entity_id===id)),sent);
            noErrors('RENAMED',page);await page.close();
        }
    },
    async A() { // drawn, then Done: the edit waits for Save or Discard, and Discard leaves nothing behind (F2)
        const page = await open();
        await btn(page, 'areas').click();
        let s = await st(page);
        check('A1 Areas opens the area tool on Ignore spot', s.mode === 'areas' && s.areasActive && s.areaType === 'interference', s);
        check('A1b in Areas the button says Done, never Cancel', s.areasLabel === 'Done', s);
        await drag(page, [-300, 250], [-150, 400]);
        s = await st(page);
        check('A2 the drawn area shows as pending', s.dashed === 1 && s.cells === 9, s);
        check('A2b the message names a button that is there', s.message === '1 unsaved area edit. Save to apply, or Discard to drop it.', s);
        await btn(page, 'areas').click();
        s = await st(page);
        check('A3 Done keeps the drawn area on the map', s.dashed === 1 && s.pending.length === 1 && s.cells === 9, s);
        check('A4 Done closes the tool and resets the button', s.mode === 'select' && !s.areasActive && s.areasLabel === 'Areas', s);
        check('A5 the edit waits for Save or Discard, and the message says so', /Save areas/.test(s.saveLabel) && !s.saveDisabled && !s.discardDisabled && s.message === '1 unsaved area edit. Save to apply, or Discard to drop it.', s);
        await btn(page, 'discard').click();
        s = await st(page);
        check('A5b Discard removes it from the map, with nothing left to save or discard', s.dashed === 0 && s.pending.length === 0 && s.cells === 0 && s.saveDisabled && s.discardDisabled, s);
        check('A6 nothing was sent to the sensor', (await sim(page)).calls.length === 0, await sim(page));
        noErrors('A7', page); await page.close();
    },
    async B() { // Escape leaves the tool or the drag, and never drops a finished edit (F2)
        const page = await open();
        await btn(page, 'areas').click();
        await drag(page, [-300, 250], [-150, 400]);
        await page.keyboard.press('Escape');
        let s = await st(page);
        check('B1 Esc after drawing leaves the tool like Done and keeps the edit', s.dashed === 1 && s.pending.length === 1 && s.mode === 'select' && !s.areasActive && s.message === '1 unsaved area edit. Save to apply, or Discard to drop it.', s);
        await btn(page, 'areas').click();
        await drag(page, [100, 500], [250, 650], {escapeBeforeUp: true});
        s = await st(page);
        check('B2 Esc during a drag drops only that drag', s.dashed === 1 && JSON.stringify(s.pending) === '[[-300,-150,250,400]]' && s.mode === 'areas', s);
        await page.keyboard.press('Escape');
        s = await st(page);
        check('B3 a second Esc closes the area tool and keeps the edit', s.mode === 'select' && !s.areasActive && s.pending.length === 1, s);
        noErrors('B4', page); await page.close();
    },
    async C() { // click to remove one area, then save exactly the rest
        const page = await open('?latency=150');
        await btn(page, 'areas').click();
        await drag(page, [-350, 100], [-250, 200]);
        await drag(page, [200, 500], [300, 650]);
        let s = await st(page);
        check('C1 two areas pending', s.dashed === 2, s);
        await clickAt(page, -300, 150);
        s = await st(page);
        check('C2 clicking a dashed area removes only that area', s.pending.length === 1 && JSON.stringify(s.pending[0]) === '[200,300,500,650]' && s.mode === 'areas', s);
        await btn(page, 'save').click(); await waitIdle(page);
        s = await st(page);
        const x = await sim(page);
        check('C3 the sensor gets exactly the remaining area', sameBits(maskSet(x.mask), bitsOf([[200, 300, 500, 650]])), x);
        check('C4 after Save the tool closes and buttons reset', s.mode === 'select' && !s.areasActive && /Areas/.test(s.areasLabel) && s.saveDisabled && s.dashed === 0, s);
        check('C5 red cells are drawn on the saved spot (6 cells)', s.cells === 6, s);
        const box = await cellBox(page, 'interference');
        check('C6 red cells sit exactly where the area was drawn', JSON.stringify(box) === '[200,300,500,650]', box);
        noErrors('C7', page); await page.close();
    },
    async D() { // drag out and back to the start
        const page = await open();
        await btn(page, 'areas').click();
        await drag(page, [-200, 300], [0, 500], {back: true});
        const s = await st(page);
        check('D1 dragging back to the start draws nothing', s.dashed === 0 && s.pending.length === 0 && s.mode === 'areas', s);
        noErrors('D2', page); await page.close();
    },
    async E() { // an area reaching behind the sensor is trimmed to the grid
        const page = await open('?latency=100');
        await btn(page, 'areas').click();
        await drag(page, [100, -40], [250, 150]);
        let s = await st(page);
        check('E1 the area is trimmed to the sensor grid (y ≥ 0)', s.pending.length === 1 && s.pending[0][2] === 0, s);
        await btn(page, 'save').click(); await waitIdle(page);
        const x = await sim(page);
        check('E2 saved cells match the trimmed area', sameBits(maskSet(x.mask), bitsOf([[100, 250, 0, 150]])), x);
        noErrors('E3', page); await page.close();
    },
    async F() { // Clear all waits for Save and can be undone
        const page = await open('?latency=100');
        await btn(page, 'areas').click(); await drag(page, [-350, 300], [-200, 450]);
        await btn(page, 'save').click(); await waitIdle(page);
        let s = await st(page);
        check('F0 seeded cells present', s.cells === 9, s);
        await page.evaluate(() => { window.__sim.calls.length = 0; });
        await btn(page, 'areas').click();
        await btn(page, 'clear-area').click();
        s = await st(page); let x = await sim(page);
        check('F1 Clear all does not touch the sensor before Save, and fades the cells', x.calls.length === 0 && s.pendingClear && !s.saveDisabled && s.gone === 9 && s.cells === 0, {s, x});
        await btn(page, 'clear-area').click();
        s = await st(page);
        check('F2 Undo clear returns to the saved state', !s.pendingClear && s.saveDisabled && s.cells === 9, s);
        await btn(page, 'clear-area').click();
        await btn(page, 'save').click(); await waitIdle(page);
        s = await st(page); x = await sim(page);
        check('F3 Save clears every cell', /^0+$/.test(x.mask) && s.cells === 0 && s.gone === 0 && !s.pendingClear, {s, x});
        noErrors('F4', page); await page.close();
    },
    async G() { // Discard
        const page = await open();
        await btn(page, 'areas').click(); await drag(page, [-300, 250], [-150, 400]);
        await btn(page, 'discard').click();
        const s = await st(page);
        check('G1 Discard drops pending areas and closes the tool', s.dashed === 0 && s.cells === 0 && s.mode === 'select' && !s.areasActive, s);
        noErrors('G2', page); await page.close();
    },
    async H() { // plain click while drawing a zone
        const page = await open();
        await btn(page, 'draw').click();
        await clickAt(page, 250, 600);
        let s = await st(page);
        check('H1 a plain click in draw mode keeps draw mode', s.mode === 'draw' && /Cancel draw/.test(s.drawLabel), s);
        await btn(page, 'draw').click();
        s = await st(page);
        check('H2 Cancel draw returns to select with nothing added', s.mode === 'select' && s.saveDisabled, s);
        noErrors('H3', page); await page.close();
    },
    async I() { // zone list clicks while live data streams in
        const page = await open('?tick=30');
        let ok = 0; const N = 12;
        for (let i = 0; i < N; i++) {
            const want = i % 2 ? 1 : 2;
            await slowClick(page.locator(`fp400-zone-card .zone-row[data-zone="${want}"]`), page);
            if (await page.evaluate(() => document.querySelector('fp400-zone-card').selected) === want) ok++;
        }
        check(`I1 zone list clicks register while live data streams (${ok}/${N})`, ok === N, ok);
        noErrors('I2', page); await page.close();
    },
    async J() { // two areas in one save, then an area already covered
        const page = await open('?latency=300');
        await btn(page, 'areas').click();
        await drag(page, [-350, 100], [-200, 300]);
        await drag(page, [200, 600], [350, 750]);
        await btn(page, 'save').click(); await waitIdle(page, 30000);
        let x = await sim(page);
        check('J1 both areas land when saved together (no lost write)', sameBits(maskSet(x.mask), bitsOf([[-350, -200, 100, 300], [200, 350, 600, 750]])), x);
        await page.evaluate(() => { window.__sim.calls.length = 0; });
        await btn(page, 'areas').click();
        await drag(page, [-300, 150], [-250, 250]);
        await btn(page, 'save').click(); await waitIdle(page);
        x = await sim(page); const s = await st(page);
        check('J2 an area that is already covered is not re-sent', x.calls.length === 0 && s.mode === 'select' && s.pending.length === 0, {x, s});
        noErrors('J3', page); await page.close();
    },
    async K() { // sensor never confirms
        const page = await open('?latency=100');
        await page.evaluate(() => { window.__sim.fail = true; });
        await btn(page, 'areas').click(); await drag(page, [-300, 250], [-150, 400]);
        await btn(page, 'save').click(); await waitIdle(page, 30000);
        let s = await st(page);
        check('K1 an unconfirmed area is reported, kept, and not called saved', /not confirmed/i.test(s.message) && s.pending.length === 1 && !s.saveDisabled && !/^Saved/.test(s.message), s);
        check('K1b and the card stays in Areas with its dashed shape (F19)', s.mode === 'areas' && s.areasActive && s.areasLabel === 'Done' && s.dashed === 1, s);
        await page.evaluate(() => { window.__sim.fail = false; });
        await btn(page, 'save').click(); await waitIdle(page, 30000);
        s = await st(page);
        check('K2 Save again succeeds', s.pending.length === 0 && /^Saved/.test(s.message), s);
        check('K2b and only then the area tool closes', s.mode === 'select' && !s.areasActive, s);
        noErrors('K3', page); await page.close();
    },
    async L() { // converter without any area controls
        const page = await open('?noblocks=1');
        const s = await st(page);
        check('L1 Areas is disabled without area controls', s.areasDisabled, s);
        noErrors('L2', page); await page.close();
    },
    async M() { // switching tools keeps unsaved areas
        const page = await open();
        await btn(page, 'areas').click(); await drag(page, [-300, 250], [-150, 400]);
        await btn(page, 'draw').click();
        let s = await st(page);
        check('M1 switching to Draw zone keeps the unsaved area', s.mode === 'draw' && s.dashed === 1 && !s.areasActive, s);
        await btn(page, 'draw').click();
        s = await st(page);
        check('M2 Save offers to save the area', /Save areas/.test(s.saveLabel) && !s.saveDisabled, s);
        noErrors('M3', page); await page.close();
    },
    async AR() { // review 12-24 F2: a zone row or a double-click on Areas leaves the tool, keeps the edits, and says so
        const page = await open();
        await btn(page, 'areas').click(); await drag(page, [-300, 250], [-150, 400]);
        await typeBtn(page, 'entry_exit').click(); // the message is now the doorway help, which only fits inside Areas
        await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        let s = await st(page);
        check('AR1 a zone row leaves Areas, picks the zone and keeps the edit', s.mode === 'select' && s.selected === 1 && !s.areasActive && s.dashed === 1 && s.pending.length === 1, s);
        check('AR2 the message says the edit waits for Save or Discard, not to click a dashed shape', s.message === '1 unsaved area edit. Save to apply, or Discard to drop it.', s);
        await btn(page, 'areas').dblclick();
        s = await st(page);
        check('AR3 a double-click on Areas opens and closes it without dropping anything', s.mode === 'select' && s.pending.length === 1 && s.dashed === 1 && s.message === '1 unsaved area edit. Save to apply, or Discard to drop it.', s);
        const bar = await page.evaluate(() => { const r = document.querySelector('fp400-zone-card').shadowRoot; return {state: r.querySelector('#savebar').dataset.state, head: r.querySelector('#savebar-head').textContent}; });
        check('AR4 the save bar keeps the count, Save and Discard in view', bar.state === 'changes' && bar.head === '1 unsaved change' && !s.saveDisabled && !s.discardDisabled, bar);
        check('AR5 nothing was sent', (await sim(page)).calls.length === 0, await sim(page));
        noErrors('AR6', page); await page.close();
    },
    async AF() { // review 12-24 F19: a save Home Assistant refuses stays in Areas, so a dashed shape can still be clicked away
        const page = await open('?latency=100');
        // Home Assistant refuses every area write while window.__refuse is set.
        await page.evaluate(() => {
            const c = document.querySelector('fp400-zone-card'), own = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(c), 'hass');
            Object.defineProperty(c, 'hass', {configurable: true, get() { return own.get.call(this); }, set(value) {
                const call = value.callService;
                own.set.call(this, {...value, callService: async (domain, service, data) => { if (window.__refuse && /_zone_(add|remove)$/.test(data.entity_id)) throw new Error('Home Assistant refused the write.'); return call(domain, service, data); }});
            }});
            window.__refuse = true; c.hass = c._hass;
        });
        await btn(page, 'areas').click();
        await drag(page, [-350, 100], [-250, 200]); await drag(page, [200, 500], [300, 650]);
        await btn(page, 'save').click(); await waitIdle(page);
        let s = await st(page);
        check('AF1 the refused save is reported and both edits are kept', /refused/.test(s.message) && s.pending.length === 2 && !s.saveDisabled, s);
        check('AF2 the card stays in Areas with its dashed shapes', s.mode === 'areas' && s.areasActive && s.areasLabel === 'Done' && s.dashed === 2, s);
        await clickAt(page, -300, 150);
        s = await st(page);
        check('AF3 a dashed shape can still be clicked to undo it', s.pending.length === 1 && JSON.stringify(s.pending[0]) === '[200,300,500,650]' && s.mode === 'areas', s);
        await page.evaluate(() => { window.__refuse = false; });
        await btn(page, 'save').click(); await waitIdle(page);
        s = await st(page); const x = await sim(page);
        check('AF4 once everything is saved the tool closes', s.mode === 'select' && !s.areasActive && s.pending.length === 0 && /^Saved/.test(s.message), s);
        check('AF5 the sensor got exactly the edit that was left', sameBits(maskSet(x.mask), bitsOf([[200, 300, 500, 650]])) && x.calls.length === 1, x);
        noErrors('AF6', page); await page.close();
    },
    async SP() { // review 12-24 F7: a setting saved while a zone edit waits never makes the bar look all saved
        const page = await open('?latency=100');
        await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        const name = page.locator('fp400-zone-card input[data-field="name"]'); await name.fill('Office'); await name.press('Enter');
        await btn(page, 'settings').first().click();
        await setting(page, 'presence_sensitivity').selectOption('high');
        await waitMessage(page, /Saved: Sensitivity/);
        const bar = () => page.evaluate(() => { const r = document.querySelector('fp400-zone-card').shadowRoot, q = s => r.querySelector(s), color = el => getComputedStyle(el).color;
            return {state: q('#savebar').dataset.state, head: q('#savebar-head').textContent, message: q('#message').textContent, color: color(q('#message')), muted: color(q('#settings .settings-head .small-note')), save: q('[data-action="save"]').disabled}; });
        let b = await bar();
        check('SP1 the bar stays in its unsaved look with the count and Save', b.state === 'changes' && b.head === '1 unsaved change' && b.message === 'Saved: Sensitivity.' && !b.save, b);
        check('SP2 and "Saved" is not shown in the success colour while the zone edit waits', b.color === b.muted, b);
        await btn(page, 'discard').click();
        await setting(page, 'presence_sensitivity').selectOption('low');
        await waitMessage(page, /Saved: Sensitivity/);
        b = await bar();
        check('SP3 with nothing unsaved the same message is a success note as before', b.state === 'toast' && b.color !== b.muted, b);
        noErrors('SP4', page); await page.close();
    },
    async ML() { // review 12-24 F21: settings that move the whole map wait while edits are unsaved, with a note that says why
        const page = await open('?latency=100');
        const keys = ['installation_mode', 'side_installation', 'coordinate_reverse', 'map_rotation', 'installation_height', 'presence_sensitivity'];
        const locked = async () => JSON.stringify(await Promise.all(keys.map(k => setting(page, k).isDisabled())));
        const note = page.locator('fp400-zone-card .lock-note'), text = 'Save or discard your changes before you change how the sensor is mounted or turn the map.';
        await btn(page, 'areas').click(); await drag(page, [-300, 250], [-150, 400]);
        await page.locator('fp400-zone-card header [data-action="settings"]').click();
        check('ML1 with an area edit unsaved, Mounted on, Wall position, Swap left and right and Turn the map are off; the others work', await locked() === '[true,true,true,true,false,false]', await locked());
        check('ML2 a visible note says to save or discard first', await note.count() === 1 && await note.isVisible() && await note.textContent() === text, await note.count());
        await btn(page, 'discard').click();
        check('ML3 after Discard they work again and the note is gone', await locked() === '[false,false,false,false,false,false]' && await note.count() === 0, await locked());
        await setting(page, 'installation_mode').selectOption('ceiling'); await waitMessage(page, /Saved: Mounted on/);
        const c = await calls(page);
        check('ML4 and apply right away, with no question', c.length === 1 && c[0].service === 'select_option' && c[0].entity_id === 'select.installation_mode' && c[0].option === 'ceiling', c);
        await page.locator('fp400-zone-card #settings [data-action="settings"]').click();
        await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        const name = page.locator('fp400-zone-card input[data-field="name"]'); await name.fill('Office'); await name.press('Enter');
        await page.locator('fp400-zone-card header [data-action="settings"]').click();
        check('ML5 a zone edit holds them too', await locked() === '[true,true,true,true,false,false]' && await note.isVisible(), await locked());
        await btn(page, 'save').click(); await waitIdle(page);
        check('ML6 and once it is saved they work again', await locked() === '[false,false,false,false,false,false]' && await note.count() === 0, await locked());
        noErrors('ML7', page); await page.close();
    },
    async NP() { // review 12-24 F14: sensor-zone Paint and Erase stay on after a stroke and show which one is on, like area painting
        const page = await open('?native=1&latency=100'); await nativeMode(page);
        await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        const tool = t => page.locator(`fp400-zone-card [data-action="native-paint"][data-tool="${t}"]`);
        const look = () => page.evaluate(() => { const c = document.querySelector('fp400-zone-card'), r = c.shadowRoot, on = t => r.querySelector(`[data-action="native-paint"][data-tool="${t}"]`)?.classList.contains('active'), hint = r.querySelector('#map-hint');
            return {mode: c.mode, paint: on('add'), erase: on('remove'), mask: c.drafts[1].mask_hex, view: {...c.view}, hint: hint.classList.contains('show') ? hint.title : ''}; });
        const cells = v => maskSet(v.mask).size, start = cells(await look());
        await tool('add').click();
        await drag(page, [-100, 200], [-50, 250]);
        let v = await look();
        check('NP1 after one stroke Paint is still on and shows it', v.mode === 'native-paint' && v.paint && !v.erase && cells(v) === start + 1 && /^Drag to paint sensor cells/.test(v.hint), v);
        await drag(page, [150, 300], [200, 350]);
        let w = await look();
        check('NP2 a second stroke paints too, instead of moving the map', w.mode === 'native-paint' && cells(w) === start + 2 && JSON.stringify(w.view) === JSON.stringify(v.view), w);
        await tool('remove').click();
        await drag(page, [50, 200], [100, 250]);
        v = await look();
        check('NP3 picking Erase switches the tool, which also stays on', v.mode === 'native-paint' && v.erase && !v.paint && cells(v) === start + 1 && /^Drag to erase sensor cells/.test(v.hint), v);
        await tool('remove').click();
        v = await look();
        check('NP4 pressing Erase again turns it off', v.mode === 'select' && !v.erase && !v.paint && /^Choose Paint or Erase/.test(v.hint), v);
        await drag(page, [300, 700], [200, 600]);
        w = await look();
        check('NP5 then a drag moves the map and paints nothing', w.mask === v.mask && JSON.stringify(w.view) !== JSON.stringify(v.view), w);
        await tool('add').click();
        await drag(page, [-350, 600], [-300, 650]);
        await page.keyboard.press('Escape');
        v = await look();
        check('NP6 Esc turns painting off and keeps the stroke for Save', v.mode === 'select' && !v.paint && cells(v) === start + 2, v);
        await tool('add').click();
        await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        v = await look();
        check('NP7 picking a zone in the list turns it off too', v.mode === 'select' && !v.paint, v);
        check('NP8 nothing was sent before Save', (await page.evaluate(() => window.__sim.calls.length)) === 0);
        noErrors('NP9', page); await page.close();
    },
    async O() { // ruler numbers sit on the grid lines, even when the map is letterboxed
        const page = await open();
        for (const view of [{x: -400, y: -50, width: 800, height: 900}, {x: -200, y: -50, width: 400, height: 500}]) {
            const r = await page.evaluate(v => {
                const c = document.querySelector('fp400-zone-card'); c.view = v; c.render();
                const svg = c.shadowRoot.querySelector('svg'), m = svg.getScreenCTM();
                const tick = (sel, text, axis) => { const t = [...c.shadowRoot.querySelectorAll(`${sel} .tick`)].find(el => el.textContent === text).getBoundingClientRect(); return axis === 'x' ? t.left + t.width / 2 : t.top + t.height / 2; };
                return {x1: tick('#ruler-x', '1', 'x') - (m.a * 100 + m.e), y2: tick('#ruler-y', '2', 'y') - (m.f - m.d * 200)};
            }, view);
            check(`O1 rulers match the grid for view ${view.width}×${view.height} (off by ${r.x1.toFixed(1)} px, ${r.y2.toFixed(1)} px)`, Math.abs(r.x1) <= 1 && Math.abs(r.y2) <= 1, r);
        }
        noErrors('O2', page); await page.close();
    },
    async P() { // the grabbed spot stays under the cursor while panning
        const page = await open();
        await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); c.view = {x: -200, y: -50, width: 400, height: 500}; c.render(); });
        const a = await screen(page, 150, 400);
        await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(a.x - 150, a.y + 60, {steps: 8}); await page.mouse.up();
        const b = await screen(page, 150, 400);
        check(`P1 panning keeps the grabbed spot under the cursor (off by ${(b.x - a.x + 150).toFixed(1)}, ${(b.y - a.y - 60).toFixed(1)} px)`, Math.abs(b.x - (a.x - 150)) <= 2 && Math.abs(b.y - (a.y + 60)) <= 2, {a, b});
        noErrors('P2', page); await page.close();
    },
    async Q() { // a half-typed edit belongs to the zone it was typed for
        const page = await open();
        await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        await page.locator('fp400-zone-card input[data-field="width"]').fill('3');
        await clickAt(page, 85, 265); // inside Bed, while the width field still has focus
        const z = await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); return {desk: c.drafts[1], bed: c.drafts[2], selected: c.selected}; });
        check('Q1 typed width goes to Desk, not to the zone clicked next', z.desk.x_max - z.desk.x_min === 300 && z.bed.x_min === -10 && z.bed.x_max === 180 && z.selected === 2, z);
        noErrors('Q2', page); await page.close();
    },
    async R() { // a second finger (palm) during an area drag does not hijack it
        const page = await open('', {hasTouch: true});
        await btn(page, 'areas').click();
        const cdp = await page.context().newCDPSession(page);
        const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints});
        const a = await screen(page, -300, 250), mid = await screen(page, -225, 325), a2 = await screen(page, -150, 400), palm = await screen(page, 250, 650);
        await touch('touchStart', [{x: a.x, y: a.y, id: 1}]);
        await touch('touchMove', [{x: mid.x, y: mid.y, id: 1}]);
        await touch('touchStart', [{x: mid.x, y: mid.y, id: 1}, {x: palm.x, y: palm.y, id: 2}]);
        await touch('touchMove', [{x: a2.x, y: a2.y, id: 1}, {x: palm.x + 6, y: palm.y + 6, id: 2}]);
        await touch('touchMove', [{x: palm.x + 6, y: palm.y + 6, id: 2}]); // finger 1 lifts, palm still down
        await touch('touchEnd', []);
        const s = await st(page);
        check('R1 the intended area is kept and the palm adds nothing', s.pending.length === 1 && JSON.stringify(s.pending[0]) === '[-300,-150,250,400]', s);
        noErrors('R2', page); await page.close();
    },
    async S() { // a renamed sensor is found without any device setting
        const page = await open('?prefix=living_room_fp400&auto=1');
        const r = await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); return {device: c.device, desk: c.drafts[1]?.name}; });
        check('S1 the card finds a renamed FP400 on its own', r.device === 'living_room_fp400' && r.desk === 'Desk', r);
        noErrors('S2', page); await page.close();
    },
    async N() { // pan and zoom still work
        const page = await open();
        const v0 = (await st(page)).view;
        await drag(page, [300, 300], [300, 200]);
        const s = await st(page);
        check('N1 dragging empty space pans the map', s.view.y !== v0.y, {v0, v: s.view});
        const c = await screen(page, 0, 300);
        await page.mouse.move(c.x, c.y); await page.mouse.wheel(0, -300); await page.waitForTimeout(100);
        const s2 = await st(page);
        check('N2 mouse wheel zooms', s2.view.width < s.view.width, {before: s.view, after: s2.view});
        noErrors('N3', page); await page.close();
    },
    async T() { // doorways and outside-room cells go to their own masks
        const page = await open('?latency=100');
        await btn(page, 'areas').click();
        await typeBtn(page, 'entry_exit').click();
        await drag(page, [250, 0], [350, 100]);
        await typeBtn(page, 'edge').click();
        await drag(page, [-400, 650], [400, 800]);
        let s = await st(page);
        check('T1 each drawn area keeps its own type', JSON.stringify(s.ops) === '["entry_exit:add","edge:add"]' && s.areaType === 'edge', s);
        await btn(page, 'save').click(); await waitIdle(page);
        const x = await sim(page);
        check('T2 the doorway lands in the entry/exit mask only', sameBits(maskSet(x.entry), bitsOf([[250, 350, 0, 100]])) && /^0+$/.test(x.mask), x);
        check('T3 the outside-room cells land in the edge mask only', sameBits(maskSet(x.edge), bitsOf([[-400, 400, 650, 800]])), x);
        check('T4 one confirmed call per area, in order', JSON.stringify(x.calls) === JSON.stringify(['entry_exit_zone_add={"x_min":250,"x_max":350,"y_min":0,"y_max":100}', 'edge_zone_add={"x_min":-400,"x_max":400,"y_min":650,"y_max":800}']), x.calls);
        check('T5 doorway and outside-room cells are drawn where they were painted', JSON.stringify(await cellBox(page, 'entry_exit')) === '[250,350,0,100]' && JSON.stringify(await cellBox(page, 'edge')) === '[-400,400,650,800]');
        noErrors('T6', page); await page.close();
    },
    async U() { // erase part of a saved area
        const page = await open('?latency=100');
        await btn(page, 'areas').click(); await drag(page, [-300, 200], [-100, 400]);
        await btn(page, 'save').click(); await waitIdle(page);
        await btn(page, 'areas').click(); await toolBtn(page, 'remove').click();
        await drag(page, [-300, 200], [-200, 400]);
        let s = await st(page);
        check('U1 erased cells fade before Save', s.gone === 8 && s.cells === 8 && JSON.stringify(s.ops) === '["interference:remove"]', s);
        await btn(page, 'save').click(); await waitIdle(page);
        const x = await sim(page); s = await st(page);
        check('U2 the sensor keeps only the cells that were not erased', sameBits(maskSet(x.mask), bitsOf([[-200, -100, 200, 400]])) && x.calls.at(-1).startsWith('interference_zone_remove='), x);
        check('U3 the map shows the same', s.cells === 8 && s.gone === 0 && JSON.stringify(await cellBox(page, 'interference')) === '[-200,-100,200,400]', s);
        noErrors('U4', page); await page.close();
    },
    async V() { // Clear all only clears the chosen type
        const page = await open('?latency=100');
        await btn(page, 'areas').click(); await drag(page, [-300, 200], [-200, 300]);
        await typeBtn(page, 'entry_exit').click(); await drag(page, [200, 0], [300, 100]);
        await btn(page, 'save').click(); await waitIdle(page);
        await btn(page, 'areas').click(); await typeBtn(page, 'entry_exit').click(); await btn(page, 'clear-area').click();
        await btn(page, 'save').click(); await waitIdle(page);
        const x = await sim(page);
        check('V1 doorways are cleared and ignore spots stay', /^0+$/.test(x.entry) && sameBits(maskSet(x.mask), bitsOf([[-300, -200, 200, 300]])) && x.calls.includes('entry_exit_clear=confirm') && !x.calls.includes('interference_clear=confirm'), x);
        noErrors('V2', page); await page.close();
    },
    async W() { // the 0.1.0 converter: ignore spots only
        const page = await open('?oldconv=1&latency=100');
        await btn(page, 'areas').click();
        const disabled = await page.evaluate(() => [...document.querySelector('fp400-zone-card').shadowRoot.querySelectorAll('.area-type')].map(b => `${b.dataset.type}:${b.disabled}:${b.querySelector('small').textContent}`));
        check('W1 doorway and outside room ask for the newer converter', JSON.stringify(disabled) === JSON.stringify(['interference:false:0 cells', 'entry_exit:true:Needs the newer converter', 'edge:true:Needs the newer converter']), disabled);
        await drag(page, [-300, 250], [-150, 400]);
        await btn(page, 'save').click(); await waitIdle(page);
        const x = await sim(page);
        check('W2 ignore spots still save', sameBits(maskSet(x.mask), bitsOf([[-300, -150, 250, 400]])), x);
        const row = await page.locator('fp400-zone-card .zone-row[data-zone="1"] small').textContent();
        check('W3 zone rows work without people counts', row === 'Occupied', row);
        noErrors('W4', page); await page.close();
    },
    async X() { // sensor settings apply right away and wait for the sensor
        const page = await open('?latency=150');
        await btn(page, 'settings').first().click();
        let shown = await page.evaluate(() => { const r = document.querySelector('fp400-zone-card').shadowRoot; return {settings: getComputedStyle(r.querySelector('#settings')).display, zones: getComputedStyle(r.querySelector('#zone-list').parentElement).display}; });
        check('X1 Settings replaces the zone list in the sidebar', shown.settings !== 'none' && shown.zones === 'none', shown);
        await setting(page, 'presence_sensitivity').selectOption('high');
        await waitMessage(page, /Saved: Sensitivity/);
        let c = await calls(page);
        check('X2 sensitivity is sent as one select_option and confirmed', c.length === 1 && c[0].domain === 'select' && c[0].service === 'select_option' && c[0].entity_id === 'select.presence_sensitivity' && c[0].option === 'high', c);
        await setting(page, 'ai_high_precision').click();
        await waitMessage(page, /Saved: Better person recognition/);
        await setting(page, 'absence_timeout').fill('30'); await setting(page, 'absence_timeout').press('Enter');
        await waitMessage(page, /Saved: Empty after/);
        await setting(page, 'installation_height').fill('245'); await setting(page, 'installation_height').press('Enter');
        await waitMessage(page, /Saved: Height/);
        c = await calls(page);
        check('X3 switches and numbers use the right services (height in mm)', JSON.stringify(c.slice(1).map(x => [x.service, x.entity_id, x.value ?? null])) === JSON.stringify([['turn_on', 'switch.ai_high_precision', null], ['set_value', 'number.absence_timeout', 30], ['set_value', 'number.installation_height', 2450]]), c);
        await setting(page, 'absence_timeout').fill('301'); await setting(page, 'absence_timeout').press('Enter');
        const s = await st(page);
        check('X4 an out-of-range number is refused without calling the sensor', /from 0 to 300/.test(s.message) && (await calls(page)).length === 4, s.message);
        const options = await setting(page, 'installation_mode').evaluate(el => [...el.options].map(o => o.value));
        check('X5 the read-only "unknown" mounting value is not offered', JSON.stringify(options) === '["wall","ceiling"]', options);
        await btn(page, 'learn').click();
        check('X6 Learn asks first and sends nothing', (await calls(page)).length === 4, await calls(page));
        await page.waitForTimeout(600); // a second press within 0.5 s is the same double-click (F11)
        await btn(page, 'learn').click();
        await page.waitForTimeout(100);
        check('X7 clearing the old result does not finish learning',await page.evaluate(()=>document.querySelector('fp400-zone-card').learnBefore!==undefined),await st(page));
        await waitMessage(page, /Room learning finished\./, 8000);
        check('X7 the second press starts learning and the card reports the result', (await calls(page)).at(-1).service === 'press', await calls(page));
        await setting(page, 'forget_still_targets').fill('15'); await setting(page, 'forget_still_targets').press('Enter');
        await waitMessage(page, /Saved: Forget still dots after/);
        const forget = (await calls(page)).at(-1);
        check('X7b forgetting still dots is set in minutes', forget.service === 'set_value' && forget.entity_id === 'number.forget_still_targets' && forget.value === 15, forget);
        await setting(page, 'forget_still_targets').fill('241'); await setting(page, 'forget_still_targets').press('Enter');
        const refused = (await st(page)).message, after = await calls(page);
        check('X7c more than 240 minutes is refused without calling the sensor', /from 0 to 240/.test(refused) && JSON.stringify(after.at(-1)) === JSON.stringify(forget), refused);
        await page.locator('fp400-zone-card #settings [data-action="settings"]').click();
        shown = await page.evaluate(() => getComputedStyle(document.querySelector('fp400-zone-card').shadowRoot.querySelector('#zone-list').parentElement).display);
        check('X8 closing settings brings the zone list back', shown !== 'none', shown);
        noErrors('X9', page); await page.close();
    },
    async Y() { // forget a ghost, then ignore its spot
        const page = await open('?latency=150');
        await clickAt(page, -160, 260);
        let s = await st(page);
        check('Y1 clicking a dot shows that target', s.target === 4 && /TARGET 5/.test(s.inspector), s);
        await btn(page, 'forget-target').click();
        await waitMessage(page, /Target 5 is gone/);
        const c = await calls(page);
        check('Y2 Forget sends the raw target id to remove_target', c.length === 1 && c[0].entity_id === 'text.remove_target' && c[0].value === '4', c);
        await btn(page, 'ignore-target').click();
        s = await st(page);
        check('Y3 Ignore this spot adds an unsaved 1 × 1 m ignore spot where the target was', s.mode === 'areas' && JSON.stringify(s.pending) === '[[-200,-100,200,300]]' && JSON.stringify(s.ops) === '["interference:add"]', s);
        await btn(page, 'save').click(); await waitIdle(page);
        const x = await sim(page);
        check('Y4 Save writes that spot to the sensor', sameBits(maskSet(x.mask), bitsOf([[-200, -100, 200, 300]])), x);
        noErrors('Y5', page); await page.close();
    },
    async RA() { // issue #1: a sensor in a corner, with the map turned 45°
        const page = await open('?rotation=45&latency=100');
        const geo = () => page.evaluate(() => { const r = document.querySelector('fp400-zone-card').shadowRoot;
            return {frame: r.querySelector('#sensor-frame').getAttribute('transform'), desk: r.querySelector('[data-map-zone="1"]').getAttribute('transform'),
                dots: [...r.querySelectorAll('#targets .target circle.hit')].map(c => [Number(c.getAttribute('cx')), Number(c.getAttribute('cy'))])}; });
        const g = await geo();
        check('RA1 the sensor\'s frame and zones drawn before turn with the map', g.frame === 'rotate(45)' && g.desk === 'rotate(45)', g);
        check('RA2 targets sit at their turned positions', g.dots.some(([x, y]) => Math.abs(x - 40.3) < 0.2 && Math.abs(y + 75.7) < 0.2), g);
        await btn(page, 'draw').click();
        await drag(page, [100, 300], [300, 450]);
        await btn(page, 'save').click(); await waitIdle(page);
        const saved = await page.evaluate(() => JSON.parse(document.querySelector('fp400-zone-card')._hass.states['text.0x54ef440000000001_software_zone_3_config'].state));
        check('RA3 a zone drawn on the turned map is saved with that turn, square to the map', saved.rotation === 45 && saved.x_min === 100 && saved.x_max === 300 && saved.y_min === 300 && saved.y_max === 450, saved);
        const t3 = await page.evaluate(() => document.querySelector('fp400-zone-card').shadowRoot.querySelector('[data-map-zone="3"]').getAttribute('transform'));
        check('RA4 and it is drawn without any extra turn', t3 === null, t3);
        await btn(page, 'areas').click();
        await drag(page, [-200, 300], [-50, 450]);
        const preview = await page.evaluate(() => [...document.querySelector('fp400-zone-card').draftBits('interference')]);
        await btn(page, 'save').click(); await waitIdle(page);
        const x = await sim(page), shapes = await page.evaluate(() => window.__sim.shapes);
        check('RA5 an area painted on the turned map goes to the converter as corner points', shapes.length === 1 && shapes[0].points?.length === 4, shapes);
        check('RA6 the sensor stores exactly the cells the map showed before Save', preview.length > 0 && sameBits(maskSet(x.mask), new Set(preview)), {preview, mask: [...maskSet(x.mask)]});
        noErrors('RA7', page); await page.close();
    },
    async RB() { // the map turn is a setting kept with the sensor
        const page = await open('?latency=100');
        await btn(page, 'settings').first().click();
        await setting(page, 'map_rotation').fill('-45'); await setting(page, 'map_rotation').press('Enter');
        await waitMessage(page, /Saved: Turn the map/);
        const r = await page.evaluate(() => ({frame: document.querySelector('fp400-zone-card').shadowRoot.querySelector('#sensor-frame').getAttribute('transform'), call: window.__sim.calls.at(-1)}));
        check('RB1 Turn the map is saved with the sensor and turns the map', r.frame === 'rotate(-45)' && r.call.service === 'set_value' && r.call.value === -45, r);
        noErrors('RB2', page); await page.close();
    },
    async RG() { // issue #16: a ceiling sensor sees behind itself, so zones can go there
        const page = await open('?latency=100');
        const mount = async value => {
            await btn(page, 'settings').first().click();
            await setting(page, 'installation_mode').selectOption(value); await waitMessage(page, /Saved: Mounted on/);
            await page.locator('fp400-zone-card #settings [data-action="settings"]').click();
        };
        await mount('ceiling');
        await page.waitForFunction(() => document.querySelector('fp400-zone-card').limits.y_min === -600);
        const map = await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'), r = c.shadowRoot, range = r.querySelector('#range');
            return {range: ['x', 'y', 'width', 'height'].map(a => Number(range.getAttribute(a))), cone: r.querySelector('#view-cone').getAttribute('visibility'), view: c.view}; });
        check('RG1 on the ceiling the map reaches 6 m all around the sensor and the view centres on it', JSON.stringify(map.range) === '[-600,-600,1200,1200]' && map.cone === 'hidden' && map.view.y < 0 && map.view.y + map.view.height > 0, map);
        await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); c.view = {x: -600, y: -600, width: 1200, height: 1200}; c.render(); });
        await btn(page, 'draw').click();
        await drag(page, [-300, -200], [100, -550]);
        await btn(page, 'save').click(); await waitIdle(page);
        const saved = await page.evaluate(() => JSON.parse(document.querySelector('fp400-zone-card')._hass.states['text.0x54ef440000000001_software_zone_3_config'].state));
        check('RG2 a zone drawn behind the sensor is saved there', saved.x_min === -300 && saved.x_max === 100 && saved.y_min === -550 && saved.y_max === -200, saved);
        // #19: on the ceiling the sensor's area grid runs from 5 m behind it to 5 m ahead, so areas can go behind it too.
        await btn(page, 'areas').click();
        check('RG3 painting areas says how far they reach on the ceiling', /5 m in front of and behind/.test((await st(page)).message), (await st(page)).message);
        await drag(page, [-100, -100], [0, -200]);
        await btn(page, 'save').click(); await waitIdle(page);
        const x = await sim(page);
        check('RG4 an ignore spot painted behind the sensor lands in the rows behind it', sameBits(maskSet(x.mask), bitsOf([[-100, 0, -200, -100]], -500)) && x.calls.at(-1) === 'interference_zone_add={"x_min":-100,"x_max":0,"y_min":-200,"y_max":-100}', x);
        check('RG5 and is drawn where it was painted', JSON.stringify(await cellBox(page, 'interference')) === '[-100,0,-200,-100]', await cellBox(page, 'interference'));
        await page.keyboard.press('Escape');
        await mount('wall');
        await page.waitForFunction(() => document.querySelector('fp400-zone-card').limits.y_min === -50);
        const back = await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); return {zone: c.drafts[3], dirty: c.dirty.size, cone: c.shadowRoot.querySelector('#view-cone').getAttribute('visibility')}; });
        check('RG6 back on the wall the zone stays as saved', back.zone?.y_min === -550 && back.dirty === 0 && back.cone === 'visible', back);
        check('RG7 and the same cells are drawn from the sensor forwards, where a wall sensor uses them', JSON.stringify(await cellBox(page, 'interference')) === '[-100,0,300,400]', await cellBox(page, 'interference'));
        noErrors('RG8', page); await page.close();
    },
    async RH() { // issue #16 follow-up: a ceiling sensor on a turned map paints both in front of and behind itself
        const page = await open('?rotation=90&latency=100');
        await btn(page, 'settings').first().click();
        await setting(page, 'installation_mode').selectOption('ceiling'); await waitMessage(page, /Saved: Mounted on/);
        await page.locator('fp400-zone-card #settings [data-action="settings"]').click();
        await page.waitForFunction(() => document.querySelector('fp400-zone-card').limits.y_min === -600);
        await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); c.view = {x: -600, y: -600, width: 1200, height: 1200}; c.render(); });
        await btn(page, 'areas').click();
        await drag(page, [-300, -200], [300, -100]);
        const preview = await page.evaluate(() => [...document.querySelector('fp400-zone-card').draftBits('interference')]), rows = preview.map(b => b >> 4);
        check('RH1 a strip across the turned map fills cells on both sides of the sensor', Math.min(...rows) < 10 && Math.max(...rows) >= 10, rows);
        await btn(page, 'save').click(); await waitIdle(page);
        const x = await sim(page);
        check('RH2 the sensor stores exactly the cells the map showed', sameBits(maskSet(x.mask), new Set(preview)), {preview, mask: [...maskSet(x.mask)]});
        const drawn = await page.evaluate(() => document.querySelector('fp400-zone-card').shadowRoot.querySelectorAll('#areas rect.area-cell[data-type="interference"]:not(.gone)').length);
        check('RH3 and draws every one of them', drawn === preview.length, {drawn, cells: preview.length});
        noErrors('RH4', page); await page.close();
    },
    async RI() { // converter 0.7 over MQTT: whether each dot moves, what the sensor thinks it is, and People only
        const page = await open('?mqtt=1&latency=100&tick=1000');
        const dots = () => page.evaluate(() => Object.fromEntries([...document.querySelector('fp400-zone-card').shadowRoot.querySelectorAll('#targets .target[data-target]')].map(g => {
            const dot = g.querySelectorAll('circle')[1];
            return [g.dataset.target, {fill: dot.getAttribute('fill'), stroke: dot.getAttribute('stroke'), label: g.querySelector('text').textContent, title: g.querySelector('title')?.textContent ?? null, opacity: g.getAttribute('opacity')}];
        })));
        await page.waitForFunction(() => document.querySelector('fp400-zone-card').shadowRoot.querySelectorAll('#targets .target[data-target]').length === 2);
        let d = await dots();
        const source = await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); return {topics: window.__sim.topics, entity: 'sensor.0x54ef440000000001_targets_xy' in c._hass.states, live: c.shadowRoot.querySelector('#live').textContent.trim()}; });
        check('RI1 an admin gets the dots over MQTT while HA\'s tracking entities are off', JSON.stringify(source.topics) === '["zigbee2mqtt/0x54ef440000000001"]' && !source.entity && source.live === 'Live · 2 targets', source);
        check('RI2 the pet lying still is an amber ring named pet', d[4]?.fill === '#101d27' && d[4]?.stroke === '#ffb74d' && d[4]?.label === '5 · pet' && d[4]?.title === 'Dot 5 · still · pet' && d[4]?.opacity === null, d);
        check('RI3 the person moving at the desk is a filled white dot with just its number', d[1]?.fill === '#f6fbff' && d[1]?.label === '2' && d[1]?.title === 'Dot 2 · moving · person' && d[1]?.opacity === null, d);
        await clickAt(page, -160, 260);
        let s = await st(page);
        check('RI4 the pet\'s panel says it is still and what the sensor thinks it is', s.target === 4 && /The sensor sees something here right now\. Still right now\. The sensor thinks this is a pet\. Not a person\?/.test(s.inspector) && /Forget this target/.test(s.inspector), s.inspector);
        await btn(page, 'settings').first().click();
        const rows = await page.evaluate(() => [...document.querySelector('fp400-zone-card').shadowRoot.querySelectorAll('#settings .setting')].map(r => [r.querySelector('span').textContent, r.title]));
        const at = rows.findIndex(([label]) => label === 'Zones count only people');
        check('RI5 People only comes after Forget still dots after, with its hint', at > 0 && rows[at - 1][0] === 'Forget still dots after · min' && /pet, robot vacuum, fan, curtain, plant or air purifier/.test(rows[at][1]), rows);
        await setting(page, 'people_only').click();
        await waitMessage(page, /Saved: Zones count only people/);
        const call = (await calls(page)).at(-1);
        check('RI6 the switch turns People only on', call.domain === 'switch' && call.service === 'turn_on' && call.entity_id === 'switch.people_only', call);
        await page.waitForFunction(() => document.querySelector('fp400-zone-card').shadowRoot.querySelector('#targets .target[data-target="4"]')?.getAttribute('opacity') === '.45', null, {timeout: 5000}).catch(() => {});
        d = await dots();
        check('RI7 then the pet fades and the person does not', d[4]?.opacity === '.45' && d[4]?.title === 'Dot 5 · still · pet · zones ignore it' && d[1]?.opacity === null, d);
        await page.locator('fp400-zone-card #settings [data-action="settings"]').click();
        s = await st(page);
        check('RI8 and the pet\'s panel says zones ignore it', s.target === 4 && /The sensor thinks this is a pet\. Zones ignore it\. Not a person\?/.test(s.inspector), s.inspector);
        await clickAt(page, -25, 82);
        s = await st(page);
        check('RI9 a person\'s panel only says that they move', s.target === 1 && /right now\. Moving right now\. Not a person\?/.test(s.inspector) && !/thinks this is|ignore it\./.test(s.inspector), s.inspector);
        await page.evaluate(() => { window.__sim.targets[1].moving = true; window.__sim.sendTargets(); });
        d = await dots();
        check('RI10 a pet that starts moving in the same place is filled again', d[4]?.fill === '#ffb74d' && d[4]?.title === 'Dot 5 · moving · pet · zones ignore it', d);
        noErrors('RI11', page); await page.close();
    },
    async RC() { // issue #2: the card still names a sensor that was renamed
        const page = await open('?device=old_name');
        const r = await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); return {device: c.device, zones: Object.values(c.drafts).filter(Boolean).length, message: c.shadowRoot.querySelector('#message').textContent}; });
        check('RC1 the card falls back to the only FP400 and shows its zones', r.device === '0x54ef440000000001' && r.zones === 2, r);
        check('RC2 and says what to change', /old_name.*0x54ef440000000001/.test(r.message), r);
        noErrors('RC3', page); await page.close();
    },
    async RD() { // issue #2: Zigbee2MQTT offline must not look like deleted zones
        const page = await browser.newPage({viewport: {width: 1440, height: 900}});
        page.errors = []; page.on('pageerror', e => page.errors.push(String(e)));
        await page.goto(BASE + '?offline=1');
        await page.waitForFunction(() => document.querySelector('fp400-zone-card')?.mounted);
        await page.evaluate(() => { document.querySelector('fp400-zone-card').loadingGrace = 300; });
        await page.waitForFunction(() => /offline/.test(document.querySelector('fp400-zone-card').shadowRoot.querySelector('#zone-list').textContent), null, {timeout: 6000}).catch(() => {});
        const r = await page.evaluate(() => { const q = s => document.querySelector('fp400-zone-card').shadowRoot.querySelector(s); return {list: q('#zone-list').textContent, message: q('#message').textContent, live: q('#live').title}; });
        check('RD1 offline zones are explained, never shown as a blank canvas', !/blank canvas/.test(r.list) && /offline/.test(r.list) && /offline/.test(r.message), r);
        check('RD2 the live badge explains missing positions', /position reports/.test(r.live), r);
        noErrors('RD3', page); await page.close();
    },
    async RE() { // issue #2 follow-up: Home Assistant renamed zone 1's entity IDs (sensor renamed in HA)
        const page = await open('?renamed=1&latency=100');
        const r = await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); return {desk: c.drafts[1]?.name, loaded: c.loaded.size, id: c.entity('text', 'software_zone_1_config'), ws: window.__sim.ws}; });
        check('RE1 the card finds the renamed zone through the entity registry', r.desk === 'Desk' && r.loaded === 8 && r.id === 'text.kitchen_fp400_kitchen_zone_configuration' && r.ws.includes('config/entity_registry/get_entries'), r);
        await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        await page.locator('fp400-zone-card input[data-field="name"]').fill('Kitchen'); await page.locator('fp400-zone-card input[data-field="name"]').press('Enter');
        await btn(page, 'save').click(); await waitIdle(page);
        const call = await page.evaluate(() => window.__sim.calls.at(-1));
        const s = await st(page);
        check('RE2 saving writes to the renamed entity and is confirmed', call.entity_id === 'text.kitchen_fp400_kitchen_zone_configuration' && /"name":"Kitchen"/.test(call.value) && /^Saved/.test(s.message), {call, message: s.message});
        noErrors('RE3', page); await page.close();
    },
    async RF() { // positions paused: zones keep showing what the converter holds, not "Waiting for positions"
        const page = await open('?held=1');
        const r = await page.evaluate(() => { const q = s => document.querySelector('fp400-zone-card').shadowRoot.querySelector(s); return {pill: q('#live').textContent.trim(), tip: q('#live').title, row: q('.zone-row[data-zone="1"] small').textContent}; });
        check('RF1 the badge says positions are paused and explains it', r.pill === 'Positions paused' && /keep their last state/.test(r.tip), r);
        check('RF2 the zone still shows its held state', /^Occupied/.test(r.row), r);
        noErrors('RF3', page); await page.close();
    },
    async Z() { // zone rows show how many people and whether they move
        const page = await open();
        const row = await page.locator('fp400-zone-card .zone-row[data-zone="1"] small').textContent();
        check('Z1 the Desk row says one person, still', row === 'Occupied · 1 person, still', row);
        noErrors('Z2', page); await page.close();
    },
    async NS() { // native cells and telemetry use their own entities, including renamed ones
        const page = await open('?native=1&renamed=1&latency=200&held=1');
        check('NS1 software remains the default', await btn(page, 'zone-mode').textContent() === 'Software zones');
        await nativeMode(page);
        await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        const before = await page.evaluate(() => { const c=document.querySelector('fp400-zone-card');return {mask:c.saved[1].mask_hex,row:c.shadowRoot.querySelector('.zone-row[data-zone="1"] small').textContent}; });
        check('NS2 native occupancy and count work while positions are paused', before.row === 'Occupied · 2 people', before);
        check('NS3 the non-rectangular mask keeps its hole', await page.locator('fp400-zone-card #zones [data-map-zone="1"] rect').count() === 8);
        const name=page.locator('fp400-zone-card input[data-field="name"]');await name.fill('Sensor office');await name.press('Enter');
        check('NS4 switching is disabled while native edits are unsaved', await btn(page,'zone-mode').isDisabled());
        await btn(page,'save').click();
        check('NS5 a successful HA call alone does not finish the save', (await st(page)).saving);
        await waitIdle(page);
        let sent=await page.evaluate(()=>window.__sim.calls.at(-1));
        check('NS6 rename keeps every mask bit and addresses the renamed native entity', sent.entity_id==='text.kitchen_native_configuration'&&JSON.parse(sent.value).mask_hex===before.mask&&!('absence_timeout' in JSON.parse(sent.value)),sent);
        await page.locator('fp400-zone-card [data-action="native-paint"][data-tool="add"]').click();
        await drag(page,[-100,200],[-50,250]);
        await page.locator('fp400-zone-card [data-action="native-paint"][data-tool="remove"]').click();
        await drag(page,[50,200],[100,250]);
        await btn(page,'save').click();await waitIdle(page);
        sent=await page.evaluate(()=>window.__sim.calls.at(-1));
        check('NS7 paint and erase preserve the other cells and hole', sameBits(maskSet(JSON.parse(sent.value).mask_hex),new Set([71,72,73,86,88,102,103,104])),sent);
        await btn(page,'zone-mode').click();
        const software=await page.evaluate(()=>document.querySelector('fp400-zone-card').drafts[1]);
        check('NS8 software geometry and name are preserved', software.name==='Desk'&&software.x_min===-115,software);
        noErrors('NS9',page);await page.close();
    },
    async NT() { // an unknown sensor zone requires explicit authorization, including deletion
        for(const remove of [false,true]){
            const page=await open('?native=1&latency=100');await nativeMode(page);
            await page.locator('fp400-zone-card .zone-row[data-zone="2"]').click();
            if(remove)await btn(page,'delete').click();
            else {await page.locator('fp400-zone-card [data-action="native-paint"][data-tool="add"]').click();await drag(page,[200,400],[300,500]);}
            await btn(page,'save').click();
            check(`NT1 ${remove?'delete':'replace'} is blocked before confirmation`,(await page.evaluate(()=>window.__sim.calls.length))===0&&/Confirm/.test((await st(page)).message));
            await page.locator('fp400-zone-card input[data-overwrite="2"]').check();await btn(page,'save').click();await waitIdle(page);
            const sent=await page.evaluate(()=>window.__sim.calls.at(-1));const value=JSON.parse(sent.value);
            check(`NT2 ${remove?'delete':'replace'} sends explicit overwrite`,value.overwrite===true&&(remove?value.clear===true:maskSet(value.mask_hex).size===4),sent);
            noErrors('NT3',page);await page.close();
        }
    },
    async NF() { // failed writes retain the intended mask and require confirmation before retrying uncertainty
        const page=await open('?native=1&latency=100');await nativeMode(page);await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        const name=page.locator('fp400-zone-card input[data-field="name"]');await name.fill('Retry desk');await name.press('Enter');
        await page.evaluate(()=>{window.__sim.nativeFail='Sensor refused';});await btn(page,'save').click();await waitIdle(page);
        check('NF1 failure keeps edits and explains the error',/Sensor refused/.test((await st(page)).message)&&!(await btn(page,'save').isDisabled()));
        await page.locator('fp400-zone-card input[data-overwrite="1"]').check();await page.evaluate(()=>{window.__sim.nativeFail='';});await btn(page,'save').click();await waitIdle(page);
        check('NF2 explicit retry succeeds',/^Saved/.test((await st(page)).message)&&(await btn(page,'save').isDisabled()));
        noErrors('NF3',page);await page.close();
    },
    async NC() { // drawing uses only a confirmed free native slot
        const page=await open('?native=1&latency=100');await nativeMode(page);await btn(page,'draw').click();await drag(page,[-300,400],[-200,500]);
        const selected=await page.evaluate(()=>document.querySelector('fp400-zone-card').selected);
        check('NC1 drawing skips the unmanaged native ID',selected===3,selected);
        const timeout=page.locator('fp400-zone-card input[data-native-timeout="3"]');
        check('NC2 a new zone cannot write the empty delay before it exists',await timeout.isDisabled());
        await btn(page,'save').click();
        await page.waitForFunction(()=>document.querySelector('fp400-zone-card').nativeStatus(3)==='pending');
        await page.waitForTimeout(15500);
        check('NC3 finalization beyond 15 seconds stays pending without enabling the timeout',(await st(page)).saving&&await timeout.isDisabled()&&!/not confirmed/.test((await st(page)).message));
        await waitIdle(page,45000);
        const sent=await page.evaluate(()=>window.__sim.calls.at(-1));check('NC4 new native mask goes to that slot without a timeout',sent.entity_id==='text.0x54ef440000000001_native_zone_3_config'&&maskSet(JSON.parse(sent.value).mask_hex).size===4&&!('absence_timeout' in JSON.parse(sent.value)),sent);
        check('NC5 the sensor value becomes editable only after finalization',!(await timeout.isDisabled())&&await timeout.inputValue()==='10');
        await timeout.fill('25');await timeout.press('Enter');await waitMessage(page,/Saved: Zone 3 empty delay/);
        const writes=await page.evaluate(()=>window.__sim.calls);
        check('NC6 changing empty delay sends only the separate number setting',writes.length===2&&writes[1].domain==='number'&&writes[1].service==='set_value'&&writes[1].entity_id==='number.0x54ef440000000001_zone_3_absence_timeout'&&writes[1].value===25&&(await btn(page,'save').isDisabled()),writes);
        noErrors('NC7',page);await page.close();
    },
    async NO() { // native controls are optional; disabling them must not throw edits away
        const off=await open();
        check('NO1 (B2) without native zones in Zigbee2MQTT the zone type switch stays away, so the toolbar starts with Draw zone',await btn(off,'zone-mode').isHidden()&&await off.evaluate(()=>[...document.querySelector('fp400-zone-card').shadowRoot.querySelector('.map-tools').children].find(e=>e.getClientRects().length)?.dataset.action)==='draw'&&!(await off.evaluate(()=>document.querySelector('fp400-zone-card').native)));
        noErrors('NO2',off);await off.close();
        const on=await open('?native=1');
        check('NO2b (B2) with native zones there, it shows',await btn(on,'zone-mode').isVisible()&&await btn(on,'zone-mode').textContent()==='Software zones');
        await on.close();
        // On a phone the zone type and the snap sit behind the ⋯ button; without native zones only the snap is in it.
        const phone=await open('?phone',{viewport:{width:390,height:844}});
        await btn(phone,'more').click();
        const menu=await phone.evaluate(()=>{const r=document.querySelector('fp400-zone-card').shadowRoot,on=s=>r.querySelector(s).getClientRects().length>0;return {snap:on('.snap-wrap'),zones:on('[data-action="zone-mode"]'),open:r.querySelector('[data-action="more"]').getAttribute('aria-expanded')};});
        await phone.locator('fp400-zone-card #snap').selectOption('10');
        const snap=await phone.evaluate(()=>document.querySelector('fp400-zone-card').snap);
        await btn(phone,'more').click();
        const closed=await phone.evaluate(()=>document.querySelector('fp400-zone-card').shadowRoot.querySelector('.snap-wrap').getClientRects().length===0);
        check('NO2c (B2) the phone ⋯ menu still opens with just the snap, which works, and closes again',menu.snap&&!menu.zones&&menu.open==='true'&&snap===10&&closed,{menu,snap,closed});
        noErrors('NO2d',phone);await phone.close();
        const page=await open('?native=1&renamed=1&latency=200');await nativeMode(page);await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        const timeout=page.locator('fp400-zone-card input[data-native-timeout="1"]');
        await page.evaluate(()=>{const c=document.querySelector('fp400-zone-card'),id='number.kitchen_native_delay';c.hass.states[id]={...c.hass.states[id],state:'20'};c.hass={...c.hass};});
        check('NO3 independent number state updates refresh the native inspector',await timeout.inputValue()==='20');
        await timeout.fill('25');
        await page.evaluate(()=>{const c=document.querySelector('fp400-zone-card'),id='number.kitchen_native_delay';c.hass.states[id]={...c.hass.states[id],state:'15'};c.hass={...c.hass};});
        check('NO4 live updates preserve the value being typed',await timeout.inputValue()==='25');
        await timeout.press('Enter');await waitMessage(page,/Saved: Zone 1 empty delay/);
        const writes=await page.evaluate(()=>window.__sim.calls);
        check('NO5 renamed number entity is used without writing geometry',writes.length===1&&writes[0].domain==='number'&&writes[0].entity_id==='number.kitchen_native_delay'&&writes[0].value===25&&(await btn(page,'save').isDisabled()),writes);
        const name=page.locator('fp400-zone-card input[data-field="name"]');await name.fill('Keep this draft');await name.press('Enter');
        await page.evaluate(()=>{const c=document.querySelector('fp400-zone-card');for(const id of Object.keys(c.hass.states))if(id.includes('_native_zone_')||id==='text.kitchen_native_configuration')delete c.hass.states[id];c.hass={...c.hass};});
        check('NO6 removing native controls keeps the draft and blocks writes',await name.inputValue()==='Keep this draft'&&await btn(page,'save').isDisabled()&&await timeout.isDisabled());
        await btn(page,'discard').click();await btn(page,'zone-mode').click();
        check('NO7 discard permits returning to software zones',await btn(page,'zone-mode').textContent()==='Software zones'&&await page.locator('fp400-zone-card .zone-row[data-zone="1"] strong').textContent()==='Desk');
        noErrors('NO8',page);await page.close();
    },
    async OM() { // issue #29: the card opens on the zones used last, or on native ones if only those are in use
        const kind=page=>btn(page,'zone-mode').textContent(),first=page=>page.locator('fp400-zone-card .zone-row[data-zone="1"] strong').textContent();
        const reload=async page=>{await page.reload();await page.waitForFunction(()=>document.querySelector('fp400-zone-card')?.loaded?.size===8);};
        const page=await open('?native=1&registry=1&latency=100');
        check('OM1 with both kinds in use, the first visit opens on software zones',await kind(page)==='Software zones'&&await first(page)==='Desk');
        await slowClick(btn(page,'zone-mode'),page);
        check('OM2 a click switches to native zones',await kind(page)==='Native zones'&&await first(page)==='Sensor desk');
        await reload(page);
        check('OM3 the next visit opens on native zones',await kind(page)==='Native zones'&&await first(page)==='Sensor desk');
        check('OM4 with the native tools, and nothing unsaved',await btn(page,'save').isDisabled()&&await page.locator('fp400-zone-card #snap').isDisabled()&&await page.locator('fp400-zone-card #zones [data-map-zone="1"] rect').count()===8);
        await slowClick(btn(page,'zone-mode'),page);await reload(page);
        check('OM5 and after switching back, on software zones',await kind(page)==='Software zones'&&await first(page)==='Desk');
        await slowClick(btn(page,'zone-mode'),page);
        await page.goto(BASE+'?registry=1');await page.waitForFunction(()=>document.querySelector('fp400-zone-card')?.loaded?.size===8);
        check('OM6 without native zones in Zigbee2MQTT it opens on software zones again',await kind(page)==='Software zones'&&await first(page)==='Desk'&&!/unavailable/.test((await st(page)).message),await st(page));
        noErrors('OM7',page);await page.close();
        const only=await open('?native=1&nosoftware=1&registry=1&latency=100');
        check('OM8 with only native zones in use, the first visit opens on them',await kind(only)==='Native zones'&&await first(only)==='Sensor desk');
        await slowClick(btn(only,'zone-mode'),only);
        check('OM9 and software zones are still one click away',await kind(only)==='Software zones'&&/blank canvas/.test(await only.locator('fp400-zone-card #zone-list').textContent()));
        await only.evaluate(()=>{const c=document.querySelector('fp400-zone-card');c.view={x:-400,y:-50,width:800,height:900};c.render();});
        await btn(only,'draw-first').click();await drag(only,[-300,300],[-100,500]); // an empty room has one Draw zone button, the big one (L18)
        check('OM10 drawing the first software zone there works',await first(only)==='Zone 1'&&await btn(only,'zone-mode').isDisabled());
        noErrors('OM11',only);await only.close();
    },
    async EN() { // issue #25: entity names on Home Assistant 2026.11 and later, which puts the device's name in front
        const page=await open('?native=1&registry=1&admin=1&oldnames=1&latency=100');
        const friendly=()=>page.evaluate(()=>['software','native'].map(kind=>window.__sim.friendly(`${kind}_zone_1_occupancy`)));
        const named=async(...want)=>{for(let i=0;i<40;i++){if(JSON.stringify(await friendly())===JSON.stringify(want))return true;await page.waitForTimeout(50);}return false;};
        check('EN1 zones still called "Zone 1" get Home Assistant\'s own names back, for both kinds in one visit',await named('FP400 Software zone 1 occupancy','FP400 Native zone 1 occupancy'),await friendly());
        const rename=async to=>{await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click();const name=page.locator('fp400-zone-card input[data-field="name"]');await name.fill(to);await name.press('Enter');await btn(page,'save').click();await waitIdle(page);};
        await rename('Kitchen');check('EN2 naming a zone names its entities',await named('FP400 Kitchen occupancy','FP400 Native zone 1 occupancy'),await friendly());
        await rename('Office');check('EN3 and renaming it renames them',await named('FP400 Office occupancy','FP400 Native zone 1 occupancy'),await friendly());
        await btn(page,'zone-mode').click();await rename('Office');
        check('EN4 a native zone of the same name stays apart',await named('FP400 Office occupancy','FP400 Office sensor occupancy'),await friendly());
        await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click();await btn(page,'delete').click();await btn(page,'save').click();await waitIdle(page);
        check('EN5 deleting it gives Home Assistant\'s own name back',await named('FP400 Office occupancy','FP400 Native zone 1 occupancy'),await friendly());
        noErrors('EN6',page);await page.close();
    },
    async NB() { // a sensor zone marked as a bed is saved with type bed and stays a bed
        const page=await open('?native=1&latency=100');await nativeMode(page);
        await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        const bed=page.locator('fp400-zone-card input[data-field="bed"]'),row=page.locator('fp400-zone-card .zone-row[data-zone="1"] small');
        const sent=async()=>{const call=await page.evaluate(()=>window.__sim.calls.at(-1));return {raw:call.value,...JSON.parse(call.value)};};
        let s=await st(page);
        check('NB1 Bed zone starts unticked and says what it does',!(await bed.isChecked())&&!(await bed.isDisabled())&&/Bed zone/.test(s.inspector)&&/Newer sensor firmware \(0062 and later\) watches a bed more closely for someone asleep\./.test(s.inspector),s.inspector);
        await bed.click();
        check('NB2 ticking it is an unsaved change',await bed.isChecked()&&await row.textContent()==='Unsaved changes'&&!(await btn(page,'save').isDisabled()));
        await bed.click();
        check('NB3 unticking it again leaves nothing to save',!(await bed.isChecked())&&await btn(page,'save').isDisabled()&&await row.textContent()!=='Unsaved changes');
        await bed.click();await btn(page,'save').click();await waitIdle(page);
        let value=await sent();
        check('NB4 Save sends "type":"bed" with the same name and cells',value.raw.includes('"type":"bed"')&&value.name==='Sensor desk'&&maskSet(value.mask_hex).size===8,value);
        const back=await page.evaluate(()=>{const c=document.querySelector('fp400-zone-card');return {state:c._hass.states['text.0x54ef440000000001_native_zone_1_config'].state,saved:c.saved[1],dirty:c.dirty.size};});
        s=await st(page);
        check('NB5 it reads back as a bed: nothing unsaved and the box stays ticked',JSON.parse(back.state).type==='bed'&&back.saved.type==='bed'&&back.dirty===0&&await bed.isChecked()&&await row.textContent()!=='Unsaved changes'&&/^Saved/.test(s.message),{back,message:s.message});
        await page.locator('fp400-zone-card [data-action="native-paint"][data-tool="add"]').click();
        await drag(page,[-100,200],[-50,250]);
        check('NB6 painting another cell keeps it a bed',await bed.isChecked()&&await page.evaluate(()=>document.querySelector('fp400-zone-card').drafts[1].type)==='bed');
        await btn(page,'save').click();await waitIdle(page);
        value=await sent();
        check('NB7 and saves the new cell as a bed',value.type==='bed'&&maskSet(value.mask_hex).size===9,value);
        await bed.click();await btn(page,'save').click();await waitIdle(page);
        value=await sent();
        check('NB8 unticking saves an ordinary zone (no type) that stays unticked',!('type' in value)&&!(await bed.isChecked())&&await page.evaluate(()=>document.querySelector('fp400-zone-card').dirty.size)===0,value);
        noErrors('NB9',page);await page.close();
        const old=await open('?native=1&nosettings&latency=100');await nativeMode(old);
        await old.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        check('NB10 a converter without people_only (before 0.7) gets no Bed zone box, since it would drop the type',await old.locator('fp400-zone-card input[data-field="bed"]').count()===0&&await old.locator('fp400-zone-card input[data-field="name"]').count()===1);
        noErrors('NB11',old);await old.close();
    },
    async DEV1() { // audit 2026-12-22: device: office is office, never office_desk paired before it
        const page = await open('?registry=1&prefix=office&other=office_desk&device=office&latency=50');
        await page.waitForFunction(() => { const c = document.querySelector('fp400-zone-card'); return c.registryRead && c.loaded.size === 8; });
        const r = await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); return {device: c.device, ieee: c.fp?.ieee, zones: Object.values(c.drafts).filter(Boolean).map(z => z.name), message: c.shadowRoot.querySelector('#message').textContent, registry: c.registry?.map(d => d.label)}; });
        check('DEV1.1 with office_desk listed first, device: office still shows office\'s own zones', r.device === 'office' && r.ieee === '0x54ef440000000001' && JSON.stringify(r.zones) === '["Desk","Bed"]' && JSON.stringify(r.registry) === '["office_desk","office"]' && !/doesn't have/.test(r.message), r);
        await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        await page.locator('fp400-zone-card input[data-field="name"]').fill('Office desk'); await page.locator('fp400-zone-card input[data-field="name"]').press('Enter');
        await btn(page, 'save').click(); await waitIdle(page);
        const call = await page.evaluate(() => window.__sim.calls.at(-1));
        check('DEV1.2 and Save writes office\'s zone, not office_desk\'s', call.entity_id === 'text.office_software_zone_1_config' && /Office desk/.test(call.value), call);
        noErrors('DEV1.3', page); await page.close();
    },
    async DEV2() { // audit 2026-12-22: two Zigbee2MQTT instances, and live dots on the sensor's own base topic
        const page = await open('?registry=1&mqtt=1&prefix=upstairs&base=zigbee2mqtt_upstairs&friendly=Upstairs%20FP400&other=hall&device=upstairs&latency=50&tick=500');
        await page.waitForFunction(() => { const c = document.querySelector('fp400-zone-card'); return c.registryRead && c.loaded.size === 8 && c.mqttTopic; });
        await page.waitForFunction(() => document.querySelector('fp400-zone-card').shadowRoot.querySelectorAll('#targets .target[data-target]').length === 2, null, {timeout: 5000}).catch(() => {});
        const r = await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); return {device: c.device, base: c.fp?.baseTopic, zones: Object.values(c.drafts).filter(Boolean).map(z => z.name), message: c.shadowRoot.querySelector('#message').textContent, topic: c.mqttTopic, live: c.shadowRoot.querySelector('#live').textContent.trim(), registry: c.registry?.map(d => `${d.label}${d.baseTopic}`)}; });
        check('DEV2.1 the FP400 on the second Zigbee2MQTT is found and shown, not the first one\'s', r.device === 'upstairs' && r.base === 'zigbee2mqtt_upstairs' && JSON.stringify(r.zones) === '["Desk","Bed"]' && !/doesn't have/.test(r.message) && JSON.stringify(r.registry) === '["hallzigbee2mqtt","upstairszigbee2mqtt_upstairs"]', r);
        check('DEV2.2 its live dots come from its own base topic and Zigbee2MQTT name', r.topic === 'zigbee2mqtt_upstairs/Upstairs FP400' && r.live === 'Live · 2 targets', r);
        noErrors('DEV2.3', page); await page.close();
    },
    async DEV3() { // audit 2026-12-22: a custom base topic with / and _, and renamed switches found through the registry
        const page = await open('?renamedsettings=1&mqtt=1&base=z2m/home_1&friendly=Living%20Room%20FP400&latency=20');
        await page.waitForFunction(() => { const c = document.querySelector('fp400-zone-card'); return c.registryRead && c.mqttTopic; });
        const r = await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); return {topic: c.mqttTopic, recognition: c.entity('switch', 'ai_high_precision')}; });
        check('DEV3.1 on base topic z2m/home_1 the card hears the sensor on its own topic', r.topic === 'z2m/home_1/Living Room FP400', r);
        await btn(page, 'settings').first().click();
        const recognition = page.locator('fp400-zone-card [data-setting="switch.office_recognition"]');
        check('DEV3.2 a renamed switch shows in Settings', r.recognition === 'switch.office_recognition' && await recognition.count() === 1, r);
        await recognition.check(); await waitMessage(page, /Saved: Better person recognition/);
        const call = (await calls(page)).at(-1);
        check('DEV3.3 and turning it on changes that switch', call.domain === 'switch' && call.service === 'turn_on' && call.entity_id === 'switch.office_recognition', call);
        noErrors('DEV3.4', page); await page.close();
    },
    async DEV4() { // audit 2026-12-22: a zone configuration turned off in Home Assistant leaves out just that zone
        const ready = async query => {
            const page = await browser.newPage({viewport: {width: 1440, height: 900}});
            page.errors = []; page.on('pageerror', e => page.errors.push(String(e)));
            await page.goto(BASE + query);
            // A zone that stays away counts as off only after the card's grace, shortened here.
            await page.waitForFunction(() => document.querySelector('fp400-zone-card')?.mounted);
            await page.evaluate(() => { document.querySelector('fp400-zone-card').loadingGrace = 300; });
            await page.waitForFunction(() => document.querySelector('fp400-zone-card')?.firstFit, null, {timeout: 5000}).catch(() => {});
            await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); c.view = {x: -400, y: -50, width: 800, height: 900}; c.render(); });
            return page;
        };
        let page = await ready('?registry=1&off=8&latency=50');
        let s = await st(page);
        const zones = () => page.evaluate(() => Object.values(document.querySelector('fp400-zone-card').drafts).filter(Boolean).map(z => z.name));
        check('DEV4.1 the other zones load and Draw zone works', JSON.stringify(await zones()) === '["Desk","Bed"]' && !(await btn(page, 'draw').isDisabled()), {zones: await zones(), s});
        check('DEV4.2 the card names what is turned off, and does not blame Zigbee2MQTT', s.message === 'Zone 8 is left out: text.0x54ef440000000001_software_zone_8_config is turned off or missing in Home Assistant. Turn it on to use this zone.', s.message);
        await btn(page, 'draw').click(); await drag(page, [-300, 600], [-100, 800]);
        await btn(page, 'save').click(); await waitIdle(page);
        s = await st(page);
        const call = await page.evaluate(() => window.__sim.calls.at(-1));
        check('DEV4.3 a new zone goes into a slot Home Assistant has', call.entity_id === 'text.0x54ef440000000001_software_zone_3_config' && /^Saved/.test(s.message), {call, message: s.message});
        noErrors('DEV4.4', page); await page.close();
        page = await ready('?registry=1&off=1&latency=50');
        s = await st(page);
        const r = await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); return {device: c.device, zones: Object.values(c.drafts).filter(Boolean).map(z => z.name)}; });
        check('DEV4.5 with zone 1 turned off the card still finds the FP400 and its other zones', r.device === '0x54ef440000000001' && JSON.stringify(r.zones) === '["Bed"]' && /^Zone 1 is left out: text\.0x54ef440000000001_software_zone_1_config/.test(s.message) && !/No FP400/.test(s.message), {r, message: s.message});
        noErrors('DEV4.6', page); await page.close();
    },
    async DEV5() { // audit 2026-12-22: converter 0.6 (no people_only) on a ceiling would paint areas 5 m off, so the card won't
        const page = await open('?nopeople=1&latency=50');
        const mount = async value => {
            await btn(page, 'settings').first().click();
            await setting(page, 'installation_mode').selectOption(value); await waitMessage(page, /Saved: Mounted on/);
            await page.locator('fp400-zone-card #settings [data-action="settings"]').click();
        };
        await mount('ceiling');
        await page.waitForFunction(() => document.querySelector('fp400-zone-card').gridY0 === -500);
        await btn(page, 'areas').click();
        let s = await st(page);
        check('DEV5.1 on the ceiling Areas says the converter must be updated, and paints nothing', s.mode === 'select' && !s.areasDisabled && s.message === 'On the ceiling, areas need the newer converter. Update the FP400 converter in Zigbee2MQTT.', s);
        await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); c.view = {x: -600, y: -600, width: 1200, height: 1200}; c.render(); });
        await clickAt(page, -160, 260);
        check('DEV5.2 and Ignore this spot is off', (await st(page)).target === 4 && await btn(page, 'ignore-target').isDisabled());
        await btn(page, 'close-target').click();
        await mount('wall');
        await page.waitForFunction(() => document.querySelector('fp400-zone-card').gridY0 === 0);
        await btn(page, 'areas').click();
        s = await st(page);
        check('DEV5.3 on a wall the same converter paints areas as before', s.mode === 'areas' && /^Drag on the map to paint/.test(s.message), s);
        noErrors('DEV5.4', page); await page.close();
    },
    async DEV6() { // review 2026-12-22: the "left out" message stays true while zones arrive late or are turned on again
        const fresh = async query => {
            const page = await browser.newPage({viewport: {width: 1440, height: 900}});
            page.errors = []; page.on('pageerror', e => page.errors.push(String(e)));
            await page.goto(BASE + query);
            await page.waitForFunction(() => document.querySelector('fp400-zone-card')?.registryRead);
            return page;
        };
        // First pairing with the card open: zones 4 to 8 arrive a moment after the others.
        let page = await fresh('?registry=1&off=4,5,6,7,8&latency=50');
        await page.waitForTimeout(1500);
        let s = await st(page);
        check('DEV6.1 zones still on their way are not called turned off', !/left out|turned off/.test(s.message) && await btn(page, 'draw').isDisabled(), s.message);
        await page.evaluate(() => { for (const n of [4, 5, 6, 7, 8]) window.__sim.turnOn(n); });
        await page.waitForFunction(() => document.querySelector('fp400-zone-card').firstFit, null, {timeout: 5000}).catch(() => {});
        s = await st(page);
        check('DEV6.2 when they arrive the card is ready and says all is saved', s.message === 'All changes are saved.' && !(await btn(page, 'draw').isDisabled()), s.message);
        noErrors('DEV6.3', page); await page.close();
        // Zone 8 turned off, and turned on again while the card is open.
        page = await fresh('?registry=1&off=8&latency=50');
        await page.evaluate(() => { document.querySelector('fp400-zone-card').loadingGrace = 300; });
        await page.waitForFunction(() => document.querySelector('fp400-zone-card').firstFit, null, {timeout: 5000}).catch(() => {});
        s = await st(page);
        check('DEV6.4 the card says zone 8 is left out', /^Zone 8 is left out/.test(s.message), s.message);
        await page.evaluate(() => window.__sim.turnOn(8));
        await page.waitForFunction(() => document.querySelector('fp400-zone-card').loaded.size === 8, null, {timeout: 5000}).catch(() => {});
        s = await st(page);
        check('DEV6.5 turned on again, zone 8 loads and the message no longer says it is off', s.message === 'All changes are saved.' && await page.evaluate(() => document.querySelector('fp400-zone-card').loaded.size) === 8, s.message);
        noErrors('DEV6.6', page); await page.close();
    },
    async LANG() { // issue #31: the card follows the Home Assistant language, and English stays the fallback
        const page = await open('?lang=it&latency=50');
        const look = () => page.evaluate(() => { const r = document.querySelector('fp400-zone-card').shadowRoot, q = s => r.querySelector(s).textContent; return {title: q('h1'), legend: q('.legend'), list: q('#zone-list'), settings: q('#settings'), areas: q('#inspector')}; });
        let s = await st(page), v = await look();
        check('LANG1 an Italian profile gets the card in Italian, although Home Assistant names the language only after the card is set up', v.title === 'Zone della stanza' && s.saveLabel === 'Salva zone' && s.drawLabel === 'Disegna zona' && /Posizioni in tempo reale/.test(v.legend), {v, s});
        check('LANG2 the zone rows too', /Occupata · 1 persona, fermo/.test(v.list) && /Vuota/.test(v.list), v.list);
        await btn(page, 'draw').click(); await drag(page, [100, 400], [250, 550]);
        s = await st(page);
        check('LANG3 drawing counts the unsaved zone in Italian', s.message === '1 zona con modifiche non salvate.', s);
        await btn(page, 'save').click(); await waitIdle(page);
        s = await st(page);
        check('LANG4 and saving says so in Italian', s.message === 'Salvato. Le tue zone sono attive in Home Assistant.', s);
        await btn(page, 'areas').click();
        s = await st(page); v = await look();
        check('LANG5 areas: buttons, names and help in Italian', s.areasLabel === 'Fatto' && /Punto da ignorare/.test(v.areas) && s.message.startsWith('Trascina sulla mappa per dipingere celle «punto da ignorare».'), {s, areas: v.areas});
        await btn(page, 'areas').click();
        await page.locator('fp400-zone-card header [data-action="settings"]').click();
        v = await look();
        check('LANG6 sensor settings in Italian', /IMPOSTAZIONI DEL SENSORE/.test(v.settings) && /RILEVAMENTO/.test(v.settings) && /Sensibilità/.test(v.settings) && /Montato a/.test(v.settings), v.settings.slice(0, 300));
        await page.locator('fp400-zone-card header [data-action="settings"]').click();
        // The profile language changes: the card is drawn again in English and keeps working.
        await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); c._hass.locale.language = 'en-GB'; c.hass = {...c._hass}; });
        s = await st(page); v = await look();
        check('LANG7 switching the profile to English redraws the card in English', v.title === 'Room zones' && s.saveLabel === 'Save zones' && /Live target positions/.test(v.legend) && /Occupied · 1 person, still/.test(v.list), {v, s});
        check('LANG8 the last message stays until the next one', s.message === 'Aree chiuse.', s.message);
        await btn(page, 'draw').click(); await drag(page, [-350, 600], [-250, 700]);
        s = await st(page);
        check('LANG9 the redrawn card still draws and counts in English', s.message === '1 zone with unsaved changes.' && s.mode === 'select' && !s.saveDisabled, s);
        await btn(page, 'discard').click();
        noErrors('LANG10', page); await page.close();
        const other = await open('?lang=xx');
        check('LANG11 a language the card does not have shows English', await other.locator('fp400-zone-card h1').textContent() === 'Room zones');
        noErrors('LANG12', other); await other.close();
    },
    async FRENCH() { // PR #35: a French profile gets the card in French, and the longer French words fit on a desktop and a phone
        const overflow = page => page.evaluate(() => {
            const r = document.querySelector('fp400-zone-card').shadowRoot, out = [];
            for (const el of r.querySelectorAll('button, label, h1, h2, h3, small, .toggle-label, .zone-row strong, .zone-row span, .bar span, .legend, select')) {
                if (!el.getClientRects().length || !el.textContent.trim()) continue;
                if (el.scrollWidth > el.clientWidth + 1) out.push(el.textContent.trim().slice(0, 60));
            }
            const tools = [...r.querySelectorAll('.map-tools button, .map-tools .snap-wrap')].filter(e => e.getClientRects().length).map(e => e.getBoundingClientRect()), map = r.querySelector('svg.map')?.getBoundingClientRect();
            tools.forEach((a, i) => { if (map && (a.left < map.left - 1 || a.right > map.right + 1)) out.push('a map button sticks out of the map'); tools.slice(i + 1).forEach(b => { if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.push('two map buttons overlap'); }); });
            const sb = r.querySelector('.sidebar');
            if (sb && sb.scrollWidth > sb.clientWidth + 1) out.push('side panel scrolls sideways');
            return out;
        });
        for (const [name, query, viewport] of [['desktop', '?panel&mqtt&admin&tick=600000&lang=fr-FR', {width: 2276, height: 1300}], ['laptop', '?mqtt&admin&tick=600000&lang=fr', {width: 1280, height: 900}], ['phone', '?phone&mqtt&admin&tick=600000&lang=fr', {width: 390, height: 844}]]) {
            const page = await open(query, {viewport});
            const s = await st(page), title = await page.locator('fp400-zone-card h1').textContent();
            check(`FRENCH ${name}: the card is in French`, title === 'Zones de la pièce' && s.saveLabel === 'Enregistrer les zones' && s.drawLabel === 'Dessiner une zone', {title, s});
            const seen = {zones: await overflow(page)};
            await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click(); await page.waitForTimeout(200);
            seen.zone = await overflow(page);
            await page.keyboard.press('Escape');
            if (name === 'phone') await btn(page, 'more').click().catch(() => {});
            await btn(page, 'settings').first().click(); await page.waitForTimeout(300);
            seen.settings = await overflow(page);
            check(`FRENCH ${name}: no French word is cut off or pushes the side panel sideways`, Object.values(seen).every(list => !list.length), seen);
            noErrors(`FRENCH ${name}`, page); await page.close();
        }
    },
    async TOOLSFIT() { // the map buttons stay inside the map on small phones in every language: words that do not fit fold to their icon
        const look = page => page.evaluate(() => {
            const r = document.querySelector('fp400-zone-card').shadowRoot, map = r.querySelector('svg.map').getBoundingClientRect(), tools = r.querySelector('.map-tools');
            const shown = [...tools.children].filter(e => e.getClientRects().length).map(e => e.getBoundingClientRect());
            const words = a => { const sp = r.querySelector(`[data-action="${a}"] span`); return sp && sp.getBoundingClientRect().width > 2; };
            return {inside: shown.every(b => b.left >= map.left - 1 && b.right <= map.right + 1), draw: words('draw'), areas: words('areas'),
                names: ['draw', 'areas'].map(a => r.querySelector(`[data-action="${a}"] span`).textContent.trim()).every(Boolean)};
        });
        for (const lang of ['en', 'it', 'fr']) for (const width of [320, 360, 390]) {
            const page = await open(`?phone&mqtt&admin&tick=600000&lang=${lang}`, {viewport: {width, height: 800}});
            let v = await look(page);
            check(`TOOLSFIT ${lang} ${width} px: the map buttons are inside the map, and both keep their words for screen readers`, v.inside && v.names, v);
            if (width === 390 && lang !== 'fr') check(`TOOLSFIT ${lang} ${width} px: on a normal phone both buttons keep their words`, v.draw && v.areas, v);
            if (width >= 360) check(`TOOLSFIT ${lang} ${width} px: Draw zone keeps its words`, v.draw, v);
            await btn(page, 'draw').click(); v = await look(page);
            check(`TOOLSFIT ${lang} ${width} px: while drawing, the buttons still fit`, v.inside, v);
            await btn(page, 'draw').click(); await btn(page, 'areas').click(); v = await look(page);
            check(`TOOLSFIT ${lang} ${width} px: in Areas, the buttons still fit`, v.inside, v);
            noErrors(`TOOLSFIT ${lang} ${width}`, page); await page.close();
        }
        const wide = await open('?mqtt&admin&tick=600000&lang=fr', {viewport: {width: 1280, height: 900}}), v = await look(wide);
        check('TOOLSFIT on a laptop the French buttons keep their words', v.inside && v.draw && v.areas, v);
        noErrors('TOOLSFIT laptop', wide); await wide.close();
    },
    async F11() { // review 2026-12-24 F11 + F8: Learn needs two deliberate presses, says when it is learning, and tidies up
        const page = await open('?mqtt&admin&latency=300');
        await page.locator('fp400-zone-card header [data-action="settings"]').click();
        const learn = btn(page, 'learn'), presses = async () => (await calls(page)).filter(c => c.entity_id === 'button.spatial_learning').length;
        const look = () => page.evaluate(() => { const r = document.querySelector('fp400-zone-card').shadowRoot, b = r.querySelector('[data-action="learn"]'); return {label: b.textContent.trim(), disabled: b.disabled, message: r.querySelector('#message').textContent.trim(), bar: r.querySelector('#savebar').dataset.state}; });
        await learn.dblclick();
        await page.waitForTimeout(150);
        let s = await look();
        check('F11.1 a double-click only asks: nothing is sent and the button waits for the second press', await presses() === 0 && s.label === 'Room empty? Press again to start' && /^Leave the room empty/.test(s.message), s);
        await page.waitForTimeout(500);
        await slowClick(learn, page);
        await page.waitForFunction(() => document.querySelector('fp400-zone-card').shadowRoot.querySelector('[data-action="learn"]').disabled, null, {timeout: 2000}).catch(() => {});
        s = await look();
        check('F11.2 a deliberate second press starts learning, and the button says so and is turned off', await presses() === 1 && s.label === 'Learning…' && s.disabled, s);
        // The panel is redrawn when the sensor answers, so wait for the button to be on screen before pressing it.
        let box = null;
        for (let i = 0; i < 20 && !box; i++) { box = await learn.boundingBox(); if (!box) await page.waitForTimeout(100); }
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        check('F11.3 a press while it learns sends nothing', await presses() === 1, await calls(page));
        await waitMessage(page, /^Room learning finished\.$/, 8000);
        s = await look();
        check('F11.4 when the sensor reports, the button is back', s.label === 'Learn the empty room' && !s.disabled, s);
        await slowClick(learn, page);
        s = await look();
        check('F11.5 a single press asks again', s.label === 'Room empty? Press again to start' && /^Leave the room empty/.test(s.message), s);
        await page.waitForFunction(() => document.querySelector('fp400-zone-card').shadowRoot.querySelector('[data-action="learn"]').textContent.trim() === 'Learn the empty room', null, {timeout: 9000}).catch(() => {});
        s = await look();
        check('F11.6 when the 8 s are up, the question is gone from the button and from the message', s.label === 'Learn the empty room' && s.message === '' && s.bar === 'idle' && await presses() === 1, s);
        noErrors('F11.7', page); await page.close();
    },
    async F12() { // review 2026-12-24 F12: 'Read settings from the sensor' asks once per click
        const page = await open('?admin');
        await page.locator('fp400-zone-card header [data-action="settings"]').click();
        const refresh = btn(page, 'refresh'), asked = async () => (await calls(page)).filter(c => c.entity_id === 'button.refresh_configuration').length;
        await refresh.dblclick();
        await page.waitForTimeout(150);
        check('F12.1 a double-click asks the sensor once', await asked() === 1, await calls(page));
        check('F12.2 the button rests for a moment', await refresh.isDisabled());
        await waitMessage(page, /^Asked the sensor for its current settings and areas\.$/);
        await page.waitForFunction(() => !document.querySelector('fp400-zone-card').shadowRoot.querySelector('[data-action="refresh"]').disabled, null, {timeout: 3000}).catch(() => {});
        await slowClick(refresh, page);
        await page.waitForTimeout(100);
        check('F12.3 a later click asks again', await asked() === 2, await calls(page));
        noErrors('F12.4', page); await page.close();
    },
    async F16() { // review 2026-12-24 F16: on touch, the Live pill's reason and the settings hints can be read without hovering
        const page = await open('?held&phone=1', {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true});
        const pill = page.locator('fp400-zone-card #live');
        const note = () => page.evaluate(() => { const r = document.querySelector('fp400-zone-card').shadowRoot, n = r.querySelector('#live-note'), b = n.getBoundingClientRect(); return {shown: !n.hidden && b.height > 0 && b.top >= 0 && b.bottom <= innerHeight, text: n.textContent, expanded: r.querySelector('#live').getAttribute('aria-expanded'), tip: r.querySelector('#live').title}; });
        let s = await note();
        check('F16.1 the reason is hidden at first', !s.shown && s.expanded === 'false', s);
        await pill.tap();
        s = await note();
        check('F16.2 tapping the pill shows its reason under it, the same words as the tooltip', s.shown && s.expanded === 'true' && /keep their last state/.test(s.text) && s.text === s.tip, s);
        await pill.tap();
        check('F16.3 a second tap closes it', !(await note()).shown);
        await pill.tap();
        const map = await page.locator('fp400-zone-card svg.map').boundingBox();
        await page.touchscreen.tap(map.x + 30, map.y + map.height - 60);
        check('F16.4 a tap anywhere else closes it', !(await note()).shown, await note());
        // The settings hints are text under each control, and a long one opens on a tap.
        await page.locator('fp400-zone-card header [data-action="settings"]').tap();
        const hints = await page.evaluate(() => [...document.querySelector('fp400-zone-card').shadowRoot.querySelectorAll('.hint')].map(p => ({key: p.dataset.hint, height: p.getBoundingClientRect().height, text: p.textContent, whole: p.scrollHeight <= p.clientHeight + 1, long: p.classList.contains('long')})));
        const byKey = Object.fromEntries(hints.map(h => [h.key, h]));
        check('F16.5 Forget still dots, Zones count only people and Turn the map show their hints as text', ['forget_still_targets', 'people_only', 'map_rotation'].every(k => byKey[k]?.height > 10 && byKey[k].text.length > 40) && hints.every(h => h.whole || h.long), hints);
        await page.locator('fp400-zone-card .hint[data-hint="forget_still_targets"]').tap();
        const opened = await page.locator('fp400-zone-card .hint[data-hint="forget_still_targets"]').evaluate(p => p.classList.contains('open') && p.scrollHeight <= p.clientHeight + 1);
        check('F16.6 a long hint opens in full on a tap', opened);
        noErrors('F16.7', page); await page.close();
        // Desktop: Esc closes it, and with fresh positions there is no reason to show.
        const desk = await open('?held');
        await desk.locator('fp400-zone-card #live').click();
        const open1 = await desk.evaluate(() => !document.querySelector('fp400-zone-card').shadowRoot.querySelector('#live-note').hidden);
        await desk.keyboard.press('Escape');
        const closed = await desk.evaluate(() => document.querySelector('fp400-zone-card').shadowRoot.querySelector('#live-note').hidden);
        check('F16.8 a click opens it and Esc closes it', open1 && closed, {open1, closed});
        noErrors('F16.9', desk); await desk.close();
        const live = await open();
        const fresh = await live.evaluate(() => { const r = document.querySelector('fp400-zone-card').shadowRoot; return {pill: r.querySelector('#live').textContent.trim(), disabled: r.querySelector('#live').disabled, hidden: r.querySelector('#live-note').hidden}; });
        check('F16.10 with live positions the pill has nothing to explain', fresh.pill === 'Live · 2 targets' && fresh.disabled && fresh.hidden, fresh);
        noErrors('F16.11', live); await live.close();
    },
    async F18() { // review 2026-12-24 F18: a new zone is named in the card's language, and that name still counts as unnamed
        const page = await open('?lang=it&admin&registry&latency=50');
        await page.waitForFunction(() => window.__sim.ws.includes('config/entity_registry/get_entries'));
        await btn(page, 'draw').click(); await drag(page, [100, 400], [250, 550]);
        const shown = await page.evaluate(() => { const r = document.querySelector('fp400-zone-card').shadowRoot; return {row: r.querySelector('.zone-row[data-zone="3"] strong')?.textContent, tag: r.querySelector('.zone-label[data-map-zone="3"] .pill-text')?.textContent, name: r.querySelector('input[data-field="name"]')?.value}; });
        check('F18.1 the new zone is "Zona 3" on the map, in the list and in its name box', shown.row === 'Zona 3' && shown.tag === 'Zona 3' && shown.name === 'Zona 3', shown);
        await btn(page, 'save').click(); await waitIdle(page);
        await page.waitForTimeout(200);
        let r = await page.evaluate(() => ({value: window.__sim.calls.filter(c => /software_zone_3_config$/.test(c.entity_id)).at(-1)?.value, friendly: window.__sim.friendly('software_zone_3_occupancy')}));
        check('F18.2 Save writes "Zona 3", and its entities keep Home Assistant\'s own names', /"name":"Zona 3"/.test(r.value) && r.friendly === 'FP400 Software zone 3 occupancy', r);
        await page.locator('fp400-zone-card .zone-row[data-zone="3"]').click();
        const name = page.locator('fp400-zone-card input[data-field="name"]');
        await name.click(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('Studio'); await page.keyboard.press('Enter');
        await btn(page, 'save').click(); await waitIdle(page);
        await page.waitForTimeout(200);
        r = await page.evaluate(() => ({friendly: window.__sim.friendly('software_zone_3_occupancy')}));
        check('F18.3 a real name is still given to its entities', r.friendly === 'FP400 Studio occupancy', r);
        noErrors('F18.4', page); await page.close();
    },
    async L12() { // review 2026-12-24 L12: Zigbee2MQTT down shows one calm offline message at once, and no tools
        const page = await browser.newPage({viewport: {width: 1440, height: 900}});
        page.errors = []; page.on('pageerror', e => page.errors.push(String(e)));
        await page.goto(BASE + '?admin&offline');
        await page.waitForFunction(() => document.querySelector('fp400-zone-card')?.mounted);
        await page.waitForTimeout(500);
        const look = () => page.evaluate(() => {
            const c = document.querySelector('fp400-zone-card'), r = c.shadowRoot, q = s => r.querySelector(s), shown = el => { const b = el.getBoundingClientRect(); return b.width > 2 && b.height > 2 && !el.closest('[hidden], .dup, .savebar[data-state=idle]'); };
            return {list: q('#zone-list').textContent.trim(), skeleton: r.querySelectorAll('#zone-list .skeleton').length, count: q('#zone-count').textContent, bar: q('#savebar').dataset.state, tools: shown(q('.map-tools')), draw: shown(q('[data-action="draw"]')), empty: !q('#map-empty').hidden, offlineTexts: [...r.querySelectorAll('*')].filter(el => el.children.length === 0 && /offline right now/.test(el.textContent) && shown(el)).length};
        });
        let s = await look();
        check('L12.1 the offline line shows at once, not after 15 s of loading', /offline right now/.test(s.list) && s.skeleton === 0, s);
        check('L12.2 it shows once, and the save bar stays away', s.offlineTexts === 1 && s.bar === 'idle', s);
        check('L12.3 the zone count does not read as no zones', s.count === '– / 8', s);
        check('L12.4 the drawing tools step aside', !s.tools && !s.draw && !s.empty, s);
        await page.locator('fp400-zone-card header [data-action="settings"]').click();
        const settings = await page.evaluate(() => { const r = document.querySelector('fp400-zone-card').shadowRoot; return {inputs: r.querySelectorAll('#settings [data-setting]').length, enabled: r.querySelectorAll('#settings [data-setting]:not(:disabled)').length}; });
        check('L12.5 Settings still open, read only', settings.inputs > 0 && settings.enabled === 0, settings);
        await page.locator('fp400-zone-card #settings [data-action="settings"]').click();
        await page.evaluate(() => window.__sim.online());
        await page.waitForFunction(() => document.querySelector('fp400-zone-card').loaded.size === 8, null, {timeout: 5000}).catch(() => {});
        await page.waitForTimeout(200);
        s = await look();
        check('L12.6 when Zigbee2MQTT is back, everything returns without a reload', /Desk/.test(s.list) && /Bed/.test(s.list) && !/offline/.test(s.list) && s.count === '2 / 8' && s.tools && s.draw && s.offlineTexts === 0, s);
        const pill = await page.locator('fp400-zone-card #live').textContent();
        check('L12.7 live positions are back too', pill.trim() === 'Live · 2 targets', pill);
        noErrors('L12.8', page); await page.close();
    },
    async REV() { // independent review 12-24: keys only work the zone they are meant for, presses are not lost, tags let clicks through
        let page = await open('?latency=100&tick=600000');
        const look = () => page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); return {selected: c.selected, desk: c.drafts[1], bed: c.drafts[2], dirty: c.dirty.size}; });
        await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        await page.keyboard.press('Tab');
        const onBed = await page.evaluate(() => document.querySelector('fp400-zone-card').shadowRoot.activeElement?.dataset?.zone);
        await page.keyboard.press('Delete');
        let v = await look();
        check('REV1 Delete on another zone\'s row removes nothing (it used to remove the selected zone)', onBed === '2' && v.desk && v.bed && v.dirty === 0, {onBed, v});
        await btn(page, 'zoom-in').click();
        await page.keyboard.press('ArrowDown');
        v = await look();
        check('REV2 an arrow on a map button leaves the zone alone', v.dirty === 0 && v.desk.y_min === -19, v);
        await page.locator('fp400-zone-card svg.map').focus();
        await page.keyboard.press('Alt+ArrowLeft'); await page.keyboard.press('Control+Backspace');
        v = await look();
        check('REV3 Alt and Ctrl keys are the browser\'s, even on the map', v.dirty === 0 && v.desk && v.desk.x_min === -115, v);
        noErrors('REV4', page); await page.close();
        // A position update during a press must not swallow the click (native zones redraw the panel on every update).
        page = await open('?native&mqtt&latency=200');
        if (!(await page.evaluate(() => document.querySelector('fp400-zone-card').native))) { await btn(page, 'zone-mode').click(); await page.waitForTimeout(300); }
        await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'), t = c.targets().find(t => t.id === 1); c.target = 1; c.targetAt = {x: t.x, y: t.y}; c.selected = null; c.panel = 'zones'; c.render(); });
        await page.waitForTimeout(100);
        const box = await btn(page, 'forget-target').boundingBox();
        await page.mouse.move(box.x + 20, box.y + box.height / 2); await page.mouse.down();
        await page.evaluate(() => { window.__sim.targets = window.__sim.targets.map(t => t.id === 1 ? {...t, moving: false} : t); window.__sim.sendTargets(); const c = document.querySelector('fp400-zone-card'); c.hass = {...c.hass}; });
        await page.waitForTimeout(60); await page.mouse.up(); await page.waitForTimeout(400);
        const forgets = await page.evaluate(() => window.__sim.calls.filter(c => c.entity_id.endsWith('remove_target')).length);
        check('REV5 a press on Forget this target counts even when a position update lands during it', forgets === 1, forgets);
        noErrors('REV6', page); await page.close();
        // A long name on a narrow zone: its tag reaches over the next zone, and a drag there moves the next zone.
        page = await open('?tick=600000');
        await page.evaluate(() => {
            const c = document.querySelector('fp400-zone-card');
            c.mark(1, {name: 'Reading corner', x_min: -200, x_max: -150, y_min: 200, y_max: 500, absence_timeout: 3});
            c.mark(2, {name: 'Sofa', x_min: -150, x_max: 200, y_min: 300, y_max: 700, absence_timeout: 3});
            c.selected = null; c.render();
        });
        const p = await screen(page, -150, 500);
        await page.mouse.move(p.x + 40, p.y + 14); await page.mouse.down(); await page.mouse.move(p.x + 40, p.y + 114, {steps: 8}); await page.mouse.up();
        v = await look();
        check('REV7 a drag under a wide name tag moves the zone under it, not the tag\'s zone', v.selected === 2 && v.desk.y_min === 200 && v.bed.y_min < 300, v);
        noErrors('REV8', page); await page.close();
        // On a phone, a second finger soon after the first pinches, even if the first one slid a little on the selected zone.
        page = await open('?phone=1&tick=600000', {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true});
        await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); c.selected = 2; c.render(); });
        const f = await fingers(page), a = await screen(page, 80, 260), b = await screen(page, -250, 500);
        const before = await page.evaluate(() => ({...document.querySelector('fp400-zone-card').view}));
        await f.send('touchStart', [[a.x, a.y, 0]]);
        for (let i = 1; i <= 6; i++) await f.send('touchMove', [[a.x + i * 5, a.y + i * 5, 0]]);
        await f.send('touchStart', [[a.x + 30, a.y + 30, 0], [b.x, b.y, 1]]);
        for (let i = 1; i <= 10; i++) await f.send('touchMove', [[a.x + 30 + i * 4, a.y + 30 + i * 4, 0], [b.x - i * 4, b.y - i * 4, 1]]);
        await f.send('touchEnd', []); await page.waitForTimeout(200);
        v = await look();
        const after = await page.evaluate(() => ({...document.querySelector('fp400-zone-card').view}));
        check('REV9 the slide is undone and the two fingers zoom', v.bed.x_min === -10 && v.bed.y_min === 210 && v.dirty === 0 && after.width < before.width, {v, before, after});
        noErrors('REV10', page); await page.close();
        // Back from offline within the first 15 s: the offline line goes at once.
        page = await browser.newPage({viewport: {width: 1440, height: 900}});
        page.errors = []; page.on('pageerror', e => page.errors.push(String(e)));
        await page.goto(BASE + '?admin&offline&tick=600000');
        await page.waitForFunction(() => document.querySelector('fp400-zone-card')?.mounted);
        await waitMessage(page, /offline/);
        await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); for (const [id, s] of Object.entries(c.hass.states)) if (id.startsWith('text.') && id.includes('_zone_')) c.hass.states[id] = {...s, state: 'unknown'}; c.hass = {...c.hass}; });
        await page.waitForTimeout(1500);
        const back = await page.evaluate(() => { const r = document.querySelector('fp400-zone-card').shadowRoot; return {message: r.querySelector('#message').textContent, list: r.querySelector('#zone-list').textContent}; });
        check('REV11 when Zigbee2MQTT answers again, the offline line goes at once', !/offline/.test(back.message) && !/offline/.test(back.list), back);
        await page.close();
        // The Bed zone's explanation is not part of its switch.
        page = await open('?native&admin');
        if (!(await page.evaluate(() => document.querySelector('fp400-zone-card').native))) { await btn(page, 'zone-mode').click(); await page.waitForTimeout(300); }
        await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        const bed = page.locator('fp400-zone-card #inspector [data-field="bed"]'), was = await bed.isChecked();
        await page.locator('fp400-zone-card #inspector .toggle-row .small-note').click();
        check('REV12 a tap on the Bed zone explanation does not flip Bed zone', await bed.isChecked() === was && await page.evaluate(() => document.querySelector('fp400-zone-card').dirty.size) === 0);
        noErrors('REV13', page); await page.close();
    },
    async TOUCH() { // F5/L1: on a phone one finger scrolls the page past the map, a tap picks, the selected zone drags, two fingers zoom
        const page = await open('?phone=1&latency=50', {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true});
        // The phone map is only as tall as the room now (L10), so the card alone fits this screen: give the page more to scroll.
        await page.evaluate(() => { document.body.style.paddingBottom = '600px'; });
        const f = await fingers(page);
        const look = () => page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); return {scroll: Math.round(scrollY), selected: c.selected, target: c.target, dirty: c.dirty.size, mode: c.mode, desk: c.drafts[1], bed: c.drafts[2], new: c.drafts[3], view: {...c.view}, drag: c.drag?.kind ?? null, pinch: Boolean(c.pinch)}; });
        const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        const start = await look();
        let p = await screen(page, -15, 60); // Desk
        await f.swipe([p.x, p.y], [p.x, p.y - 150]);
        let v = await look();
        check('TOUCH1 one finger on a zone scrolls the page and leaves the zone alone', v.scroll > 0 && v.dirty === 0 && v.selected === null && same(v.desk, start.desk) && same(v.view, start.view), v);
        await scrollTop(page);
        p = await screen(page, 300, 600); // empty grid
        await f.swipe([p.x, p.y], [p.x, p.y - 150]);
        v = await look();
        check('TOUCH2 one finger on the empty map scrolls the page instead of panning the map', v.scroll > 0 && same(v.view, start.view), v);
        await scrollTop(page);
        p = await screen(page, 85, 265); // Bed
        await f.tap([p.x, p.y]);
        v = await look();
        check('TOUCH3 a tap on a zone selects it and changes nothing', v.selected === 2 && v.dirty === 0 && v.scroll === 0 && same(v.bed, start.bed), v);
        const tips = await page.evaluate(() => { const r = document.querySelector('fp400-zone-card').shadowRoot, t = r.querySelector('.legend .touch-tip'), k = r.querySelector('.legend .shortcut'); return {tip: getComputedStyle(t).display === 'none' ? null : t.textContent, keys: getComputedStyle(k).display}; });
        check('TOUCH4 the map key says pinch to zoom on a touch screen, in place of the keyboard tips', tips.tip === 'Drag the selected zone to move it, or pinch to zoom' && tips.keys === 'none', tips);
        p = await screen(page, 85, 265);
        await f.swipe([p.x, p.y], [p.x, p.y - 60]);
        v = await look();
        check('TOUCH5 one finger drags the selected zone, and the page stays put', v.scroll === 0 && v.dirty === 1 && v.bed.y_min > start.bed.y_min && v.bed.x_min === start.bed.x_min && v.bed.y_max - v.bed.y_min === start.bed.y_max - start.bed.y_min, v);
        const moved = v.bed;
        p = await screen(page, moved.x_max, moved.y_max); // its top right corner
        await f.swipe([p.x, p.y], [p.x + 40, p.y - 40]);
        v = await look();
        check('TOUCH6 one finger on a corner resizes the selected zone', v.scroll === 0 && v.bed.x_max > moved.x_max && v.bed.y_max > moved.y_max && v.bed.x_min === moved.x_min && v.bed.y_min === moved.y_min, v);
        const resized = v.bed, before = v.view;
        p = await screen(page, 0, 300);
        await f.two([p.x - 30, p.y], [p.x + 30, p.y], [p.x - 90, p.y], [p.x + 90, p.y]);
        v = await look();
        check('TOUCH7 two fingers spread apart zoom in around the spot between them', v.scroll === 0 && v.view.width < before.width / 2 && v.view.x < 0 && v.view.x + v.view.width > 0 && v.view.y < 300 && v.view.y + v.view.height > 300 && !v.pinch && v.drag === null, {before, v});
        check('TOUCH8 pinching changes no zone and no selection', same(v.bed, resized) && same(v.desk, start.desk) && v.selected === 2 && v.dirty === 1, v);
        const zoomed = v.view;
        p = await screen(page, zoomed.x + zoomed.width / 2, zoomed.y + zoomed.height / 2);
        await f.two([p.x - 40, p.y], [p.x + 40, p.y], [p.x - 40, p.y + 50], [p.x + 40, p.y + 50]);
        v = await look();
        check('TOUCH9 two fingers moved together pan the map', v.scroll === 0 && Math.abs(v.view.width - zoomed.width) < 1 && v.view.y > zoomed.y && same(v.bed, resized), {zoomed, v});
        // A pinch, then one finger lifts and the other goes on: neither the page nor the map moves, until a new touch.
        await f.send('touchStart', [[p.x - 40, p.y]]); await f.send('touchStart', [[p.x - 40, p.y], [p.x + 40, p.y]]);
        await f.send('touchMove', [[p.x - 60, p.y], [p.x + 60, p.y]]); await page.waitForTimeout(150);
        const spread = (await look()).view;
        await f.send('touchEnd', [[p.x + 60, p.y, 1]]); // the second finger lifts
        for (let i = 1; i <= 8; i++) await f.send('touchMove', [[p.x - 60, p.y - 20 * i]]);
        await f.send('touchEnd', []); await page.waitForTimeout(300);
        v = await look();
        check('TOUCH10 the finger left after a pinch moves neither the page nor the map', v.scroll === 0 && same(v.view, spread) && spread.width < zoomed.width && same(v.bed, resized), {spread, v});
        await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); c.view = {x: -400, y: -50, width: 800, height: 900}; c.render(); });
        p = await screen(page, -300, 600); // empty grid (left of Bed, which the swipes above moved up there on the shorter phone map)
        await f.swipe([p.x, p.y], [p.x, p.y - 150]);
        check('TOUCH11 and the next one-finger swipe scrolls the page again', (await look()).scroll > 0, await look());
        await scrollTop(page);
        await btn(page, 'draw').tap();
        const a = await screen(page, -350, 600), b = await screen(page, -250, 700);
        await f.swipe([a.x, a.y], [b.x, b.y]);
        v = await look();
        check('TOUCH12 in Draw one finger draws a new zone, and the page stays put', v.scroll === 0 && v.mode === 'select' && v.new && v.new.x_min === -350 && v.new.y_max === 700 && v.dirty === 2, v);
        await btn(page, 'areas').tap();
        const c = await screen(page, -300, 250), d = await screen(page, -150, 400);
        await f.swipe([c.x, c.y], [d.x, d.y]);
        let s = await st(page);
        check('TOUCH13 in Areas one finger paints an area, and the page stays put', s.mode === 'areas' && s.dashed === 1 && (await look()).scroll === 0, s);
        await btn(page, 'areas').tap();
        check('TOUCH14 nothing was sent', (await calls(page)).length === 0 && (await sim(page)).calls.length === 0, await calls(page));
        noErrors('TOUCH15', page); await page.close();
        // A touch tablet is wide enough for the hint over the map: it says pinch, not wheel.
        const tablet = await open('?latency=50', {viewport: {width: 1024, height: 768}, hasTouch: true});
        const t = await fingers(tablet), hint = () => tablet.evaluate(() => { const h = document.querySelector('fp400-zone-card').shadowRoot.querySelector('#map-hint'); return {show: h.classList.contains('show'), text: h.textContent.trim()}; });
        p = await screen(tablet, 85, 265); await t.tap([p.x, p.y]);
        let h = await hint();
        check('TOUCH16 on a touch tablet the hint for a selected zone says pinch to zoom', h.show && h.text === 'Drag the selected zone to move it, or pinch to zoom', h);
        noErrors('TOUCH17', tablet); await tablet.close();
        // With a mouse it stays as it was.
        const desk = await open('?latency=50');
        await clickAt(desk, 85, 265);
        h = await desk.evaluate(() => { const h = document.querySelector('fp400-zone-card').shadowRoot.querySelector('#map-hint'); return {show: h.classList.contains('show'), text: h.textContent.trim()}; });
        check('TOUCH18 with a mouse the hint still says wheel to zoom', h.show && h.text === 'Drag zone to move · corners to resize · wheel to zoom', h);
        // A pen works the map as a mouse does: dragging the empty map pans it.
        const cdp = await desk.context().newCDPSession(desk), pen = (type, x, y, buttons) => cdp.send('Input.dispatchMouseEvent', {type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'pen'});
        const view0 = await desk.evaluate(() => ({...document.querySelector('fp400-zone-card').view}));
        p = await screen(desk, 300, 600);
        await pen('mouseMoved', p.x - 4, p.y, 0); await pen('mousePressed', p.x, p.y, 1);
        for (let i = 1; i <= 10; i++) await pen('mouseMoved', p.x, p.y + 6 * i, 1);
        await pen('mouseReleased', p.x, p.y + 60, 0);
        const view1 = await desk.evaluate(() => ({...document.querySelector('fp400-zone-card').view}));
        check('TOUCH19 a pen drag on the empty map pans it, as a mouse does', view1.y > view0.y && view1.width === view0.width, {view0, view1});
        noErrors('TOUCH20', desk); await desk.close();
    },
    async WOBBLE() { // F10: a click that wobbles a few pixels selects a zone and changes nothing; a real drag still moves it
        const page = await open('?latency=50');
        const look = () => page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); return {selected: c.selected, dirty: c.dirty.size, desk: c.drafts[1], bed: c.drafts[2], message: c.shadowRoot.querySelector('#message').textContent.trim()}; });
        const wobble = async (x, y, path) => {
            const p = await screen(page, x, y);
            await page.mouse.move(p.x, p.y); await page.mouse.down();
            for (const [dx, dy] of path) await page.mouse.move(p.x + dx, p.y + dy);
            await page.mouse.up();
        };
        const start = await look();
        await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click(); // the snap choice shows once a zone is selected
        await page.locator('fp400-zone-card #snap').selectOption('0'); // Free draw
        await wobble(85, 265, [[1, 1], [2, 0], [1, -1]]); // a 2 px wobble on Bed
        let v = await look();
        check('WOBBLE1 Free draw: a click on Bed that wobbles 2 px selects it and moves nothing', v.selected === 2 && v.dirty === 0 && JSON.stringify(v.bed) === JSON.stringify(start.bed) && !/unsaved/.test(v.message), v);
        await page.locator('fp400-zone-card #snap').selectOption('10'); // 0.1 m grid
        await wobble(-15, 60, [[2, 1], [3, 1], [1, 0]]); // a 4 px wobble on Desk
        v = await look();
        check('WOBBLE2 0.1 m grid: a click on Desk that wobbles 4 px selects it and moves nothing', v.selected === 1 && v.dirty === 0 && JSON.stringify(v.desk) === JSON.stringify(start.desk), v);
        await wobble(-115, 131, [[-2, -1], [-1, -2]]); // its top left corner, 3 px
        v = await look();
        check('WOBBLE3 a wobble on a corner handle does not resize either', v.dirty === 0 && JSON.stringify(v.desk) === JSON.stringify(start.desk), v);
        await wobble(-15, 60, [[3, 0], [6, 0], [40, 0]]); // a real drag to the right
        v = await look();
        const px = await page.evaluate(() => 1 / document.querySelector('fp400-zone-card').svg.getScreenCTM().a); // cm per screen pixel
        check('WOBBLE4 a drag past 4 px still moves the zone the whole way', v.dirty === 1 && Math.abs(v.desk.x_min - start.desk.x_min - 40 * px) <= 10 && v.desk.y_min === start.desk.y_min, {v, px});
        await btn(page, 'discard').click();
        await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click(); await page.locator('fp400-zone-card #snap').selectOption('0');
        await drag(page, [-15, 60], [85, 60], {back: true}); // out 1 m, then back to 2 px right and 1 px down of the start
        v = await look();
        check('WOBBLE5 once a drag has passed 4 px, it follows the pointer all the way back', v.dirty === 1 && Math.abs(v.desk.x_min - start.desk.x_min - 2 * px) < 0.5 && Math.abs(v.desk.y_min - start.desk.y_min + px) < 0.5, {v, px});
        noErrors('WOBBLE6', page); await page.close();
    },
    async DEL() { // F22: Delete or Backspace removes the selected zone like the Delete zone button; Save still applies it
        const byKey = await open('?latency=50'), byButton = await open('?latency=50');
        const look = page => page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); return {selected: c.selected, dirty: [...c.dirty], desk: c.drafts[1], bed: c.drafts[2], message: c.shadowRoot.querySelector('#message').textContent.trim()}; });
        await clickAt(byKey, 85, 265); // Bed; the map has the focus
        await byKey.keyboard.press('Delete');
        let v = await look(byKey);
        check('DEL1 Delete on the map removes the selected zone, waiting for Save', v.bed === null && v.dirty.join() === '2' && v.message === 'Zone marked for removal. Save to apply, or Discard to undo.' && (await calls(byKey)).length === 0, v);
        await byKey.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        await byKey.locator('fp400-zone-card input[data-field="name"]').click();
        await byKey.keyboard.press('End'); await byKey.keyboard.press('Backspace');
        v = await look(byKey);
        check('DEL2 Backspace in the name field only edits the text', v.desk !== null && v.selected === 1 && await byKey.locator('fp400-zone-card input[data-field="name"]').inputValue() === 'Des', v);
        await byKey.keyboard.press('Escape'); await byKey.locator('fp400-zone-card input[data-field="name"]').fill('Desk');
        await byKey.locator('fp400-zone-card .zone-row[data-zone="1"]').click(); // the zone row has the focus
        await byKey.keyboard.press('Backspace');
        v = await look(byKey);
        check('DEL3 Backspace on the card removes the selected zone too', v.desk === null && v.dirty.sort().join() === '1,2', v);
        await btn(byKey, 'save').click(); await waitIdle(byKey);
        await clickAt(byButton, 85, 265); await btn(byButton, 'delete').click();
        await byButton.locator('fp400-zone-card .zone-row[data-zone="1"]').click(); await btn(byButton, 'delete').click();
        await btn(byButton, 'save').click(); await waitIdle(byButton);
        const sent = await calls(byKey), pressed = await calls(byButton);
        check('DEL4 Save then sends just what the Delete zone button sends', sent.length === 2 && JSON.stringify(sent) === JSON.stringify(pressed), {sent, pressed});
        await byKey.keyboard.press('Delete');
        check('DEL5 with no zone selected Delete does nothing', (await calls(byKey)).length === 2, await calls(byKey));
        noErrors('DEL6', byKey); noErrors('DEL7', byButton); await byKey.close(); await byButton.close();
    },
    async VIEW() { // F8: zoom, Fit and Done work while a save runs; zoom in and zoom out turn off at their limits
        const page = await open('?latency=3000&tick=600000');
        const view = () => page.evaluate(() => ({...document.querySelector('fp400-zone-card').view}));
        await drag(page, [85, 265], [85, 365]); // Bed moves, so there is something to save
        await page.locator('fp400-zone-card [data-target="1"]').click();
        let s = await st(page);
        check('VIEW1 a dot opens its panel', s.target === 1, s);
        await btn(page, 'save').click();
        s = await st(page);
        check('VIEW2 the save is running', s.saving === true, s);
        await btn(page, 'close-target').click();
        s = await st(page);
        check('VIEW3 Done closes the dot panel while saving', s.target === null && s.saving === true, s);
        let before = await view(); await btn(page, 'zoom-in').click(); let after = await view();
        check('VIEW4 zoom in works while saving', after.width < before.width && (await st(page)).saving, {before, after});
        before = after; await btn(page, 'zoom-out').click(); after = await view();
        check('VIEW5 zoom out works while saving', after.width > before.width && (await st(page)).saving, {before, after});
        await btn(page, 'fit').click(); after = await view();
        check('VIEW6 Fit works while saving', after.width < 800 && (after.x !== before.x || after.y !== before.y) && (await st(page)).saving, {before, after});
        await waitIdle(page);
        const sent = await calls(page);
        check('VIEW7 the save itself is unchanged', sent.length === 1 && sent[0].entity_id === 'text.software_zone_2_config' && JSON.parse(sent[0].value).y_min === 310, sent);
        let clicks = 0;
        while (!(await btn(page, 'zoom-in').isDisabled()) && clicks < 30) { await btn(page, 'zoom-in').click(); clicks++; }
        after = await view();
        check('VIEW8 zoom in turns off once the view is as small as it gets', clicks < 30 && Math.min(after.width, after.height) === 180 && !(await btn(page, 'zoom-out').isDisabled()), {clicks, after});
        check('VIEW9 the keyboard focus moves on to zoom out, so Enter keeps zooming', await focused(page) === 'button[action=zoom-out]', await focused(page));
        await page.keyboard.press('Enter');
        check('VIEW10 zoom in turns back on as the view grows', !(await btn(page, 'zoom-in').isDisabled()) && (await view()).width > after.width, await view());
        const p = await screen(page, 0, 300); await page.mouse.move(p.x, p.y);
        for (let i = 0; i < 40 && !(await btn(page, 'zoom-out').isDisabled()); i++) await page.mouse.wheel(0, 100);
        check('VIEW11 zoom out turns off at the whole range, also when the wheel got it there', await btn(page, 'zoom-out').isDisabled() && !(await btn(page, 'zoom-in').isDisabled()), await view());
        await page.mouse.wheel(0, -100);
        check('VIEW12 and turns back on when the wheel zooms in', !(await btn(page, 'zoom-out').isDisabled()), await view());
        noErrors('VIEW13', page); await page.close();
    },
    async FIT() { // F1: a room ringed by ignore spots: the first view and Fit frame the room, not the whole ring
        const page = await browser.newPage({viewport: {width: 1440, height: 900}});
        page.errors = []; page.on('pageerror', e => page.errors.push(String(e)));
        await page.goto(BASE + '?ring&latency=50');
        await page.waitForFunction(() => { const c = document.querySelector('fp400-zone-card'); return c?.loaded?.size === 8 && c.firstFit; });
        const view = () => page.evaluate(() => ({...document.querySelector('fp400-zone-card').view}));
        const cells = await page.evaluate(() => document.querySelector('fp400-zone-card').shadowRoot.querySelectorAll('#areas rect.area-cell[data-type="interference"]').length);
        check('FIT1 the ring of ignore spots is on the map', cells === 320 - 9 * 8, cells);
        // Desk, Bed, both dots (x -160..180, y -19..320) and the sensor at 0,0 must show; cells only 0.5 m beyond them.
        const holds = v => v.x <= -160 && v.x + v.width >= 180 && v.y <= -19 && v.y + v.height >= 320;
        const first = await view();
        check('FIT2 the first view frames the room, not the ring', holds(first) && first.width <= 620 && first.height <= 520, first);
        await drag(page, [200, 350], [0, 250]); // pan away
        const panned = await view();
        await page.locator('fp400-zone-card [data-action="fit"]').click();
        const fit = await view();
        check('FIT3 Fit frames the room the same way', panned.x !== first.x && JSON.stringify(fit) === JSON.stringify(first), {panned, fit, first});
        await page.locator('fp400-zone-card [data-action="fit"]').click();
        const all = await view();
        check('FIT4 a second Fit shows every ignore spot', all.width >= 800 && all.y + all.height >= 1000, all);
        noErrors('FIT5', page); await page.close();
        // The same ring painted by hand, as in the review: ignore spots everywhere but x -2..2.5 m, y 0..4 m.
        const painted = await open('?latency=50');
        await btn(painted, 'zoom-out').click(); // the whole range on screen
        await btn(painted, 'areas').click();
        await drag(painted, [-395, 5], [-205, 995]); await drag(painted, [255, 5], [395, 995]); await drag(painted, [-195, 405], [245, 995]);
        await btn(painted, 'save').click(); await waitIdle(painted);
        const saved = await painted.evaluate(() => document.querySelector('fp400-zone-card').shadowRoot.querySelectorAll('#areas rect.area-cell[data-type="interference"]:not(.gone)').length);
        await btn(painted, 'fit').click();
        const framed = await painted.evaluate(() => ({...document.querySelector('fp400-zone-card').view}));
        check('FIT6 after painting and saving the ring, Fit frames the room', saved === 320 - 9 * 8 && holds(framed) && JSON.stringify(framed) === JSON.stringify(first), {saved, framed, first});
        noErrors('FIT7', painted); await painted.close();
    },
    async FOCUS() { // F3: the keyboard focus survives panels drawn anew, and keys work when the card was used last
        const page = await open('?latency=300&tick=600000');
        const look = () => page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); return {selected: c.selected, target: c.target, mode: c.mode, desk: c.drafts[1], bed: c.drafts[2]}; });
        const start = await look();
        await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        check('FOCUS1 a click on a zone row keeps the focus on that row after the list is drawn anew', await focused(page) === 'button[zone=1]', await focused(page));
        await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
        let v = await look();
        check('FOCUS2 the arrows then move the zone, again and again', v.desk.x_min === start.desk.x_min + 100 && await focused(page) === 'button[zone=1]', {v, focus: await focused(page)});
        await page.locator('fp400-zone-card input[data-field="name"]').click();
        await page.keyboard.press('End'); await page.keyboard.type(' 2'); await page.keyboard.press('Tab');
        v = await look();
        check('FOCUS3 Tab after typing a name moves on to the next field', v.desk.name === 'Desk 2' && await focused(page) === 'input[field=absence_timeout]', {v, focus: await focused(page)});
        await page.keyboard.press('Shift+Tab');
        check('FOCUS4 and Shift+Tab goes back to the name', await focused(page) === 'input[field=name]', await focused(page));
        await btn(page, 'discard').click();
        await btn(page, 'areas').click();
        await typeBtn(page, 'entry_exit').click();
        check('FOCUS5 a click on an area type keeps the focus on it after the panel is drawn anew', await focused(page) === 'button[action=area-type][type=entry_exit]', await focused(page));
        await page.keyboard.press('Escape');
        v = await look();
        check('FOCUS6 so Esc reaches the card and leaves Areas', v.mode === 'select', v);
        await page.locator('fp400-zone-card header [data-action="settings"]').click();
        await setting(page, 'installation_height').fill('245'); await setting(page, 'installation_height').press('Enter');
        await page.waitForFunction(() => Object.keys(document.querySelector('fp400-zone-card').busy).length === 0, null, {timeout: 10000});
        check('FOCUS7 a setting being saved gets the focus back once it is on again', await focused(page) === 'input[setting=number.0x54ef440000000001_installation_height]', await focused(page));
        await page.keyboard.press('Tab');
        check('FOCUS8 and Tab moves on inside Settings', /^(input|select|button|summary)/.test(await focused(page)) && await focused(page) !== 'input[setting=number.0x54ef440000000001_installation_height]', await focused(page));
        await page.locator('fp400-zone-card header [data-action="settings"]').click();
        check('FOCUS9 closing Settings leaves the focus on its button', await focused(page) === 'button[action=settings]', await focused(page));
        // Keys from the page when the card was used last: a click on a plain part of the card leaves the focus nowhere.
        await clickAt(page, 85, 265); // Bed
        await page.locator('fp400-zone-card h1').click();
        check('FOCUS10 a click on the card title leaves the focus nowhere', await focused(page) === 'body', await focused(page));
        const bed = (await look()).bed;
        await page.keyboard.press('ArrowUp');
        v = await look();
        check('FOCUS11 there the arrows are the page\'s: the selected zone stays put', v.bed.y_min === bed.y_min, {bed, v});
        await page.locator('fp400-zone-card [data-target="1"]').click();
        await page.locator('fp400-zone-card h1').click();
        await page.keyboard.press('Escape');
        v = await look();
        check('FOCUS12 and Esc still closes a dot panel', v.target === null, v);
        await page.locator('.preview-note').click(); // something else on the page
        const moved = (await look()).bed;
        await page.keyboard.press('ArrowUp'); await page.keyboard.press('Delete');
        v = await look();
        check('FOCUS13 once the page was used elsewhere, keys leave the card alone', JSON.stringify(v.bed) === JSON.stringify(moved), {moved, v});
        noErrors('FOCUS14', page); await page.close();
    },
    // Weak spots found on the owner's own dashboard, 2026-12-24 (B1-B10). test/weak-spots.test.mjs checks the logic underneath.
    async WEAKSTEP() { // B1: a number setting never changes the sensor by a wheel over it, and its steps go as one value
        const page = await open('?latency=150');
        await page.evaluate(() => document.addEventListener('wheel', () => {}, {passive: false})); // as Home Assistant's own page has
        await btn(page, 'settings').first().click();
        const field = setting(page, 'absence_timeout'), sidebar = () => page.evaluate(() => { const s = document.querySelector('fp400-zone-card').shadowRoot.querySelector('.sidebar'); return {top: s.scrollTop, room: s.scrollHeight - s.clientHeight}; });
        const sent = async () => (await calls(page)).filter(c => c.entity_id === 'number.absence_timeout').map(c => c.value);
        await field.click(); const b = await field.boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
        const s0 = await sidebar();
        await page.mouse.wheel(0, 100); await page.waitForTimeout(200); await page.mouse.wheel(0, 100); await page.waitForTimeout(200);
        const wheeled = await field.inputValue(), s1 = await sidebar();
        await page.locator('fp400-zone-card h1').click(); await page.waitForTimeout(1200);
        check('WEAKSTEP1 (B1) a wheel over a focused number setting leaves it as it was, and nothing is sent when it is left', wheeled === '10' && (await sent()).length === 0, {wheeled, sent: await sent()});
        check('WEAKSTEP2 (B1) the wheel scrolls the side panel instead, where it can scroll', s0.room <= 0 || s1.top > s0.top, {s0, s1});
        await field.click();
        for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowUp');
        await page.waitForTimeout(300);
        const early = await sent();
        await waitMessage(page, /Saved: Empty after/);
        check('WEAKSTEP3 (B1) five presses of ArrowUp wait for the last one, then send one value, 5 up', early.length === 0 && JSON.stringify(await sent()) === '[15]' && await field.inputValue() === '15', {early, sent: await sent()});
        await field.click(); await page.keyboard.press('Control+A'); await page.keyboard.type('25'); await page.keyboard.press('Tab');
        await page.waitForTimeout(250);
        const typed = await sent(); await waitMessage(page, /Saved: Empty after/); await page.waitForTimeout(1000);
        check('WEAKSTEP4 (B1) typed, then Tab: sent at once, exactly once', JSON.stringify(typed) === '[15,25]' && JSON.stringify(await sent()) === '[15,25]', {typed, sent: await sent()});
        await field.fill('30'); await field.press('Enter'); await page.waitForTimeout(250);
        check('WEAKSTEP5 (B1) typed, then Enter: sent at once', JSON.stringify(await sent()) === '[15,25,30]', await sent());
        await waitMessage(page, /Saved: Empty after/);
        await field.click(); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter'); await page.waitForTimeout(250);
        check('WEAKSTEP6 (B1) steps, then Enter: sent at once, once', JSON.stringify(await sent()) === '[15,25,30,32]', await sent());
        await waitMessage(page, /Saved: Empty after/);
        await field.click(); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowDown'); await page.waitForTimeout(1200);
        check('WEAKSTEP7 (B1) steps that end where they began send nothing', (await sent()).length === 4, await sent());
        noErrors('WEAKSTEP8', page); await page.close();
        // The empty delay of a sensor zone applies at once too, so it gathers its steps the same way.
        const native = await open('?native=1&latency=150'); await nativeMode(native);
        await native.evaluate(() => document.addEventListener('wheel', () => {}, {passive: false}));
        await native.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        const delay = native.locator('fp400-zone-card input[data-native-timeout="1"]');
        await delay.click(); for (let i = 0; i < 3; i++) await native.keyboard.press('ArrowUp');
        await waitMessage(native, /Saved: Zone 1 empty delay/);
        let writes = await native.evaluate(() => window.__sim.calls.map(c => c.value));
        check('WEAKSTEP9 (B1) three steps of a sensor zone\'s empty delay send one value, 3 up', JSON.stringify(writes) === '[13]', writes);
        await delay.click(); const d = await delay.boundingBox(); await native.mouse.move(d.x + d.width / 2, d.y + d.height / 2);
        await native.mouse.wheel(0, -100); await native.waitForTimeout(200);
        await native.locator('fp400-zone-card h1').click(); await native.waitForTimeout(1200);
        writes = await native.evaluate(() => window.__sim.calls.map(c => c.value));
        check('WEAKSTEP10 (B1) and a wheel over it sends nothing', JSON.stringify(writes) === '[13]' && await delay.inputValue() === '13', writes);
        noErrors('WEAKSTEP11', native); await native.close();
    },
    async WEAKHELD() { // B3: someone sitting still keeps a faded dot in the zone the sensor still holds; an empty room shows none
        const page = await open('?held=1');
        const look = () => page.evaluate(() => { const r = document.querySelector('fp400-zone-card').shadowRoot, held = [...r.querySelectorAll('#targets .target.held')];
            return {held: held.length, all: r.querySelectorAll('#targets .target').length, at: held.map(g => [Number(g.querySelector('circle').getAttribute('cx')), -Number(g.querySelector('circle').getAttribute('cy'))]),
                opacity: held[0] ? getComputedStyle(held[0]).opacity : null, pill: r.querySelector('#live').textContent.trim()}; });
        let v = await look();
        check('WEAKHELD1 (B3) positions paused: the dot at the occupied desk stays, faded; the one outside every zone does not', v.held === 1 && v.all === 1 && JSON.stringify(v.at) === '[[-25,82]]' && v.opacity === '0.45' && v.pill === 'Positions paused', v);
        await clickAt(page, -25, 82);
        check('WEAKHELD2 (B3) a held dot is not picked (Forget and Ignore stay for live dots)', (await st(page)).target === null, await st(page));
        await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'), id = 'binary_sensor.0x54ef440000000001_software_zone_1_occupancy'; c.hass.states[id] = {...c.hass.states[id], state: 'off'}; c.hass = {...c.hass}; });
        await page.waitForTimeout(200);
        v = await look();
        check('WEAKHELD3 (B3) once the sensor holds the room empty, no dot is left: the last positions would be ghosts', v.all === 0 && v.pill === 'Positions paused', v);
        noErrors('WEAKHELD4', page); await page.close();
    },
    async WEAKMAP() { // B4 B5 B6 B9 B10: wheel steps, handles in Draw, a discarded new zone, the map key and Areas closed
        const page = await open();
        const view = () => page.evaluate(() => ({...document.querySelector('fp400-zone-card').view}));
        let p = await screen(page, 0, 400); await page.mouse.move(p.x, p.y);
        const v0 = await view();
        for (let i = 0; i < 10; i++) await page.mouse.wheel(0, -4);
        await page.waitForTimeout(100);
        const v1 = await view();
        check('WEAKMAP1 (B4) ten small touchpad steps zoom a little, not to the limit', v1.width < v0.width && v1.width > 0.9 * v0.width, {v0, v1});
        await page.mouse.wheel(0, -100); await page.waitForTimeout(100);
        const v2 = await view();
        check('WEAKMAP2 (B4) one mouse-wheel notch still zooms by 15%', Math.abs(v1.width / v2.width - 1.15) < 0.01, {v1, v2});
        await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); c.view = {x: -400, y: -50, width: 800, height: 900}; c.render(); });
        const map = () => page.evaluate(() => { const r = document.querySelector('fp400-zone-card').shadowRoot, shape = r.querySelector('#zones [data-map-zone="1"] .zone-shape');
            return {handles: r.querySelectorAll('#zones [data-map-zone="1"] [data-handle]').length, cursor: getComputedStyle(shape).cursor, hint: r.querySelector('#map-hint').classList.contains('show') ? r.querySelector('#map-hint').textContent : null}; });
        await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        let m = await map();
        check('WEAKMAP3 (B5) a picked zone has its corners to resize and a move cursor', m.handles === 4 && m.cursor === 'move', m);
        await btn(page, 'draw').click();
        m = await map();
        check('WEAKMAP4 (B5) in Draw zone it has no corners and no move cursor: a drag there draws', m.handles === 0 && m.cursor === 'crosshair', m);
        await btn(page, 'draw').click();
        m = await map();
        check('WEAKMAP5 (B5) Cancel draw gives the corners back to the zone still picked', m.handles === 4 && (await st(page)).selected === 1, m);
        await btn(page, 'areas').click();
        m = await map();
        check('WEAKMAP6 (B5) in Areas a zone has no move cursor either', m.cursor === 'crosshair', m);
        await btn(page, 'areas').click();
        const bar = () => page.evaluate(() => document.querySelector('fp400-zone-card').shadowRoot.querySelector('#savebar').dataset.state);
        let s = await st(page);
        check('WEAKMAP7 (B10) Done with nothing painted closes Areas without a toast in the far corner', s.mode === 'select' && await bar() === 'idle' && s.message === 'Areas closed.', {s, bar: await bar()});
        await btn(page, 'draw').click(); await drag(page, [-300, 600], [-150, 750]);
        s = await st(page);
        check('WEAKMAP8 a new zone is drawn and picked', s.selected === 3 && s.mode === 'select', s);
        await btn(page, 'discard').click();
        s = await st(page); m = await map();
        check('WEAKMAP9 (B6) Discard of a new zone lets go of it: no hint about dragging a zone that is gone', s.selected === null && m.hint === null && /blank|Select a zone/.test(s.inspector), {s, m});
        await btn(page, 'draw').click(); await drag(page, [-300, 600], [-150, 750]); await btn(page, 'delete').click();
        s = await st(page); m = await map();
        check('WEAKMAP10 (B6) so does Delete of a new zone', s.selected === null && m.hint === null && s.message === 'New zone removed.', {s, m});
        await btn(page, 'legend').click();
        await page.locator('fp400-zone-card .zone-row[data-zone="2"]').click();
        const legend = await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); return {open: Boolean(c.legendOpen), hidden: c.shadowRoot.querySelector('#legend').hidden, selected: c.selected}; });
        check('WEAKMAP11 (B9) a click on a zone in the list closes the map key, like a click on the map', !legend.open && legend.hidden && legend.selected === 2, legend);
        noErrors('WEAKMAP12', page); await page.close();
    },
    async WEAKKEYS() { // B7 B8: Esc closes Settings and lets go of a zone; Save and Discard from the keyboard keep the focus in the card
        const page = await open('?latency=150');
        await btn(page, 'settings').first().click();
        await btn(page, 'learn').focus(); await page.keyboard.press('Escape');
        let s = await st(page);
        check('WEAKKEYS1 (B7) Esc in Settings closes it, and the keyboard goes back to the Settings button', s.panel === 'zones' && await focused(page) === 'button[action=settings]', {s, focus: await focused(page)});
        await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        await page.keyboard.press('Escape');
        s = await st(page);
        check('WEAKKEYS2 (B7) Esc lets go of the picked zone, from its row too', s.selected === null && await focused(page) === 'button[zone=1]', {s, focus: await focused(page)});
        await page.locator('fp400-zone-card .zone-row[data-zone="1"]').click();
        const name = page.locator('fp400-zone-card input[data-field="name"]');
        await name.fill('Desk corner'); await name.press('Enter');
        await page.keyboard.press('Escape'); // in the field: only the field's
        check('WEAKKEYS3 (B7) Esc never throws an edit away', (await page.evaluate(() => document.querySelector('fp400-zone-card').dirty.size)) === 1 && (await st(page)).selected === 1);
        await btn(page, 'discard').focus(); await page.keyboard.press('Enter');
        s = await st(page);
        check('WEAKKEYS4 (B8) Discard from the keyboard leaves the focus on the zone, not outside the card', s.message === 'Changes discarded.' && await focused(page) === 'button[zone=1]', {s, focus: await focused(page)});
        await page.keyboard.press('ArrowRight');
        check('WEAKKEYS5 (B8) so the arrows still move it', (await page.evaluate(() => document.querySelector('fp400-zone-card').drafts[1].x_min)) === -65);
        await btn(page, 'save').focus(); await page.keyboard.press('Enter');
        await waitIdle(page);
        check('WEAKKEYS6 (B8) Save from the keyboard too', /^Saved/.test((await st(page)).message) && await focused(page) === 'button[zone=1]', {s: await st(page), focus: await focused(page)});
        await page.keyboard.press('Escape');
        check('WEAKKEYS7 (B8) and Esc still reaches the card', (await st(page)).selected === null);
        noErrors('WEAKKEYS8', page); await page.close();
    },
    // Review 2026-12-24 (look): the owner's panel view at 2276 x 1300, narrow dashboard columns, his iPhone, themes and tags.
    async LOOKPANEL() { // L1 L2 L3 L4 L5 L9 L14 L15: a panel view gives the card the whole page, and nothing pokes out of it
        for (const [w, h] of [[2276, 1300], [1280, 900]]) {
            const page = await openFit('?panel&mqtt&admin&ring&latency=50&tick=600000', {viewport: {width: w, height: h}});
            const box = () => page.evaluate(() => {
                const c = document.querySelector('fp400-zone-card'), r = c.shadowRoot, R = e => { const b = e.getBoundingClientRect(); return {x: b.x, y: b.y, w: b.width, h: b.height, bottom: b.bottom}; }, sb = r.querySelector('.sidebar');
                return {card: R(r.querySelector('ha-card')), parent: R(c.parentElement), page: document.documentElement.scrollHeight, window: innerHeight, side: [sb.scrollWidth, sb.clientWidth],
                    bar: R(r.querySelector('#savebar')), inspector: R(r.querySelector('#inspector')), state: r.querySelector('#savebar').dataset.state};
            });
            const tag = `at ${w} x ${h}`;
            let b = await box();
            check(`LOOKPANEL1 (L1) ${tag} the card fills the panel view, not a 1440 px slab`, Math.abs(b.card.w - b.parent.w) < 1 && Math.abs(b.card.h - b.parent.h) < 1 && Math.abs(b.card.x - b.parent.x) < 1, b);
            check(`LOOKPANEL2 (L2) ${tag} the page is no taller than the window`, b.page === b.window, b);
            await page.locator('fp400-zone-card .zone-row').first().click(); await page.waitForTimeout(200);
            b = await box();
            check(`LOOKPANEL3 (L3) ${tag} with a zone picked the side panel has no sideways scroll`, b.side[0] === b.side[1] && b.page === b.window, b);
            const name = page.locator('fp400-zone-card #inspector input[data-field="name"]');
            await name.fill('Desk corner'); await name.press('Tab'); await page.waitForTimeout(300);
            b = await box();
            check(`LOOKPANEL4 (L4) ${tag} the save bar comes right under the zone details`, b.state === 'changes' && b.bar.y - b.inspector.bottom >= 0 && b.bar.y - b.inspector.bottom < 40 && b.page === b.window, b);
            await btn(page, 'discard').click();
            await page.locator('fp400-zone-card header [data-action="settings"]').click(); await page.waitForTimeout(300);
            b = await box();
            check(`LOOKPANEL5 (L2) ${tag} with Settings open the page is still no taller than the window`, b.page === b.window, b);
            const scrolled = await page.evaluate(() => { const s = document.querySelector('fp400-zone-card').shadowRoot.querySelector('.sidebar'); s.scrollTop = 1e5; return s.scrollTop; });
            check(`LOOKPANEL6 (L4) ${tag} and the settings still scroll inside the side panel`, scrolled > 0, scrolled);
            await page.locator('fp400-zone-card header [data-action="settings"]').click();
            if (w === 2276) {
                const looks = await page.evaluate(() => {
                    const c = document.querySelector('fp400-zone-card'), r = c.shadowRoot, weight = s => getComputedStyle(r.querySelector(s)).fontWeight;
                    const svg = r.querySelector('svg.map'), m = svg.getScreenCTM(), v = c.view, top = r.querySelector('.map-tools').getBoundingClientRect(), s = svg.getBoundingClientRect();
                    const cone = r.querySelector('#view-cone'), p = svg.createSVGPoint(); p.x = 200 * Math.sin(55 * Math.PI / 180); p.y = -200 * Math.cos(55 * Math.PI / 180);
                    const hatch = r.querySelector(`#dyn-defs pattern[id$="-interference"] rect:nth-of-type(2)`).getAttribute('fill-opacity');
                    return {weights: ['h1', '.section-title', '.zone-row strong'].map(weight), viewTop: m.f - m.d * (v.y + v.height), toolsBottom: top.bottom, sensor: m.f, svgBottom: s.bottom,
                        cone55: cone.isPointInFill(p), coneStop: getComputedStyle(r.querySelector('.cone-a')).stopOpacity, hatch};
                });
                check('LOOKPANEL7 (L14) titles and zone names use Home Assistant\'s medium weight, not bold', looks.weights.every(x => x === '500'), looks.weights);
                check('LOOKPANEL8 (L9) the whole fitted view lies below the floating buttons', looks.viewTop >= looks.toolsBottom, looks);
                check('LOOKPANEL9 (L15) the view wedge covers where the sensor reports people (55° off its axis), softly', looks.cone55 && Number(looks.coneStop) <= 0.05, looks);
                check('LOOKPANEL10 (L5) at rest the ring of ignore spots is a quiet hatch', looks.hatch === '0.18', looks.hatch);
                await btn(page, 'areas').click();
                const editing = await page.evaluate(() => document.querySelector('fp400-zone-card').shadowRoot.querySelector('#dyn-defs pattern[id$="-interference"] rect:nth-of-type(2)').getAttribute('fill-opacity'));
                check('LOOKPANEL11 (L5) and strong again while painting areas', editing === '0.7', editing);
                await btn(page, 'areas').click();
            }
            noErrors(`LOOKPANEL12 ${tag}`, page); await page.close();
        }
    },
    async SIDEWIDTH() { // the zone list and Settings are the same width, so the map keeps its size when Settings opens
        for (const viewport of [{width: 2276, height: 1300}, {width: 1280, height: 900}]) {
            const page = await open('?panel&mqtt&admin&tick=600000', {viewport});
            const w = () => page.evaluate(() => { const r = document.querySelector('fp400-zone-card').shadowRoot; return {side: Math.round(r.querySelector('.sidebar').getBoundingClientRect().width), map: Math.round(r.querySelector('svg.map').getBoundingClientRect().width)}; });
            const zones = await w();
            await btn(page, 'settings').first().click(); await page.waitForTimeout(300);
            const settings = await w();
            check(`SIDEWIDTH at ${viewport.width} px Settings is as wide as Your zones, and the map keeps its width`, zones.side === 340 && settings.side === zones.side && settings.map === zones.map, {zones, settings});
            noErrors(`SIDEWIDTH ${viewport.width}`, page); await page.close();
        }
    },
    async LOOKSTEADY() { // review of the weak-spot fixes: a parent that sizes by content still shows the card; translated rows keep one height
        let page = await open('?panel&width=900&mqtt&admin&tick=600000', {viewport: {width: 1440, height: 900}});
        const width = await page.evaluate(() => document.querySelector('fp400-zone-card').getBoundingClientRect().width);
        check('LOOKSTEADY1 in a parent that sizes by its content the card is still there, not 0 px wide', width >= 300, width);
        noErrors('LOOKSTEADY2', page); await page.close();
        const heights = async lang => {
            const p = await open(`?mqtt&admin&tick=600000${lang ? '&lang=' + lang : ''}`, {viewport: {width: 1440, height: 900}});
            const h = () => p.evaluate(() => { const r = document.querySelector('fp400-zone-card').shadowRoot; return {row: r.querySelector('.zone-row[data-zone="1"]').getBoundingClientRect().height, line: r.querySelector('.zone-row[data-zone="1"] small').textContent}; });
            const out = [await h()];
            await p.evaluate(() => { window.__sim.targets = window.__sim.targets.map(t => ({...t, moving: false})); window.__sim.sendTargets(); const c = document.querySelector('fp400-zone-card'); c.hass = {...c.hass}; });
            await p.waitForTimeout(300); out.push(await h());
            await p.evaluate(() => { const c = document.querySelector('fp400-zone-card'), id = c.entity('binary_sensor', c.zoneKey(1, 'occupancy')); window.__sim.targets = []; window.__sim.sendTargets(); c.hass.states[id] = {...c.hass.states[id], state: 'off'}; c.hass = {...c.hass}; });
            await p.waitForTimeout(300); out.push(await h());
            noErrors(`LOOKSTEADY ${lang || 'en'}`, p); await p.close(); return out;
        };
        const it = await heights('it');
        check('LOOKSTEADY3 in Italian the Desk row keeps one height while people move and leave', new Set(it.map(x => x.row)).size === 1 && it[0].line !== it[2].line, it);
        const en = await heights('');
        check('LOOKSTEADY4 in English the rows stay one line tall', new Set(en.map(x => x.row)).size === 1 && en[0].row < it[0].row, {en, it: it[0]});
    },
    async LOOKNARROW() { // L6: a card as narrow as a phone gets the phone layout on any screen; a wide one keeps its columns
        for (const [query, viewport, narrow, what] of [['?width=500', {width: 1440, height: 900}, true, 'a 500 px dashboard column'], ['?width=400', {width: 1440, height: 900}, true, 'a 400 px column'],
            ['?panel', {width: 900, height: 900}, true, 'a panel view in a 900 px window'], ['', {width: 1440, height: 900}, false, 'a 1440 px window'], ['?panel', {width: 2276, height: 1300}, false, 'a panel view at 2276 px']]) {
            const page = await openFit(`${query}${query ? '&' : '?'}mqtt&admin&latency=50&tick=600000`, {viewport});
            const v = await page.evaluate(() => {
                const c = document.querySelector('fp400-zone-card'), r = c.shadowRoot, w = e => r.querySelector(e).getBoundingClientRect().width;
                return {card: w('ha-card'), map: w('svg.map'), side: w('.sidebar'), main: getComputedStyle(r.querySelector('.main')).display, narrow: c.narrow(), open: r.querySelector('details.geo') ? r.querySelector('details.geo').open : null};
            });
            check(`LOOKNARROW (L6) ${what}: ${narrow ? 'the phone layout, the map as wide as the card' : 'the map beside the side panel'}`,
                narrow ? v.main === 'block' && v.narrow && v.map >= v.card - 20 : v.main === 'grid' && !v.narrow && v.side === 340 && v.map > 600, v);
            noErrors(`LOOKNARROW ${what}`, page); await page.close();
        }
    },
    async LOOKPHONE() { // L7 L8 L10 L16: on a touch phone the map is as tall as the room, its corners are free, and floating notes behave
        const phone = {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true};
        let page = await openFit('?phone&mqtt&admin&ring&latency=50&tick=600000', phone);
        let v = await page.evaluate(() => {
            const c = document.querySelector('fp400-zone-card'), r = c.shadowRoot, d = a => getComputedStyle(r.querySelector(`.map-zoom [data-action="${a}"]`)).display;
            const svg = r.querySelector('svg.map'), m = svg.getScreenCTM(), s = svg.getBoundingClientRect(), view = c.view;
            return {zoom: ['zoom-in', 'zoom-out', 'fit', 'legend'].map(d), height: s.height, band: (m.f - m.d * (view.y + view.height)) - s.top, wide: m.a * view.width / s.width};
        });
        check('LOOKPHONE1 (L7) on a touch phone Zoom in and Zoom out step aside (two fingers zoom); Fit and the map key stay', v.zoom[0] === 'none' && v.zoom[1] === 'none' && v.zoom[2] !== 'none' && v.zoom[3] !== 'none', v.zoom);
        check('LOOKPHONE2 (L10) the phone map is as tall as the fitted room, with no empty band above it', v.height < 0.56 * 844 - 20 && v.height >= 340 && v.band <= 64 && v.wide > 0.98, v);
        // Home Assistant often fits the map before the card is on screen: the map still gets its height once it has a width.
        const late = await page.evaluate(async () => {
            const c = document.querySelector('fp400-zone-card'), wrap = c.shadowRoot.querySelector('.map-wrap'), box = c.parentElement;
            wrap.style.removeProperty('--map-h'); box.style.display = 'none'; if (c.fitMap) c.fitMap(); else c.render(); await new Promise(r => setTimeout(r, 100));
            const hidden = wrap.style.getPropertyValue('--map-h'); box.style.display = ''; await new Promise(r => setTimeout(r, 300));
            const svg = c.shadowRoot.querySelector('svg.map'), s = svg.getBoundingClientRect(), want = Math.min(Math.max(s.width * c.view.height / c.view.width + 26 + 60, 300), 0.56 * innerHeight);
            return {hidden, shown: wrap.style.getPropertyValue('--map-h'), height: s.height, want};
        });
        check('LOOKPHONE2b (L10) a map fitted before it is on screen still gets the height of the room once shown', !late.hidden && late.shown !== '' && Math.abs(late.height - late.want) < 2, late);
        await btn(page, 'areas').tap();
        v = await page.evaluate(() => { const r = document.querySelector('fp400-zone-card').shadowRoot; return {inspector: r.querySelector('#inspector').getBoundingClientRect().top, zones: r.querySelector('.zones-section').getBoundingClientRect().top, paint: r.querySelector('[data-action="area-tool"][data-tool="add"]').getBoundingClientRect().bottom}; });
        check('LOOKPHONE3 (L16) in Areas the area types and Paint / Erase come first, right under the map', v.inspector < v.zones && v.paint < 844, v);
        await btn(page, 'areas').tap();
        noErrors('LOOKPHONE4', page); await page.close();
        // Home Assistant's top bar is fixed over the page; the Live note must scroll under it, and a tap on it closes the note.
        page = await openFit('?phone&held&latency=50&tick=600000', phone);
        await page.evaluate(() => { document.body.insertAdjacentHTML('afterbegin', '<div id="ha-bar" style="position:fixed;top:0;left:0;right:0;height:56px;z-index:4;background:#1c1c1c"></div>'); document.body.style.padding = '72px 0 1000px'; });
        await page.locator('fp400-zone-card #live').tap(); await page.waitForTimeout(200);
        const note = await page.evaluate(() => { const n = document.querySelector('fp400-zone-card').shadowRoot.querySelector('#live-note'); return n.hidden ? null : n.getBoundingClientRect().toJSON(); });
        await page.evaluate(top => scrollTo(0, top), note.top - 20); await page.waitForTimeout(200);
        v = await page.evaluate(x => { const e = document.elementFromPoint(x, 30); return {on: e?.id || e?.localName, note: !document.querySelector('fp400-zone-card').shadowRoot.querySelector('#live-note').hidden, scroll: scrollY}; }, note.left + 30);
        check('LOOKPHONE5 (L8) scrolled, the open Live note goes under Home Assistant\'s top bar, not over it', v.note && v.on === 'ha-bar' && Math.abs(v.scroll - (note.top - 20)) < 2, {v, note});
        await page.touchscreen.tap(note.left + 30, 30); await page.waitForTimeout(200);
        v = await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); return {open: c.liveOpen, hidden: c.shadowRoot.querySelector('#live-note').hidden}; });
        check('LOOKPHONE6 (L8) a tap outside the card closes the note', !v.open && v.hidden, v);
        await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(100);
        await btn(page, 'legend').tap(); await page.waitForTimeout(100);
        await page.touchscreen.tap(200, 30); await page.waitForTimeout(200);
        v = await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); return {open: Boolean(c.legendOpen), hidden: c.shadowRoot.querySelector('#legend').hidden}; });
        check('LOOKPHONE7 (L8) and so does it close the map key', !v.open && v.hidden, v);
        const sticky = await page.evaluate(async () => {
            const c = document.querySelector('fp400-zone-card'); c.mark(2, {...c.drafts[2], name: 'Bed 2'}); c.render(); c.legendOpen = true; c.renderButtons();
            await new Promise(r => setTimeout(r, 100));
            const r = c.shadowRoot, bar = r.querySelector('#savebar'), b = bar.getBoundingClientRect(), x = b.left + 40, y = b.top + 20, hit = r.elementFromPoint(x, y);
            return {state: bar.dataset.state, position: getComputedStyle(bar).position, bottom: Math.round(b.bottom), window: innerHeight, onBar: bar.contains(hit)};
        });
        check('LOOKPHONE8 (L8) the phone save bar still sticks to the bottom of the screen, over the map key', sticky.state === 'changes' && sticky.position === 'sticky' && Math.abs(sticky.bottom - sticky.window) <= 8 && sticky.onBar, sticky);
        noErrors('LOOKPHONE9', page); await page.close();
    },
    async LOOKTHEME() { // L11 L13: light and see-through themes
        const LIGHT = 'html{--primary-text-color:#212121;--secondary-text-color:#727272;--card-background-color:#fff;--ha-card-background:#fff;--primary-background-color:#fafafa;--divider-color:rgba(0,0,0,.12)}';
        const GLASS = 'html{--primary-text-color:#212121;--secondary-text-color:#727272;--card-background-color:rgba(255,255,255,.4);--ha-card-background:rgba(255,255,255,.4);--primary-background-color:#fafafa}body{background:linear-gradient(135deg,#9fd3f0,#f0b090)}';
        const lum = c => { const [r, g, b] = c.match(/[\d.]+/g).map(Number).map(n => c.startsWith('color(') ? n * 255 : n); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };
        let page = await openFit('?mqtt&admin&latency=50&tick=600000');
        await page.addStyleTag({content: LIGHT}); await page.waitForTimeout(1300);
        let v = await page.evaluate(() => {
            const r = document.querySelector('fp400-zone-card').shadowRoot, fill = s => getComputedStyle(r.querySelector(s)).fill;
            return {light: r.querySelector('ha-card').classList.contains('light'), moving: fill('.target:not(.still) .dot'), still: fill('.target.still .dot'), key: getComputedStyle(r.querySelector('.lg-dot')).backgroundColor};
        });
        check('LOOKTHEME1 (L11) on a light theme a moving dot is dark and a still one pale, so the two never look alike', v.light && lum(v.moving) < 0.3 && lum(v.still) > 0.8 && lum(v.key) < 0.3, v);
        noErrors('LOOKTHEME2', page); await page.close();
        page = await openFit('?mqtt&admin&held&latency=50&tick=600000');
        await page.addStyleTag({content: GLASS}); await page.waitForTimeout(1300);
        const bg = s => page.evaluate(s => { const e = document.querySelector('fp400-zone-card').shadowRoot.querySelector(s); return e.hidden ? null : getComputedStyle(e).backgroundColor; }, s);
        await page.locator('fp400-zone-card #live').click();
        v = {light: await page.evaluate(() => document.querySelector('fp400-zone-card').shadowRoot.querySelector('ha-card').classList.contains('light')), note: await bg('#live-note')};
        await btn(page, 'legend').click(); v.legend = await bg('#legend');
        const solid = c => Boolean(c) && !/rgba\(.*,\s*0?\.\d+\)$/.test(c) && !/rgba\(0, 0, 0, 0\)/.test(c);
        check('LOOKTHEME3 (L13) a see-through light card is still seen as light', v.light, v);
        check('LOOKTHEME4 (L13) the Live note and the map key keep a solid background over the see-through card', solid(v.note) && solid(v.legend), v);
        noErrors('LOOKTHEME5', page); await page.close();
    },
    async LOOKMAP() { // L12 L17 L18: tags inside turned zones, a longer language, one Draw zone in an empty room
        let page = await openFit('?rotation=180&latency=50&tick=600000');
        const inside = () => page.evaluate(() => [...document.querySelector('fp400-zone-card').shadowRoot.querySelectorAll('#zones g.zone-label')].map(g => {
            const pill = g.querySelector('.pill').getBoundingClientRect(), zone = g.ownerSVGElement.querySelector(`g.zone:not(.zone-label)[data-map-zone="${g.dataset.mapZone}"] .zone-shape`).getBoundingClientRect();
            return {id: g.dataset.mapZone, ok: pill.left >= zone.left && pill.right <= zone.right && pill.top >= zone.top && pill.bottom <= zone.bottom, near: pill.left - zone.left < 12 && pill.top - zone.top < 12};
        }));
        let v = await inside();
        check('LOOKMAP1 (L12) on a map turned 180° each zone tag sits inside its zone, at its top left', v.length === 2 && v.every(t => t.ok && t.near), v);
        await page.close();
        page = await openFit('?rotation=90&latency=50&tick=600000');
        v = await inside();
        check('LOOKMAP2 (L12) and on a map turned 90°', v.length === 2 && v.every(t => t.ok && t.near), v);
        noErrors('LOOKMAP3', page); await page.close();
        page = await openFit('?mqtt&admin&lang=it&latency=50&tick=600000');
        v = await page.evaluate(() => { const s = document.querySelector('fp400-zone-card').shadowRoot.querySelector('.zone-row[data-zone="1"] small'); return {text: s.textContent, w: [s.scrollWidth, s.clientWidth], h: [s.scrollHeight, s.clientHeight]}; });
        check('LOOKMAP4 (L17) in Italian the zone row says all of "1 persona, in movimento"', /in movimento$/.test(v.text) && v.w[0] <= v.w[1] && v.h[0] <= v.h[1] + 1, v);
        noErrors('LOOKMAP5', page); await page.close();
        page = await openFit('?nosoftware&latency=50&tick=600000');
        const shown = () => page.evaluate(() => { const r = document.querySelector('fp400-zone-card').shadowRoot, on = e => Boolean(e && e.getClientRects().length); return {tools: on(r.querySelector('.map-tools [data-action="draw"]')), big: on(r.querySelector('#map-empty .btn')), label: r.querySelector('.map-tools [data-action="draw"]').textContent.trim()}; });
        v = await shown();
        check('LOOKMAP6 (L18) an empty room shows one Draw zone button, the big one', !v.tools && v.big, v);
        await btn(page, 'draw-first').click();
        v = await shown();
        check('LOOKMAP7 (L18) while drawing, the toolbar has Cancel draw again', v.tools && !v.big && v.label === 'Cancel draw', v);
        await page.keyboard.press('Escape');
        v = await shown();
        check('LOOKMAP8 (L18) and Esc goes back to the one big button', !v.tools && v.big, v);
        noErrors('LOOKMAP9', page); await page.close();
    },
    async LOOKWALL() { // L9: the far wall and its ruler tick stay clear of the buttons, and nothing is cut at the sensor
        for (const [query, options, what] of [['?phone', {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true}, '390 x 844'], ['', {viewport: {width: 1024, height: 768}}, '1024 x 768'],
            ['', {viewport: {width: 1440, height: 900}}, '1440 x 900'], ['?panel', {viewport: {width: 2276, height: 1300}}, '2276 x 1300']]) {
            const page = await openFit(`${query}${query ? '&' : '?'}ring&latency=50&tick=600000`, options);
            // A room like the owner's: zones up to 40 cm from the far wall (4 m), and nothing behind the sensor.
            await page.evaluate(() => { const c = document.querySelector('fp400-zone-card'); c.mark(1, {...c.drafts[1], y_min: 0, y_max: 150}); c.mark(2, {...c.drafts[2], y_min: 250, y_max: 360}); c.render(); });
            await page.locator('fp400-zone-card [data-action="fit"]').click(); await page.waitForTimeout(300);
            const v = await page.evaluate(() => {
                const c = document.querySelector('fp400-zone-card'), r = c.shadowRoot, svg = r.querySelector('svg.map'), m = svg.getScreenCTM(), s = svg.getBoundingClientRect();
                const tools = r.querySelector('.map-top').getBoundingClientRect(), halo = r.querySelector('.sensor-halo').getBoundingClientRect(), body = r.querySelector('.sensor-body').getBoundingClientRect(), name = r.querySelector('.sensor-name').getBoundingClientRect();
                const ticks = [...r.querySelectorAll('#ruler-y .tick')].map(t => t.textContent), xRuler = r.querySelector('#ruler-x').getBoundingClientRect();
                return {view: c.view, wall: m.f - m.d * 400, toolsBottom: tools.bottom, ticks, haloBottom: halo.bottom, bodyBottom: body.bottom, nameBottom: name.bottom, xRulerTop: xRuler.top, svgTop: s.top, svgBottom: s.bottom};
            });
            check(`LOOKWALL1 (L9) ${what}: the far wall and its 4 m tick are below the floating buttons`, v.wall - 9 >= v.toolsBottom && v.ticks.includes('4'), v);
            check(`LOOKWALL2 (L9) ${what}: 20 cm under the sensor, its glyph, its name and the 0 tick are not cut or covered`, v.view.y === -20 && v.haloBottom <= v.svgBottom - 6 && v.bodyBottom <= v.xRulerTop && v.nameBottom <= v.xRulerTop && v.ticks.includes('0'), v);
            noErrors(`LOOKWALL3 ${what}`, page); await page.close();
        }
    },
    async FITREPAIR() { // V1 R1: Fit shows a far wall 0.8 m past the zones; on a phone Fit never resizes the map under the finger
        // The preview's own room: Bed ends at 3.2 m, the ring of ignore spots (the walls) starts at 4 m.
        for (const [query, options, what] of [['?phone', {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true}, '390 x 844'],
            ['', {viewport: {width: 1440, height: 900}}, '1440 x 900'], ['?held', {viewport: {width: 1440, height: 900}}, '1440 x 900 with no dots'], ['?panel', {viewport: {width: 2276, height: 1300}}, '2276 x 1300']]) {
            const page = await openFit(`${query}${query ? '&' : '?'}admin&ring&latency=50&tick=600000`, options);
            const look = () => page.evaluate(() => {
                const c = document.querySelector('fp400-zone-card'), r = c.shadowRoot, m = r.querySelector('svg.map').getScreenCTM(), tools = r.querySelector('.map-top').getBoundingClientRect();
                return {view: {...c.view}, wall: m.f - m.d * 400, toolsBottom: tools.bottom, pastWall: (m.f - tools.bottom) / m.d - 400, ticks: [...r.querySelectorAll('#ruler-y .tick')].map(t => t.textContent)};
            });
            const first = await look();
            if (options.hasTouch) await btn(page, 'fit').tap(); else await btn(page, 'fit').click();
            await page.waitForTimeout(300);
            const fit = await look();
            for (const [v, when] of [[first, 'as it opens'], [fit, 'after Fit']])
                check(`FITREPAIR1 (V1) ${what} ${when}: the far wall at 4 m, its tick and 30 cm of ignore spots past it show below the buttons`, v.wall - 9 >= v.toolsBottom && v.pastWall >= 30 && v.ticks.includes('4'), v);
            noErrors(`FITREPAIR2 ${what}`, page); await page.close();
        }
        // The review's phone: Desk picked, three taps where Fit first was. Each press keeps the map's height, so each one
        // lands on Fit (room, every ignore spot, room) and the picked zone stays.
        const page = await openFit('?phone&mqtt&admin&ring&latency=50&tick=600000', {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true});
        await page.locator('fp400-zone-card .zone-row').first().tap(); await page.waitForTimeout(200);
        const look = () => page.evaluate(() => {
            const c = document.querySelector('fp400-zone-card'), r = c.shadowRoot, f = r.querySelector('[data-action="fit"]').getBoundingClientRect();
            return {map: r.querySelector('svg.map').getBoundingClientRect().height, fitTop: f.top, x: f.left + f.width / 2, y: f.top + f.height / 2, zones: r.querySelector('.zones-section').getBoundingClientRect().top, selected: c.selected, all: c.fitted?.all ?? null, top: c.view.y + c.view.height};
        });
        const start = await look(), taps = [];
        for (let i = 0; i < 3; i++) { await page.touchscreen.tap(start.x, start.y); await page.waitForTimeout(300); taps.push(await look()); }
        check('FITREPAIR3 (R1) three taps on Fit leave the map, the Fit button and the zone list where they were',
            taps.every(t => t.map === start.map && t.fitTop === start.fitTop && t.zones === start.zones), {start, taps});
        check('FITREPAIR4 (R1) every tap is a Fit: the room, then every ignore spot, then the room again, and Desk stays picked',
            taps.every(t => t.selected === 1) && JSON.stringify(taps.map(t => t.all)) === '[false,true,false]' && taps[1].top >= 1000 && taps[2].top < 1000, {start, taps});
        noErrors('FITREPAIR5', page); await page.close();
    },
};

for (const [name, run] of Object.entries(scenarios)) {
    if (ONLY && !ONLY.includes(name)) continue;
    try { await run(); } catch (error) { check(`${name} crashed`, false, String(error).slice(0, 300)); }
}
await browser.close();
server.close();
console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
