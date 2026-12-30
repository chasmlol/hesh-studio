import { $, esc, option, icon, clock, round, clamp, button } from './ui.js';
import { defaults, games, surfaces, important } from './kit.js';
import { imports, skyDefaults } from './project.js';
import { lighting } from './compiler.js';
import { ownerOf, lockedObject } from './groups.js';
import { Color } from './math.js';

const presets = [
    ['Dawn', 6.5, 'Sunrise'],
    ['Day', 12, 'Sun'],
    ['Dusk', 17.5, 'Sunset'],
    ['Night', 22, 'Moon'],
];
const color = (rgb) => '#' + new Color(...rgb).getHexString();
function timeChart(env) {
    const l = lighting(env),
        x = (env.hour / 24) * 260,
        night = env.hour < 6 || env.hour >= 18;
    const y = 70 - 50 * Math.abs(Math.sin(((env.hour - 6) / 12) * Math.PI));
    return `<svg viewBox="0 0 260 112" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="skyGradient" x2="0%" y2="100%"><stop stop-color="${color(l.top)}"/><stop offset=".76" stop-color="${color(l.horizon)}"/></linearGradient>
    <radialGradient id="glow"><stop stop-color="#ffeded" stop-opacity=".6"/><stop offset="1" stop-color="#ffdc98" stop-opacity="0"/></radialGradient></defs>
    <rect width="260" height="112" fill="url(#skyGradient)"/>
    <path d="M-4 20Q26 15 65 70Q130 -29 195 70Q228 21 265 20" fill="none" stroke="#fff" stroke-opacity=".5" stroke-dasharray="3 4"/>
    <circle cx="${x}" cy="${y}" r="40" fill="url(#glow)"/>
    <circle cx="${x}" cy="${y}" r="8" fill="#fff9d9"/>
    <path fill="#25283e" opacity=".45" d="M0 61h28v4h13v-8h11v5h8v8h15V51h7v-4h4v4h5v14h12v-7h24v12h20V57h10v6h6v-2h10v10h24v-9h14v-9h21v14h28v45H0Z"/>
    <path fill="#26202c" opacity=".81" d="M0 74l36-9v11h8V62h3v13h11v-4h18v12h14v-6h22v-5h10v3h23v8h8V69l16-7v7l16-7v13h15v-5h10V45h4v25h4V37h5v33h9v-4h20v7h14v39H0Z"/>
    <path fill="#14151d" opacity=".55" d="M0 84h260v30H0Z"/></svg>
    <strong>${clock(env.hour)}</strong><small>${night ? 'Night' : env.hour < 8 ? 'Sunrise' : env.hour > 16 ? 'Golden hour' : 'Daylight'}</small>`;
}
const heading = (glyph, text, actions = '') =>
    `<h3>${icon(glyph)}${esc(text)}<div class="space"></div>${actions}</h3>`;
const section = (inner) => '<section class="section">' + inner + '</section>';
const slider = (key, label, value, min, max, step, unit = '') =>
    `<div class="field"><label for="${key}">${label}<span id="${key}Out">${round(value)}${unit}</span></label><input type="range" id="${key}" min="${min}" max="${max}" step="${step}" value="${value}" style="--filled:${(100 * (value - min)) / (max - min)}%"></div>`;
const numeric = (key, label, value, min, max, step = 0.1, disabled = false) =>
    `<label>${esc(label)}<input type="number" data-number="${key}" min="${min}" max="${max}" step="${step}" value="${round(value)}" ${disabled ? 'disabled' : ''}></label>`;
const check = (id, label, value) =>
    `<label>${label}<input type="checkbox" id="${id}" ${value ? 'checked' : ''}></label>`;

