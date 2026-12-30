// Run against a built or installed Windows app with no other desktop instance running.
// Use an isolated profile and a port assigned by WebView2 to this process only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { unzipSync } from 'fflate';
import { once } from 'node:events';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { testSettings, duringPlay } from './settings.mjs';

const exe = resolve(process.argv[2] || 'src-tauri/target/release/hesh-studio.exe');
const output = resolve('output/playwright');
mkdirSync(output, { recursive: true });
mkdirSync('target', { recursive: true });
const profile = mkdtempSync(resolve('target/webview-test-'));
const env = {
    ...process.env,
    WEBVIEW2_USER_DATA_FOLDER: profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-address=127.0.0.1 --remote-debugging-port=0',
};
const launch = (...args) => spawn(exe, args, { env, windowsHide: true });
const host = launch();
let browser, page;
const errors = [];
const click = (id) => page.locator('#' + id).click();
const wait = (fn) => page.waitForFunction(fn);
const screenshot = (name) => page.screenshot({ path: join(output, 'desktop-' + name + '.png') });
async function confirmSave(dest, ext) {
    await promisify(execFile)(
        'powershell.exe',
        ['-NoProfile', '-File', 'tests/save-dialog.ps1', String(host.pid), dest],
        { windowsHide: true, timeout: 120000 }
    );
    await page.waitForFunction(
        (ext) =>
            document.querySelector('#toast').textContent ===
            (ext === 'hesh' ? 'Project copy saved' : 'Map ZIP saved'),
        ext
    );
}
async function digest(path, start = 0) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path, { start })) hash.update(chunk);
    return hash.digest('hex');
}
async function play(settings = false) {
    const start = Date.now();
    await click('play');
    await wait(
        () => document.body.classList.contains('riding') && document.querySelector('#telemetry').textContent
    );
    console.log('Play ready in', Date.now() - start, 'ms');
    await page.keyboard.down('w');
    await wait(() => /[1-9]\d*\.\d km\/h/.test(document.querySelector('#telemetry').textContent));
    await page.keyboard.up('w');
    if (settings) await duringPlay(page);
    await screenshot('ride');
    await page.keyboard.press('Space');
    await page.keyboard.press('Escape');
    await wait(() => !document.body.classList.contains('riding'));
}
try {
    const files = [join(profile, 'EBWebView', 'DevToolsActivePort'), join(profile, 'DevToolsActivePort')];
    for (let i = 0; i < 200 && !files.some(existsSync); i++) {
        assert.equal(host.exitCode, null, 'Close the other instance of Hesh Studio before testing');
        await delay(100);
    }
    const file = files.find(existsSync);
    assert(file, 'WebView2 did not start a test session in ' + profile);
    const [port, route] = readFileSync(file, 'utf8').trim().split(/\r?\n/);
    browser = await chromium.connectOverCDP('ws://127.0.0.1:' + port + route);
    const context = browser.contexts()[0];
    page = context.pages()[0] || (await context.waitForEvent('page'));
    page.setDefaultTimeout(120000);
    page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
        if (['error', 'warning'].includes(msg.type())) console.log(msg.type(), msg.text().slice(0, 230));
    });
    page.on('pageerror', (e) => {
        errors.push(e.message);
        console.error(e.message.slice(0, 250));
    });
    page.on('response', (r) => {
        if (!r.ok()) errors.push(r.status() + ' ' + r.url());
    });
    await page.waitForURL('https://tauri.localhost/**');
    await wait(
        () =>
            document.querySelector('#engine')?.textContent === 'Play ready' ||
            document.querySelector('#modal')?.open
    );
    assert.equal(await page.locator('#engine').innerText(), 'Play ready');
    await wait(() => document.querySelector('.tile img')?.naturalWidth);
    console.log('Loaded', await page.title(), await page.locator('#title').innerText());
    await screenshot('studio');
    const view = await page.locator('#canvas').boundingBox();
    await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
    await page.mouse.down({ button: 'right' });
    await page.locator('#flyHint').waitFor();
    await page.keyboard.down('w');
    await page.mouse.move(view.x + view.width / 2 + 50, view.y + view.height / 2 - 30, { steps: 5 });
    await page.keyboard.down('Shift');
    assert.equal(await page.locator('#flySpeed').innerText(), '24 m/s');
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    await page.mouse.up({ button: 'right' });
    await page.locator('#flyHint').waitFor({ state: 'hidden' });
    await click('home');
    console.log('Entered and left fly mode in WebView2');
    if (process.env.STUDIO_TEST_FEED) {
        await click('settings');
        await page.locator('#settingTabs').getByText('Updates', { exact: true }).click();
        await page.locator('#checkUpdate:enabled').click();
        await wait(() => !document.querySelector('#checkUpdate').disabled);
        assert.equal(await page.locator('#updateState').innerText(), 'You’re up to date.');
        await screenshot('updates');
        await click('startupCheck');
        await click('doneSettings');
        await page.reload();
        await wait(() => document.querySelector('#engine')?.textContent === 'Play ready');
        await click('settings');
        await page.locator('#settingTabs').getByText('Updates', { exact: true }).click();
        assert.equal(await page.locator('#startupCheck').isChecked(), false);
        await click('startupCheck');
        await click('doneSettings');
        console.log('Verified live update feed and saved startup preference');
    }
    if (process.env.STUDIO_TEST_SAVES) {
        for (const ext of ['hesh', 'zip']) {
            const dest = join(profile, 'My test map.' + ext);
            if (ext === 'hesh') {
                await page.locator('#canvas').focus();
                await page.keyboard.press('Control+s');
            } else {
                await click('export');
                await click('publish');
            }
            await confirmSave(dest, ext);
            const data = readFileSync(dest);
            if (ext === 'hesh') assert.equal(data.toString('ascii', 0, 8), 'HESHST01');
            else assert(unzipSync(data)['spots/studio.world.krz']?.length);
            console.log('Verified Windows Save As', ext, data.length);
        }
    }
    await testSettings(page, output);
    await play(true);
    await click('project');
    await click('create');
    await page.locator('#newTitle').fill('Desktop test');
    await click('new_blank');
    await wait(
        () =>
            document.querySelector('#title').textContent === 'Desktop test' &&
            document.querySelector('#loading').hidden
    );
    await page.locator('[data-part="quarter"]').click();
    await page.getByLabel('Position (m) X', { exact: true }).fill('8');
    await page.keyboard.press('Enter');
    await click('world');
    await page.locator('[data-hour="22"]').click();
    // Optional local fixture. Start with a fresh project so the final
    // bytes of the .hesh must be exactly the original GLB.
    if (process.env.STUDIO_TEST_LARGE) {
        const source = resolve(process.env.STUDIO_TEST_LARGE);
        const size = statSync(source).size;
        assert(size > 512 * 1024 ** 2);
        page.setDefaultTimeout(180000);
        const dest = join(profile, 'Large test.hesh');
        console.log('Testing large project in', profile);
        // Playwright's remote browser transport only accepts small file
        // uploads. WebView2 is local, so select the actual on-disk file.
        const session = await context.newCDPSession(page);
        try {
            const { root } = await session.send('DOM.getDocument');
            const { nodeId } = await session.send('DOM.querySelector', {
                nodeId: root.nodeId,
                selector: '#file',
            });
            await session.send('DOM.setFileInputFiles', { nodeId, files: [source] });
        } finally {
            await session.detach();
        }
        await wait(
            () =>
                document.querySelector('#toast').textContent.includes('Model imported') &&
                document.querySelector('#loading').hidden
        );
        const count = await page.locator('#count').innerText();
        await wait(() => document.querySelector('#saved').textContent.includes('Saved locally'));
        console.log('Imported and autosaved', size, 'bytes', count, 'objects');
        await play();
        await page.locator('#canvas').focus();
        await page.keyboard.press('Control+s');
        await confirmSave(dest, 'hesh');
        const bytes = statSync(dest).size;
        assert(bytes > size);
        assert.equal(await digest(dest, bytes - size), await digest(source));
        console.log('Verified embedded model in desktop save', bytes);
        await click('project');
        await click('create');
        await click('new_blank');
        await wait(
            () =>
                document.querySelector('#title').textContent !== 'Desktop test' &&
                document.querySelector('#loading').hidden
        );
        const [code] = await once(launch(dest), 'exit');
        assert.equal(code, 0);
        await wait(
            () =>
                document.querySelector('#title').textContent === 'Desktop test' &&
                document.querySelector('#loading').hidden
        );
        assert.equal(await page.locator('#count').innerText(), count);
        await wait(() => document.querySelector('#saved').textContent.includes('Saved locally'));
        await play();
        console.log('Reopened and skated the large desktop project via Explorer');
        page.setDefaultTimeout(120000);
    }
    const chart = join(output, '290-textures.glb');
    if (existsSync(chart)) {
        await page.locator('#file').setInputFiles(chart);
        await wait(
            () =>
                document.querySelector('#toast').textContent.includes('Model imported') &&
                document.querySelector('#loading').hidden
        );
        await play();
        await click('undo');
        await click('assetsTab');
        console.log('Imported and skated the 290-texture GLB in WebView2');
    }
    const glb = join(output, 'Painted slab.glb');
    if (existsSync(glb)) {
        await page.locator('#file').setInputFiles(glb);
        await wait(() => document.querySelector('#toast').textContent.includes('Model imported'));
        console.log('Imported Blender test model');
    }
    await play();
    const project = join(output, 'roundtrip.hesh');
    if (existsSync(project)) {
        const second = launch(project);
        const [code] = await once(second, 'exit');
        assert.equal(code, 0);
        await wait(
            () =>
                document.querySelector('#title').textContent === 'Browser test' &&
                document.querySelector('#loading').hidden
        );
        await play();
        console.log('Opened .hesh from Explorer arguments in the running app');
    }
    await click('project');
    await click('create');
    await click('new_foundry');
    await wait(
        () =>
            document.querySelector('#title').textContent.includes('Foundry') &&
            document.querySelector('#loading').hidden
    );
    await play();
    console.log('Skated Foundry');
    assert.deepEqual(errors, []);
    console.log('Passed desktop smoke test');
} catch (e) {
    if (page) {
        console.error(
            page.url(),
            (
                await page
                    .locator('body')
                    .innerText({ timeout: 2000 })
                    .catch(() => '')
            ).slice(-520)
        );
        await screenshot('failed').catch(() => {});
    }
    throw e;
} finally {
    await browser?.close();
    if (host.exitCode === null) host.kill();
}
