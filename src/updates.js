import { Channel, invoke } from '@tauri-apps/api/core';
import { version } from '../package.json';
import { $, icon } from './ui.js';

const startupKey = 'studio.checkUpdates';
const mb = (bytes) => (bytes / 1_000_000).toFixed(1) + ' MB';

export function bindUpdates(app, open) {
    const panel = document.createElement('section');
    panel.id = 'updates';
    panel.innerHTML = `
        <div class="settingLine">
            <div><strong>Hesh Studio ${version}</strong><small role="status" id="updateState"></small></div>
            <button id="checkUpdate" class="mutedButton">Check for updates</button>
        </div>
        <div id="newVersion" hidden>
            <p id="updateNotes"></p>
            <progress id="downloadProgress" aria-label="Update download" hidden></progress>
            <small id="installHint">Studio will save the current map, verify the download and restart.</small>
            <button id="installUpdate" class="accent">Install and restart</button>
        </div>
        <label><input id="startupCheck" type="checkbox"> Check automatically at startup</label>
    `;
    const get = (id) => panel.querySelector('#' + id);
    const status = get('updateState');
    const checkButton = get('checkUpdate');
    const installButton = get('installUpdate');
    const startup = get('startupCheck');
    const progress = get('downloadProgress');
    const notice = document.createElement('button');
    notice.id = 'updateNotice';
    notice.hidden = true;
    notice.innerHTML = icon('Download') + 'Update';
    notice.onclick = open;
    $('settings').before(notice);
    let offer;
    let installing = false;
    let checked = false;

    function lock(value) {
        installing = value;
        for (const b of $('settingTabs').children) b.disabled = value;
        for (const b of [checkButton, installButton, startup, $('closeSettings'), $('doneSettings')])
            b.disabled = value;
    }
    async function check() {
        if (checkButton.disabled) return;
        checked = true;
        checkButton.disabled = true;
        notice.hidden = true;
        get('newVersion').hidden = true;
        status.textContent = 'Checking for updates…';
        try {
            offer = await invoke('check_update');
            if (offer) {
                const [next, notes] = offer;
                status.textContent = 'Version ' + next + ' is available';
                get('updateNotes').textContent = notes;
                get('newVersion').hidden = false;
                notice.hidden = false;
                notice.title = 'Hesh Studio ' + next + ' is available';
            } else status.textContent = 'You’re up to date.';
        } catch {
            status.textContent = 'Couldn’t reach the update feed. Check your connection and try again.';
        } finally {
            checkButton.disabled = false;
        }
    }
    async function install() {
        if (!offer || installing) return;
        lock(true);
        status.textContent = 'Saving your map…';
        try {
            if (!(await app.save())) {
                status.textContent = 'Save failed. Your map is still open. Save a backup before updating.';
                return;
            }
            progress.hidden = false;
            progress.removeAttribute('value');
            status.textContent = 'Starting download…';
            const channel = new Channel();
            channel.onmessage = ([received, total]) => {
                if (total === 0) {
                    status.textContent = 'Verifying the installer…';
                    progress.value = 1;
                } else if (total) {
                    progress.value = received / total;
                    status.textContent = 'Downloading ' + mb(received) + ' of ' + mb(total);
                } else status.textContent = 'Downloading ' + mb(received);
            };
            await invoke('install_update', { version: offer[0], progress: channel });
        } catch {
            status.textContent = 'Update failed. You can keep working and check again later.';
            notice.hidden = true;
            get('newVersion').hidden = true;
        } finally {
            progress.hidden = true;
            lock(false);
        }
    }
    checkButton.onclick = check;
    installButton.onclick = install;
    startup.checked = localStorage.getItem(startupKey) !== 'off';
    startup.onchange = () => localStorage.setItem(startupKey, startup.checked ? 'on' : 'off');
    status.textContent = 'Check for a new version on GitHub.';
    // Let the map load even when the network is unavailable.
    setTimeout(() => {
        if (startup.checked && !checked) check();
    }, 1500);
    $('preferences').addEventListener('cancel', (event) => {
        if (installing) event.preventDefault();
    });
    return {
        panel,
        get installing() {
            return installing;
        },
    };
}