export function worldPanel(app) {
    const { env, items, base } = app.doc;
    const fields = [
        ['sun', 'Sun strength', 0, 3, 0.05, '×'],
        ['azimuth', 'Sun direction', 0, 360, 1, '°'],
        ['ambient', 'Ambient light', 0, 3, 0.05, '×'],
        ['fog', 'Fog density', 0, 100, 1, '%'],
    ];
    const floor = items.find((o) => o.type === 'ground');
    $('properties').innerHTML =
        section(
            heading('Clock3', 'Time of day', button('resetEnv', 'RotateCcw', 'Reset environment')) +
                '<div class="skycard" id="sky"></div><input id="time" type="range" aria-label="Time of day" min="0" max="24" step="0.08333333333" value="' +
                env.hour +
                '"><div class="skyTimes"><span>00:00</span><span>12:00</span><span>24:00</span></div><div class="preset">' +
                presets
                    .map(([name, h, g]) => `<button data-hour="${h}">${icon(g)}${name}</button>`)
                    .join('') +
                '</div>'
        ) +
        section(
            heading('Sun', 'Lighting') +
                fields
                    .slice(0, 3)
                    .map(([key, label, ...args]) => slider(key, label, env[key], ...args))
                    .join('') +
                '<button id="point" class="mutedButton">' +
                icon('Plus') +
                ' Add point light</button>'
        ) +
        section(heading('CloudFog', 'Atmosphere') + slider('fog', 'Fog density', env.fog, 0, 100, 1, '%')) +
        section(
            heading('Mountain', 'Map') +
                '<label>Base<span>' +
                esc(games[base] || 'Custom park') +
                '</span></label>' +
                (floor
                    ? `<button id="floor" class="mutedButton">${icon('Grid3x3')} Ground · ${floor.width} × ${floor.depth} m</button>`
                    : '') +
                (base
                    ? '<button id="capture" class="mutedButton">' +
                      icon('BoxSelect') +
                      ' Capture map asset</button>'
                    : '') +
                '<button id="mark" class="mutedButton">' +
                icon('Flag') +
                ' Place skater start</button>'
        );
    const chart = () => {
        $('sky').innerHTML = timeChart(env);
        $('time').style.setProperty('--filled', (env.hour / 24) * 100 + '%');
        const active = env.hour < 5 || env.hour >= 19 ? 22 : env.hour < 9 ? 6.5 : env.hour < 16 ? 12 : 17.5;
        for (const b of document.querySelectorAll('[data-hour]'))
            b.classList.toggle('active', +b.dataset.hour === active);
    };
    chart();
    for (const [key, , , , , unit] of [...fields, ['hour']]) {
        const input = $(key === 'hour' ? 'time' : key);
        input.oninput = () => {
            app.begin();
            env[key] = key === 'hour' ? Math.round(+input.value * 12) / 12 : +input.value;
            input.style.setProperty('--filled', (100 * env[key]) / +input.max + '%');
            if (key === 'hour') chart();
            else $(key + 'Out').textContent = round(env[key]) + unit;
            app.view.light(env);
        };
        input.onchange = () => app.finish(false);
    }
    for (const b of document.querySelectorAll('[data-hour]'))
        b.onclick = () => app.edit(() => (env.hour = +b.dataset.hour));
    $('resetEnv').onclick = () => app.edit(() => (app.doc.env = { ...skyDefaults }));
    $('point').onclick = () => app.add('light');
    $('mark').onclick = () => app.placement('start');
    if (base) $('capture').onclick = () => app.captureBox();
    if (floor) $('floor').onclick = () => app.select([floor.key]);
}

