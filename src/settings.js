import { $, esc, icon } from './ui.js';
import { desktop } from './desktop.js';
import { bindUpdates } from './updates.js';
import './settings.css';

const tabs = ['Sound', 'Skating', 'Graphics', 'Display', 'Camera', 'Feel'];
const defaultStatus = 'Saved on this device';

export function bindSettings(app) {
    const game = app.ride.preferences;
    const dialog = $('preferences');
    const list = $('settingRows');
    const status = $('settingStatus');
    const updates =
        desktop &&
        bindUpdates(app, () => {
            tab = 'Updates';
            $('settings').click();
        });
    let tab = tabs[0];
    let restoreVolume = 1;
    const display = () => {
        document.body.classList.toggle('hideHints', !game.display.hints);
        document.body.classList.toggle('hideSpeed', !game.display.hud);
    };
    display();

    function render() {
        for (const b of $('settingTabs').children) b.setAttribute('aria-pressed', b.textContent === tab);
        if (tab === 'Updates') {
            list.replaceChildren(updates.panel);
            return;
        }
        const rows = game.rows(tab);
        list.replaceChildren();
        const apply = (i, action, value) => {
            try {
                status.textContent = game.apply(rows[i], action, value) || defaultStatus;
                display();
                return true;
            } catch (e) {
                status.textContent = e.message || String(e);
                return false;
            }
        };
        function button(parent, text, label, i, action, value) {
            const el = document.createElement('button');
            el.innerHTML = text;
            el.setAttribute('aria-label', label);
            el.onclick = () => {
                const scroll = list.scrollTop;
                const position = [...list.querySelectorAll('button')].indexOf(el);
                apply(i, action, value);
                render();
                list.scrollTop = scroll;
                list.querySelectorAll('button')[position]?.focus({ preventScroll: true });
            };
            parent.append(el);
        }
        rows.forEach((row, i) => {
            const line = document.createElement(row.head ? 'h3' : 'div');
            list.append(line);
            if (row.head) {
                line.textContent = row.head;
                return;
            }
            line.className = 'settingLine';
            const slot = row.label.startsWith('My slot');
            const hint = slot ? 'Save this setup or load a saved one.' : row.hint;
            line.innerHTML =
                '<div><strong>' + esc(row.label) + '</strong><small>' + esc(hint) + '</small></div>';
            const control = document.createElement('div');
            control.className = 'settingControl';
            line.append(control);
            if (row.set) {
                const input = document.createElement('input');
                input.type = 'range';
                input.min = 0;
                input.max = row.steps;
                input.setAttribute('aria-label', row.label);
                const output = document.createElement('output');
                control.append(input, output);
                const refresh = (current) => {
                    input.value = Math.round(current.ratio * row.steps);
                    input.style.setProperty('--filled', current.ratio * 100 + '%');
                    input.setAttribute('aria-valuetext', current.value);
                    output.textContent = current.value;
                };
                refresh(row);
                input.oninput = () => {
                    if (apply(i, 'set', Number(input.value) / row.steps)) refresh(game.rows(tab)[i]);
                    if (row.label === 'Sound') updateMute();
                };
            } else if (slot) {
                button(control, 'Load', 'Load ' + row.label, i, 'action');
                button(control, 'Save', 'Save ' + row.label, i, 'turn', 1);
                control.firstChild.disabled = row.value.startsWith('empty');
            } else if (row.turn) {
                button(control, icon('ChevronLeft'), 'Previous ' + row.label, i, 'turn', -1);
                button(control, esc(row.value), row.label + ' ' + row.value, i, 'action');
                button(control, icon('ChevronRight'), 'Next ' + row.label, i, 'turn', 1);
            } else {
                button(control, 'Apply', 'Apply ' + row.label, i, 'action');
            }
        });
        function updateMute() {
            const muted = game.rows('Sound')[0].ratio === 0;
            $('toggleSound').innerHTML = muted ? icon('Volume2') + 'Unmute' : icon('VolumeX') + 'Mute';
            $('sampleSound').disabled = muted;
        }
        if (tab === 'Sound') {
            const actions = document.createElement('div');
            actions.className = 'soundActions';
            actions.innerHTML =
                '<button id="toggleSound"></button><button id="sampleSound">' +
                icon('Volume2') +
                'Test sound</button>';
            list.append(actions);
            updateMute();
            $('toggleSound').onclick = () => {
                const volume = game.rows('Sound')[0].ratio;
                if (volume) restoreVolume = volume;
                apply(0, 'set', volume ? 0 : restoreVolume);
                render();
                $('toggleSound').focus();
            };
            $('sampleSound').onclick = () => game.sample().catch((e) => (status.textContent = e.message));
        }
    }

    for (const name of desktop ? [...tabs, 'Updates'] : tabs) {
        const button = document.createElement('button');
        button.textContent = name;
        button.onclick = () => {
            tab = name;
            status.textContent = defaultStatus;
            render();
            list.scrollTop = 0;
        };
        $('settingTabs').append(button);
    }
    $('settings').onclick = $('rideSettings').onclick = () => {
        if (app.busy || dialog.open) return;
        status.textContent = defaultStatus;
        render();
        dialog.showModal();
        app.ride.pause();
        list.scrollTop = 0;
    };
    $('closeSettings').onclick = $('doneSettings').onclick = () => dialog.close();
    dialog.addEventListener('click', (e) => {
        if (e.target === dialog && !updates.installing) dialog.close();
    });
    dialog.addEventListener('close', () => {
        if (tab === 'Updates') tab = 'Sound';
        app.ride.resume();
        if (app.riding) $('game').focus();
    });
}
