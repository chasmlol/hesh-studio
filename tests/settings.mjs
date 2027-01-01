import assert from 'node:assert/strict';

const sound = 'input[aria-label="Sound"]';
const echo = 'input[aria-label="Reflections"]';
const prefs = '#preferences';
export async function testSettings(page, out) {
    const click = (selector) => page.locator(selector).click();
    const tab = (name) => page.locator('#settingTabs').getByText(name, { exact: true }).click();
    await click('#settings');
    await page.locator(sound).press('Home');
    for (let i = 0; i < 5; i++) await page.locator(sound).press('ArrowRight');
    await page.locator(echo).press('Home');
    await click('#toggleSound');
    assert.equal(await page.locator(sound).getAttribute('aria-valuetext'), '0%');
    await click('#toggleSound');
    assert.equal(await page.locator(sound).getAttribute('aria-valuetext'), '25%');
    await click('#sampleSound');
    await page.screenshot({ path: out + '/settings.png' });
    await tab('Skating');
    await click('[aria-label="Next Stance"]');
    await click('[aria-label="Next Stance"]');
    await tab('Camera');
    await page.locator('input[aria-label="Distance"]').press('ArrowLeft');
    await tab('Graphics');
    await click('[aria-label="Next Graphics quality"]');
    await tab('Display');
    await click('[aria-label="Previous Render scale"]');
    await tab('Feel');
    assert((await page.locator('#settingRows input').count()) > 8);
    await click('[aria-label="Save My slot 1"]');
    await click('[aria-label="Load My slot 1"]');
    await tab('Sound');
    await click('#doneSettings');
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#engine')?.textContent === 'Play ready');
    await click('#settings');
    assert.equal(await page.locator(sound).getAttribute('aria-valuetext'), '25%');
    assert.equal(await page.locator(echo).getAttribute('aria-valuetext'), '0%');
    await tab('Graphics');
    assert.equal(await page.locator('[aria-label="Graphics quality Medium"]').count(), 1);
    await tab('Sound');
    await page.keyboard.press('Escape');
    await page.locator(prefs).waitFor({ state: 'hidden' });
    console.log('Game sound, mute, acoustics, presets, tuning and saved settings passed');
}
export async function duringPlay(page) {
    await page.locator('#rideSettings').click();
    const speed = await page.locator('#telemetry').innerText();
    await page.locator('#toggleSound').click();
    assert.equal(await page.locator(sound).getAttribute('aria-valuetext'), '0%');
    assert.equal(await page.locator('#telemetry').innerText(), speed);
    await page.keyboard.press('Escape');
    await page.locator(prefs).waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement === document.querySelector('#game'));
    assert(await page.locator('body.riding').count());
    console.log('Muted and resumed the current ride');
}
// Every GLB import lists the materials and maps it found.
export async function closeReport(page) {
    await page.locator('#modal[open]', { hasText: 'Imported' }).waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#modal').waitFor({ state: 'hidden' });
}