export function transformFields(app) {
    const o = app.selection()[0];
    if (!o) return;
    for (const input of $('properties').querySelectorAll('[data-axis-key]'))
        input.value = round(o[input.dataset.axisKey][input.dataset.index]);
}
export function inspector(app) {
    const selected = app.selection(),
        o = selected[0],
        root = $('properties');
    if (!o) {
        root.innerHTML =
            '<div class="empty">' +
            icon('MousePointer2') +
            'Select an object in the viewport or Scene to edit its properties.</div>';
        return;
    }
    const multi = selected.length > 1,
        ground = o.type === 'ground',
        parent = ownerOf(app.doc, o),
        locked = selected.some((i) => lockedObject(app.doc, i));
    const d = app.kit.defs.get(o.type);
    const title = multi ? selected.length + ' objects' : parent ? 'GLB mesh' : d?.name || 'Imported model';
    const actions =
        button('frame', 'Focus', 'Frame selection') +
        (!ground ? button('lock', locked ? 'Lock' : 'LockOpen', locked ? 'Unlock' : 'Lock') : '');
    root.innerHTML = section(
        heading('Box', title, actions) +
            (!multi
                ? `<input class="name" id="rename" aria-label="Object name" maxlength="75" value="${esc(o.name)}">`
                : '') +
            (!ground
                ? `<div class="actions"><button id="duplicate" ${locked ? 'disabled' : ''}>${icon('Copy')} Duplicate</button><button id="delete" class="icon warning" title="Delete selection" ${locked ? 'disabled' : ''}>${icon('Trash2')}</button></div>`
                : '') +
            (multi ? '<small>Use the viewport handles to transform the selection.</small>' : '')
    );
    $('frame').onclick = () => app.view.focus();
    if (!ground) {
        $('lock').onclick = () => app.edit(() => selected.forEach((i) => (i.locked = !locked)));
        $('duplicate').onclick = () => app.duplicate();
        $('delete').onclick = () => app.remove();
    }
    if (multi) {
        if (selected.every((i) => i.mesh)) {
            root.insertAdjacentHTML(
                'beforeend',
                section(
                    heading('BoxSelect', 'Skating') +
                        check(
                            'bulkSolid',
                            'Collision & grinds',
                            selected.every((i) => i.solid)
                        )
                )
            );
            const toggle = $('bulkSolid');
            toggle.indeterminate = selected.some((i) => i.solid) && !toggle.checked;
            toggle.disabled = locked;
            toggle.onchange = () =>
                app.edit(() => {
                    for (const i of selected) {
                        i.solid = toggle.checked;
                        if (!i.solid) i.collisionOnly = false;
                    }
                });
        }
        return;
    }
    $('rename').onchange = (e) => app.edit(() => (o.name = e.target.value.trim() || o.name));
    const more = (html) => root.insertAdjacentHTML('beforeend', section(html));
    if (parent) {
        more(
            '<small>Local to the imported file</small><button class="mutedButton" id="fileParent">' +
                icon('ChevronLeft') +
                esc(parent.name) +
                '</button>'
        );
        $('fileParent').onclick = () => app.select([parent.key]);
        if (parent.locked) $('lock').disabled = true;
    }
    if (!ground) {
        more(
            heading('Move3d', 'Transform', button('resetTr', 'RotateCcw', 'Reset rotation and scale')) +
                [
                    ['p', 'Position (m)', 0.1],
                    ['r', 'Rotation (°)', 5],
                    ['s', 'Scale', 0.1],
                ]
                    .map(
                        ([k, name, step]) =>
                            `<div class="field"><small>${name}</small><div class="axisFields">${o[k]
                                .map(
                                    (val, i) =>
                                        `<label>${'XYZ'[i]}<input data-axis-key="${k}" data-index="${i}" type="number" aria-label="${name} ${'XYZ'[i]}" step="${step}" value="${round(val)}" ${locked ? 'disabled' : ''}></label>`
                                )
                                .join('')}</div></div>`
                    )
                    .join('')
        );
        $('resetTr').disabled = locked;
        $('resetTr').onclick = () =>
            app.edit(() => {
                o.r = [0, 0, 0];
                o.s = [1, 1, 1];
            });
        for (const input of root.querySelectorAll('[data-axis-key]'))
            input.onchange = () => {
                const k = input.dataset.axisKey;
                if (!Number.isFinite(input.valueAsNumber)) return transformFields(app);
                const max = { p: 1999, r: 36000, s: 500 }[k];
                app.edit(
                    () => (o[k][input.dataset.index] = clamp(+input.value, k === 's' ? 0.01 : -max, max))
                );
            };
    }
    if (!parent && o.type.startsWith('import_')) {
        const file = app.doc.files.find((f) => f.id === o.type);
        more(
            heading('Import', 'Source model') +
                '<small>' +
                esc(file.name) +
                '</small><button id="replaceModel" class="mutedButton">' +
                icon('Import') +
                ' Update all copies…</button><small>Choose a new GLB or OBJ. Copies keep their transforms and collision settings.</small>'
        );
        if (o.children) {
            more(
                '<button class="mutedButton" id="fileMeshes">' +
                    icon('Box') +
                    ' Show ' +
                    o.children.length +
                    ' meshes in Scene</button>'
            );
            $('fileMeshes').onclick = () => {
                app.browser.collapsed.delete(o.key);
                app.browser.tab(false);
            };
        }
        $('replaceModel').onclick = () => app.replaceModel(o.type);
    }
    const params = (d?.params || [])
        .map(([name, min, max, step, , unit], i) =>
            numeric(i, name + (unit ? ' (' + unit + ')' : ''), o.values[i], min, max, step)
        )
        .join('');
    if (params || o.text !== undefined)
        more(
            heading('SlidersHorizontal', 'Shape') +
                params +
                (o.text !== undefined
                    ? '<input id="letters" aria-label="Sign text" maxlength="44" value="' + esc(o.text) + '">'
                    : '')
        );
    if (ground)
        more(
            heading('Grid3x3', 'Dimensions') +
                numeric('width', 'Length (m)', o.width, 2, 2000, 1) +
                numeric('depth', 'Width (m)', o.depth, 2, 2000, 1)
        );
    if (o.capture) {
        more(
            heading('BoxSelect', 'Capture map asset') +
                '<small>Move and scale this box around a feature. Name it above. Studio saves fully enclosed faces, contacts, lights and grind lines from the base map. The bottom centre is the insertion point.</small><button id="captureAsset" class="accent">Save to library</button>'
        );
        $('captureAsset').onclick = () => app.captureAsset(o);
    } else if (o.type === 'start') {
        more(
            heading('Flag', 'Skater start') +
                '<small>The arrow points in the direction of travel. Rotate around Z to aim.</small>' +
                (app.doc.start === o.key
                    ? '<small>Default start</small>'
                    : '<button class="mutedButton" id="useStart">Make default start</button>')
        );
        if ($('useStart')) $('useStart').onclick = () => app.edit(() => (app.doc.start = o.key));
    } else if (o.type === 'light') {
        more(
            heading('Lightbulb', 'Point light') +
                '<label>Color<input type="color" id="tint" value="' +
                o.tint +
                '"></label>' +
                numeric('power', 'Power', o.power, 0, 5000, 1) +
                numeric('radius', 'Radius (m)', o.radius, 0.1, 200)
        );
    } else {
        if (o.type === 'edge')
            more(
                heading('Route', 'Grind line') +
                    '<select id="kind" aria-label="Edge type">' +
                    ['Rail', 'Ledge', 'Coping'].map((n, i) => option(i, n, i === o.kind)).join('') +
                    '</select>' +
                    numeric('length', 'Length (m)', o.length, 0.05, 500) +
                    numeric('radius', 'Radius (m)', o.radius, 0.002, 0.25, 0.005)
            );
        else
            more(
                heading('Palette', 'Appearance') +
                    '<select id="material" aria-label="Material">' +
                    option('', 'Original materials', !o.material) +
                    Object.keys(app.kit.materials)
                        .sort()
                        .map((n) => option(n, n.replaceAll('_', ' '), o.material === n))
                        .join('') +
                    '</select><label>Tint<input type="color" id="tint" value="' +
                    o.tint +
                    '"></label>' +
                    (parent && !o.material && !parent.material
                        ? '<label for="alphaMode">Transparency</label><select id="alphaMode">' +
                          [
                              ['source', 'From GLB'],
                              ['mask', 'Alpha cutout'],
                              ['blend', 'Alpha blend'],
                              ['opaque', 'Opaque'],
                          ]
                              .map(([k, v]) => option(k, v, k === (o.alphaMode ?? 'source')))
                              .join('') +
                          '</select>'
                        : '')
            );
        const entry = app.entries.find((e) => e.o === o);
        const model = entry?.model;
        more(
            heading('BoxSelect', 'Skating') +
                check('solid', 'Collision & grinds', o.solid) +
                '<select id="surface" aria-label="Skating surface">' +
                option(-1, 'Original surface', o.surface === -1) +
                surfaces.map((name, i) => option(i, name, i === o.surface)).join('') +
                '</select>' +
                (o.type.startsWith('import_') || o.type === 'cube' || o.type === 'cylinder'
                    ? check('collisionOnly', 'Collision only', !!o.collisionOnly)
                    : '') +
                (model?.authored && o.type !== 'edge'
                    ? check('meshCollision', 'Use visible mesh for collision', !!o.meshCollision)
                    : '') +
                (model?.edges.length ? '<small>' + model.edges.length + ' grind segments</small>' : '') +
                (parent
                    ? '<label for="meshGrinds">Grind lines</label><select id="meshGrinds">' +
                      [
                          ['auto', 'Automatic'],
                          ['rail', 'Rail along centre'],
                          ['ledge', 'Ledge edges'],
                          ['coping', 'Coping along centre'],
                          ['off', 'Off'],
                      ]
                          .map(([value, label]) => option(value, label, value === (o.grinds ?? 'auto')))
                          .join('') +
                      '</select><small>' +
                      model.parts
                          .reduce(
                              (n, { g }) =>
                                  n + (g.index?.array.length ?? g.attributes.position.array.length / 3) / 3,
                              0
                          )
                          .toLocaleString('en-US') +
                      ' triangles · ' +
                      (o.solid && parent.solid
                          ? entry.edges.length + ' grind segments'
                          : 'Collision off' + (!parent.solid ? ' on parent' : '')) +
                      '</small><small>Ollie onto a mint line to grind. For a custom path, switch lines off and press G to draw.</small>'
                    : o.children
                      ? '<small>These settings apply to the whole file. Select a mesh in Scene to edit individual surfaces and grind lines.</small>'
                      : o.type.startsWith('import_')
                        ? '<small>Use G to draw grind lines along the tops of rails and ledges.</small>'
                        : '')
        );
    }
    for (const input of root.querySelectorAll('[data-number]'))
        input.onchange = () => {
            const k = input.dataset.number,
                value = clamp(input.valueAsNumber, +input.min, +input.max);
            if (!Number.isFinite(value)) return inspector(app);
            app.edit(() => {
                if (Number.isInteger(+k)) {
                    const [, lo, hi, step] = d.params[k];
                    o.values[k] = round(clamp(lo + Math.round((value - lo) / step) * step, lo, hi));
                } else o[k] = value;
            });
        };
    for (const [id, key, convert] of [
        ['tint', 'tint', String],
        ['material', 'material', String],
        ['letters', 'text', String],
        ['surface', 'surface', Number],
        ['kind', 'kind', Number],
        ['meshGrinds', 'grinds', String],
        ['alphaMode', 'alphaMode', String],
    ]) {
        if ($(id)) $(id).onchange = (e) => app.edit(() => (o[key] = convert(e.target.value)));
    }
    if ($('collisionOnly'))
        $('collisionOnly').onchange = (e) =>
            app.edit(() => {
                o.collisionOnly = e.target.checked;
                if (o.collisionOnly) o.solid = true;
            });
    if ($('meshCollision'))
        $('meshCollision').onchange = (e) => app.edit(() => (o.meshCollision = e.target.checked));
    if ($('solid'))
        $('solid').onchange = (e) =>
            app.edit(() => {
                o.solid = e.target.checked;
                if (!o.solid) o.collisionOnly = false;
            });
    if (locked && !ground)
        for (const el of root.querySelectorAll(
            'input,select,button:not(#frame,#lock,#fileParent,#fileMeshes)'
        ))
            el.disabled = true;
}

export class Browser {
    constructor(app) {
        this.app = app;
        this.thumbs = new Map();
        this.collapsed = new Set();
        this.favorites = new Set();
        try {
            this.favorites = new Set(JSON.parse(localStorage.getItem('hesh.stars') || '[]'));
        } catch {}
        this.library = true;
        this.observer = new IntersectionObserver(
            (entries) => {
                for (const e of entries)
                    if (e.isIntersecting) {
                        this.observer.unobserve(e.target);
                        this.queue.push(e.target);
                    }
                this.next();
            },
            { root: $('library'), rootMargin: '160px' }
        );
        $('sceneTab').onclick = () => this.tab(false);
        $('assetsTab').onclick = () => this.tab(true);
        $('search').oninput = $('group').onchange = () => this.render();
        $('stars').onclick = () => {
            $('stars').classList.toggle('active');
            this.render();
        };
    }
    tab(library) {
        this.library = library;
        $('search').value = '';
        $('search').placeholder = library ? 'Search assets' : 'Find an object';
        $('filters').hidden = !library;
        $('sceneTab').classList.toggle('active', !library);
        $('assetsTab').classList.toggle('active', library);
        this.render();
    }
    refresh() {
        const { kit, doc } = this.app;
        this.defs = new Map([...kit.defs, ...imports(doc).map((d) => [d.id, d])]);
        const value = $('group').value;
        const groups = [...new Set([...this.defs.values()].map((d) => d.group))];
        $('group').innerHTML =
            option('', 'All assets · ' + this.defs.size) +
            groups.map((g) => option(g, g, g === value)).join('');
        this.render();
    }
    async next() {
        if (this.busy) return;
        this.busy = true;
        while (this.queue.length) {
            const img = this.queue.shift();
            if (!img.isConnected) continue;
            const id = img.dataset.id;
            try {
                if (!this.thumbs.has(id))
                    this.thumbs.set(id, await this.app.view.thumbnail(this.defs.get(id)));
                img.src = this.thumbs.get(id);
            } catch (e) {
                console.warn(e);
            }
            await new Promise((r) => requestAnimationFrame(r));
        }
        this.busy = false;
    }
    render(preserve = false, reveal) {
        const root = $('library'),
            scroll = root.scrollTop;
        const q = $('search').value.trim().toLowerCase(),
            group = $('group').value;
        root.classList.toggle('cards', this.library);
        root.onscroll = null;
        root.replaceChildren();
        this.observer.disconnect();
        this.queue = [];
        if (this.library) {
            const ids = new Set([...important, ...this.defs.keys()]);
            for (const id of ids) {
                const d = this.defs.get(id);
                if (
                    !d ||
                    (group && d.group !== group) ||
                    ![d.name, d.id, d.group, d.hint].join(' ').toLowerCase().includes(q)
                )
                    continue;
                if ($('stars').classList.contains('active') && !this.favorites.has(id)) continue;
                const el = document.createElement('div');
                el.className = 'asset';
                el.innerHTML = `<button class="tile" draggable="true" title="${esc(d.hint || d.name)}" data-part="${id}"><img alt="" data-id="${id}"><span>${esc(d.name)}</span></button>
                <button class="star ${this.favorites.has(id) ? 'active' : ''}" title="Favorite ${esc(d.name)}">${icon('Star')}</button>`;
                const tile = el.firstElementChild;
                tile.onclick = () => this.app.add(id);
                tile.ondragstart = (e) => {
                    e.dataTransfer.setData('text/hesh', id);
                    e.dataTransfer.effectAllowed = 'copy';
                };
                el.lastElementChild.onclick = () => {
                    if (!this.favorites.delete(id)) this.favorites.add(id);
                    try {
                        localStorage.setItem('hesh.stars', JSON.stringify([...this.favorites]));
                    } catch {}
                    this.render(true);
                };
                root.append(el);
                const img = tile.firstElementChild;
                if (this.thumbs.has(id)) img.src = this.thumbs.get(id);
                else this.observer.observe(img);
            }
        } else {
            const isOpen = (o) => !!o.children && (!!q || !this.collapsed.has(o.key));
            const row = (o, parent) => {
                const el = document.createElement('div');
                const folder = !!o.children;
                const open = isOpen(o);
                el.className =
                    'sceneRow' +
                    (parent ? ' meshRow' : '') +
                    (this.app.keys.has(o.key) ? ' active' : '') +
                    (o.hidden || parent?.hidden ? ' off' : '');
                el.dataset.key = o.key;
                const image =
                    { start: 'Flag', light: 'Lightbulb', edge: 'Route', ground: 'Grid3x3' }[o.type] || 'Box';
                el.innerHTML =
                    (folder
                        ? '<button class="icon expand" aria-label="Toggle meshes" aria-expanded="' +
                          open +
                          '">' +
                          icon(open ? 'ChevronDown' : 'ChevronRight') +
                          '</button>'
                        : '') +
                    '<button class="item">' +
                    icon(image) +
                    '<span>' +
                    esc(o.name) +
                    '</span>' +
                    (folder ? '<small>' + o.children.length + '</small>' : '') +
                    '</button>' +
                    '<button class="icon lock" title="Lock or unlock">' +
                    icon(o.locked || parent?.locked ? 'Lock' : 'LockOpen') +
                    '</button>' +
                    '<button class="icon eye" title="Show or hide">' +
                    icon(o.hidden || parent?.hidden ? 'EyeOff' : 'Eye') +
                    '</button>';
                const item = el.querySelector('.item');
                item.title = o.name;
                item.onclick = (e) => this.app.pick(o, e.shiftKey || e.ctrlKey || e.metaKey);
                item.ondblclick = () => this.app.view.focus();
                if (folder) {
                    el.querySelector('.expand').disabled = !!q;
                    el.querySelector('.expand').onclick = () => {
                        if (open) this.collapsed.add(o.key);
                        else this.collapsed.delete(o.key);
                        this.render(true);
                    };
                }
                el.querySelector('.lock').disabled = o.type === 'ground' || !!parent?.locked;
                el.querySelector('.lock').onclick = () => this.app.edit(() => (o.locked = !o.locked));
                el.querySelector('.eye').disabled = !!parent?.hidden;
                el.querySelector('.eye').onclick = () => this.app.edit(() => (o.hidden = !o.hidden));
                return el;
            };
            const rows = [];
            const matches = (o) => o.name.toLowerCase().includes(q);
            for (const o of this.app.doc.items.slice().reverse()) {
                const all = matches(o);
                if (!all && !o.children?.some(matches)) continue;
                rows.push([o]);
                if (isOpen(o))
                    for (const child of o.children) if (all || matches(child)) rows.push([child, o]);
            }
            // Rebuilding thousands of buttons on every selection makes big
            // Blender scenes sluggish. Keep a small window around the scroll position.
            if (rows.length > 200) {
                const list = document.createElement('div'),
                    height = 38;
                list.style.height = rows.length * height + 'px';
                root.append(list);
                const index = reveal ? rows.findIndex(([o]) => o.key === reveal) : -1;
                root.scrollTop = preserve ? scroll : 0;
                if (
                    index >= 0 &&
                    (index * height < root.scrollTop ||
                        (index + 1) * height > root.scrollTop + root.clientHeight)
                )
                    root.scrollTop = index * height - root.clientHeight / 2;
                let previous = -1;
                root.onscroll = () => {
                    const first = Math.max(0, Math.floor(root.scrollTop / height / 16) * 16 - 16);
                    if (previous === first) return;
                    previous = first;
                    list.style.paddingTop = first * height + 'px';
                    const count = Math.max(80, Math.ceil(root.clientHeight / height) + 48);
                    list.replaceChildren(...rows.slice(first, first + count).map((args) => row(...args)));
                };
                root.onscroll();
                return;
            }
            root.append(...rows.map((args) => row(...args)));
        }
        if (!root.children.length)
            root.innerHTML =
                '<div class="empty">' +
                icon('Search') +
                'No matches. Try another category or search term.</div>';
        root.scrollTop = preserve ? scroll : 0;
    }
}
