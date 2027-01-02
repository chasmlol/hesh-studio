import './style.css';
import { bindSettings } from './settings.js';
import { desktop, watchProjects } from './desktop.js';
import { addClip, capture } from './capture.js';
import { defaults, loadKit, games, rad } from './kit.js';
import { read } from './levels.js';
import { importModel } from './import.js';
import { project, assemble, prepare, validate, loadSource } from './project.js';
import { sceneObjects, ownerOf, lockedObject, setChildren } from './groups.js';
import { budget, compile } from './compiler.js';
import { exportProject, exportMap, openProject, saveProject, restore, listProjects } from './files.js';
import { Viewport } from './viewport.js';
import { importPicture, isImage, pairPictures, turned, turnOf } from './decals.js';
import { nearGrind, pathFrom, riders } from './paths.js';
import { V, angles, transform } from './math.js';
import { worldMatrix } from './groups.js';
import { Browser, mapsText, worldPanel, inspector, transformFields } from './panels.js';
import { $, icon, action, option, modal, dismiss, esc, mount, showError, toast, waitFrame } from './ui.js';

const clone = structuredClone;
const hideMobile = () => document.querySelectorAll('aside').forEach((el) => el.classList.remove('open'));
const loading = (text) => {
    $('progress').textContent = text;
    $('loading').hidden = !text;
};
const saveLabel = (glyph, text) => ($('saved').innerHTML = icon(glyph) + text);
const identity = () => crypto.randomUUID();

class Studio {
    keys = new Set();
    files = new Map();
    history = [];
    future = [];
    world = true;
    serial = Promise.resolve();
    version = 0;
    constructor(kit) {
        this.kit = kit;
        this.view = new Viewport($('canvas'), kit, {
            error: showError,
            lighting: (done, error) => {
                const text = error
                    ? 'Lighting failed'
                    : done == null
                      ? 'Play ready'
                      : 'Baking light ' + Math.round(done * 100) + '%';
                if (this.ride) $('engine').textContent = text;
            },
            placing: () => !!this.place,
            keep: (id) => this.doc.files.some((f) => f.id === id) || id === this.doc.base,
            begin: () => this.begin(),
            moving: () => transformFields(this),
            turn: (way) => this.turnDecals(way),
            finish: () => queueMicrotask(() => this.finish()),
            pick: (o, multi, p, normal, at) => this.pick(o?.type === 'ground' ? undefined : o, multi, p, at),
            hover: (x, y) => this.hover(x, y),
            enter: () => this.finishPath(),
            point: ({ i }) => this.choosePoint(i),
            snapPoint: (rider, p) => this.snapPoint(rider, p),
        });
        this.browser = new Browser(this);
        this.bind();
    }
    async task(text, work) {
        if (this.busy) return;
        this.view.stopFlight();
        this.busy = true;
        dismiss();
        loading(text);
        try {
            await waitFrame();
            await work();
        } catch (e) {
            showError(e);
        } finally {
            this.busy = false;
            loading('');
        }
    }
    async open(doc, files = new Map()) {
        validate(doc, this.kit);
        await prepare(this.kit, doc, files);
        const entries = assemble(doc, this.kit);
        this.doc = doc;
        this.files = files;
        this.world = true;
        $('group').value = '';
        $('stars').classList.remove('active');
        this.keys.clear();
        this.history = [];
        this.future = [];
        this.before = null;
        this.placement(null);
        this.browser.refresh();
        this.browser.tab(true);
        this.view.relight.forget();
        this.refresh(entries);
        this.view.recycle();
        await this.view.flush();
        const s = doc.items.find((o) => o.key === doc.start);
        this.view.home(doc.base && s ? s.p : [0, 0, 0.5], doc.base ? 0.46 : 1);
        this.save();
    }
    async create(preset, title) {
        if (Object.hasOwn(games, preset)) await loadSource(this.kit, preset);
        return this.open(project(this.kit, preset, title));
    }
    async init() {
        loading('Starting Hesh renderer…');
        this.warmup();
        const engine = await this.ready;
        this.view.connect(engine);
        let id;
        try {
            id = localStorage.getItem('hesh.last');
        } catch {}
        if (id)
            try {
                const { doc, files } = await restore(id);
                await this.open(doc, files);
            } catch (e) {
                console.warn(e);
                toast('Could not restore the last project. Opening an example.');
            }
        if (!this.doc) await this.create('yard', 'Switchyard');
        loading('');
        this.ride = engine;
        bindSettings(this);
        $('engine').textContent = 'Play ready';
    }
    save() {
        const version = ++this.version;
        const doc = clone(this.doc),
            files = this.files;
        saveLabel('CloudCheck', 'Saving…');
        this.serial = this.serial
            .then(() => saveProject(doc, files))
            .then(() => {
                if (version === this.version) saveLabel('CloudCheck', 'Saved locally');
                return true;
            })
            .catch((error) => {
                console.error(error);
                saveLabel('CloudOff', 'Unsaved');
                toast('Local save failed. Press Ctrl S to save a backup.');
                return false;
            });
        return this.serial;
    }
    begin() {
        if (!this.before) this.before = clone(this.doc);
    }
    finish(redraw = true) {
        if (!this.before) return;
        const last = this.before;
        this.before = null;
        if (JSON.stringify(last) === JSON.stringify(this.doc)) return;
        try {
            validate(this.doc, this.kit);
            if (redraw) this.refresh();
        } catch (e) {
            this.doc = last;
            this.refresh();
            showError(e);
            return;
        }
        this.history.push(last);
        if (this.history.length > 80) this.history.shift();
        this.future = [];
        this.buttons();
        this.save();
    }
    edit(change) {
        this.begin();
        change();
        this.finish();
    }
    undo(redo = false) {
        const from = redo ? this.future : this.history;
        if (!from.length || this.view.drag) return;
        (redo ? this.history : this.future).push(this.doc);
        this.doc = from.pop();
        this.before = null;
        this.browser.refresh();
        this.refresh();
        this.save();
    }
    buttons() {
        $('undo').disabled = !this.history.length;
        $('redo').disabled = !this.future.length;
    }
    refresh(entries = assemble(this.doc, this.kit)) {
        this.entries = entries;
        this.view.show(entries, this.doc.env);
        const count = sceneObjects(this.doc).length;
        $('count').textContent = count;
        $('title').textContent = this.doc.title;
        document.title = this.doc.title + ' · Hesh Studio';
        const { faces, contacts, edges, vertices } = budget(entries);
        $('stats').textContent =
            count +
            ' objects　' +
            Math.round(faces).toLocaleString('en-GB') +
            ' tris　' +
            contacts.toLocaleString('en-GB') +
            ' collision faces';
        $('stats').title =
            vertices.toLocaleString() + ' vertices · ' + edges.toLocaleString() + ' grind segments';
        this.select(
            this.selection().map((o) => o.key),
            this.world
        );
        this.buttons();
    }
    selection() {
        return sceneObjects(this.doc).filter((o) => this.keys.has(o.key));
    }
    select(keys, world = false) {
        this.view.point = undefined;
        this.keys = new Set(keys);
        for (const root of this.doc.items)
            if (root.children && this.keys.has(root.key)) {
                for (const child of root.children) this.keys.delete(child.key);
            }
        this.world = world;
        this.view.select(this.keys);
        this.panel();
        if (!this.browser.library) {
            const child = this.selection().find((o) => o.mesh);
            if (child) this.browser.collapsed.delete(ownerOf(this.doc, child)?.key);
            this.browser.render(true, child?.key);
            if (child) $('library').querySelector('.meshRow.active')?.scrollIntoView({ block: 'nearest' });
        }
    }
    panel() {
        $('world').classList.toggle('active', this.world);
        $('inspector').classList.toggle('active', !this.world);
        if (this.world) worldPanel(this);
        else inspector(this);
    }
    choosePoint(i) {
        this.view.point = i;
        this.view.redraw(false);
        this.panel();
    }
    // Grind lines anywhere on the map, for paths that go over a rail.
    grindLines() {
        if (this.grinds?.entries !== this.entries) {
            const lines = [];
            for (const { o, parent, model, edges, effective } of this.entries) {
                const { solid, hidden } = effective ?? o;
                const list = edges ?? model.edges;
                if (!solid || hidden || !list?.length) continue;
                const m = worldMatrix(o, parent);
                for (const e of list)
                    lines.push({
                        a: new V().fromArray(e).apply(m),
                        b: new V().fromArray(e, 3).apply(m),
                        kind: e[13],
                    });
            }
            this.grinds = { entries: this.entries, lines };
        }
        return this.grinds.lines;
    }
    snapPoint(rider, point) {
        return (rider === 'skater' && nearGrind(this.grindLines(), point)) || { point, action: 0 };
    }
    hover(x, y) {
        if (this.place === 'decal') {
            const { size, spin, source, def, image } = this.brush;
            const { o, point, matrix } = this.view.stamp(x, y, spin);
            const s = (def.size ?? source.size).map((v) => v * size);
            this.view.ghost = o ? { matrix, point, size: s, image } : null;
            this.brush.at = [x, y];
            this.view.redraw(false);
        }
        if (this.view.sketch) {
            const { rider, points, fixed } = this.view.sketch;
            const spot = this.snapPoint(rider, this.view.pick(x, y, true).point);
            points.splice(fixed, 1, [...spot.point.toArray(), spot.action]);
            this.view.redraw(false);
        }
    }
    async stampMode(id) {
        try {
            if (!this.kit.loaded.has(id)) await loadSource(this.kit, id);
        } catch (e) {
            return showError(e);
        }
        const source = this.kit.loaded.get(id),
            def = this.browser.defs.get(id);
        this.placement('decal');
        const brush = { id, def, source, size: 1, spin: 0 };
        this.brush = brush;
        brush.image = await createImageBitmap(source.color);
    }
    addPathPoint(p, at) {
        const sketch = this.view.sketch,
            { points, rider } = sketch;
        // Clicking the first point again closes the loop.
        const first = sketch.fixed > 2 && this.view.camera.project(new V(...points[0]));
        if (first && Math.hypot(first.x - at[0], first.y - at[1]) < 12) return this.finishPath(true);
        const spot = this.snapPoint(rider, p),
            last = points[sketch.fixed - 1];
        if (
            last &&
            spot.point
                .clone()
                .sub(new V(...last))
                .length() < 0.3
        )
            return;
        points.splice(sketch.fixed, 1, [...spot.point.toArray(), spot.action]);
        sketch.fixed++;
        this.view.redraw(false);
    }
    finishPath(loop = false) {
        const sketch = this.view.sketch;
        if (!sketch) return;
        const points = sketch.points.slice(0, sketch.fixed);
        if (points.length < 2) return toast('A path needs at least two points.');
        this.placement(null);
        const o = { ...defaults(this.kit.defs.get('path')), ...pathFrom(sketch.rider, points, loop) };
        if (sketch.rider === 'ped') o.count = 2;
        this.insert([o]);
    }
    pick(o, multi, p, at) {
        if (p && this.place) {
            if (this.place === 'decal') {
                const { id, size, spin } = this.brush;
                const hit = this.view.stamp(...at, spin);
                if (!hit.o) return toast('Click a wall, a floor or an object.');
                return this.stick(id, hit, size);
            }
            if (this.place === 'path') return this.addPathPoint(p, at);
            if (this.place === 'start') {
                this.placement(null);
                this.add('start', p);
            } else if (!this.first) {
                this.first = p;
                $('tip').textContent = 'Click the other end of the grind · Esc cancels';
            } else {
                const delta = p.clone().sub(this.first),
                    length = delta.length();
                if (length < 0.05) return toast('Choose a grind line at least 5 cm long.');
                const center = p.clone().lerp(this.first, 0.5);
                const yaw = Math.atan2(delta.y, delta.x) / rad,
                    pitch = -Math.asin(delta.z / length) / rad;
                this.placement(null);
                this.add('edge', center, { length, r: [0, pitch, yaw] });
            }
            return;
        }
        if (o?.key === 'base') o = null;
        if (!o) return this.select([], true);
        const keys = multi ? new Set(this.keys) : new Set();
        if (!keys.delete(o.key)) {
            if (o.mesh) keys.delete(ownerOf(this.doc, o)?.key);
            keys.add(o.key);
        }
        if (this.keys.size !== 1 || !this.keys.has(o.key)) $('properties').scrollTop = 0;
        this.select(keys);
    }
    placement(type, rider = 'skater') {
        this.place = type;
        this.first = null;
        $('view').classList.toggle('placing', !!type);
        $('draw').classList.toggle('active', type === 'edge');
        $('spawn').classList.toggle('active', type === 'start');
        $('path').classList.toggle('active', type === 'path');
        $('tip').hidden = !type;
        this.view.ghost = null;
        this.view.sketch = type === 'path' ? { rider, points: [], fixed: 0 } : null;
        this.view.redraw(false);
        if (type) {
            this.select([], true);
            $('tip').textContent =
                {
                    start: 'Click a surface to add a start',
                    edge: 'Click the first end of the grind',
                    decal: 'Click to stick it down · Shift + scroll or , . to rotate · [ ] for size',
                    path:
                        riders[rider].name +
                        ': click along the ground' +
                        (rider === 'skater' ? ' and on rails' : '') +
                        ' · Enter ends it · first point closes a loop · Backspace undoes',
                }[type] + (type === 'decal' ? ' · Esc stops' : ' · Esc cancels');
        }
    }
    async add(id, point, extra = {}) {
        if (this.busy) return;
        hideMobile();
        const def = this.browser.defs.get(id);
        if (!def) return;
        if (id.startsWith('path')) return this.placement('path', id === 'path_ped' ? 'ped' : 'skater');
        if (def.size) return this.stampMode(id);
        if (id === 'ground' && this.doc.items.some((i) => i.type === 'ground')) {
            this.select([this.doc.items.find((o) => o.type === 'ground').key]);
            return;
        }
        if ((id.startsWith('prop_') || id.startsWith('clip_')) && !this.kit.loaded.has(id)) {
            try {
                await loadSource(this.kit, id);
            } catch (e) {
                return showError(e);
            }
        }
        const o = defaults(def);
        if (id.startsWith('clip_')) o.clip = clone(def);
        if (id !== 'ground') {
            const pos = (point || this.view.camera.target).clone();
            if (!point && !this.doc.base) pos.z = 0;
            if (id === 'light') pos.z += 3.5;
            if (id === 'edge' && !point) pos.z += 0.4;
            if (def.flags & 256) pos.z += 0.005;
            o.p = pos.toArray();
        }
        Object.assign(o, extra);
        this.insert([o]);
    }
    stick(id, { point, matrix }, scale = 1) {
        const o = defaults(this.browser.defs.get(id));
        o.p = point.toArray();
        o.r = angles(matrix);
        o.s = [o.s[0] * scale, o.s[1] * scale, o.s[2]];
        // Stay in stamping mode, so the next click adds another one.
        this.edit(() => this.doc.items.push(o));
    }
    async dropDecal(id, at) {
        try {
            if (!this.kit.loaded.has(id)) await loadSource(this.kit, id);
            const hit = this.view.stamp(...at);
            if (!hit.o) return toast('Drop it on a wall, a floor or an object.');
            this.placement(null);
            this.stick(id, hit);
            this.select([this.doc.items.at(-1).key]);
        } catch (e) {
            showError(e);
        }
    }
    captureBox() {
        const pos = this.view.camera.target.clone();
        this.add('cube', pos, {
            capture: true,
            solid: false,
            s: [2, 2, 3],
            name: 'Map selection',
            tint: '#ff7027',
        });
    }
    captureAsset(o) {
        const recipe = {
            id: 'clip_' + identity(),
            name: o.name,
            source: this.doc.base,
            p: [...o.p],
            r: [...o.r],
            s: [...o.s],
        };
        try {
            const asset = capture(this.kit.loaded.get(recipe.source), recipe);
            const saved = addClip(this.kit, recipe);
            this.kit.loaded.set(saved.id, asset);
            const all = [...this.kit.defs.values()].filter((d) => d.group === 'Captured');
            localStorage.setItem('hesh.clips', JSON.stringify(all));
            this.browser.refresh();
            this.browser.tab(true);
            $('stars').classList.remove('active');
            $('group').value = 'Captured';
            this.browser.render();
            this.remove();
            toast('Saved in Captured. Drag this asset into any project.');
        } catch (e) {
            showError(e);
        }
    }
    insert(items) {
        this.placement(null);
        $('properties').scrollTop = 0;
        this.edit(() => {
            this.doc.items.push(...items);
            this.keys = new Set(items.map((o) => o.key));
            this.world = false;
            const start = items.find((o) => o.type === 'start');
            if (start) this.doc.start = start.key;
        });
        if (this.view.mode === 'select') this.mode('translate');
    }
    duplicate() {
        const selected = this.selection().filter((o) => !lockedObject(this.doc, o) && o.type !== 'ground');
        if (!selected.length) return;
        const copies = selected.map((o) => {
            const copy = {
                ...clone(o),
                key: identity(),
                p: [o.p[0], o.p[1] + (this.view.snap || 0.5) * 2, o.p[2]],
            };
            for (const child of copy.children || []) child.key = identity();
            return [copy, ownerOf(this.doc, o)];
        });
        this.edit(() => {
            for (const [copy, root] of copies) (root?.children ?? this.doc.items).push(copy);
            this.keys = new Set(copies.map(([o]) => o.key));
            this.world = false;
        });
    }
    remove() {
        const removed = this.selection().filter((o) => !lockedObject(this.doc, o) && o.type !== 'ground');
        if (!removed.length) return;
        this.edit(() => {
            const deleted = new Set(removed);
            this.doc.items = this.doc.items.filter((o) => !deleted.has(o));
            for (const root of this.doc.items)
                if (root.children) root.children = root.children.filter((o) => !deleted.has(o));
            if (removed.some((o) => o.key === this.doc.start))
                this.doc.start = this.doc.items.find((o) => o.type === 'start')?.key;
            this.keys.clear();
            this.world = true;
        });
    }
    mode(tool) {
        this.placement(null);
        for (const b of document.querySelectorAll('[data-tool]'))
            b.classList.toggle('active', b.dataset.tool === tool);
        this.view.setMode(tool);
    }
    warmup() {
        const frame = $('game');
        this.ready = new Promise((resolve, reject) => {
            frame.onload = () => {
                if (!frame.contentWindow.ride)
                    return reject(Error('Hesh could not load. Check the game files.'));
                resolve(frame.contentWindow.ride);
            };
            frame.src = './game/test.html';
        });
        this.ready.catch(() => {
            $('engine').textContent = 'WebGPU unavailable';
        });
    }
    async play() {
        if (this.riding) return;
        this.placement(null);
        $('toast').hidden = true;
        this.task(this.ride ? 'Building skate surfaces…' : 'Loading Hesh…', async () => {
            const cached = await this.view.flush();
            this.view.draw();
            const build = compile(this.doc, this.entries, this.kit, { cached });
            const ride = await this.ready;
            $('starts').innerHTML = Object.keys(build.metadata.spots)
                .map((name) => option(name, name, build.metadata.spawn === build.metadata.spots[name]))
                .join('');
            const update = (state) => {
                $('telemetry').textContent =
                    (state.title ? state.title + '  ·  ' : '') + (state.speed * 3.6).toFixed(1) + ' km/h';
                this.lastState = state;
            };
            await ride.start(build, { exit: (error) => this.stop(error), update });
            this.view.paused = true;
            this.riding = true;
            document.body.classList.add('riding');
            $('game').focus();
        });
    }
    stop(error) {
        this.ride?.stop();
        this.view.paused = false;
        this.riding = false;
        document.body.classList.remove('riding');
        $('canvas').focus();
        this.view.redraw();
        if (error) showError(error);
    }
    importDialog() {
        modal(
            'Import model',
            action(
                'chooseModel',
                'Import',
                'Choose GLB, OBJ or pictures',
                'Or drop files straight onto the viewport'
            ) +
                '<p>In Blender, use File → Export → glTF 2.0 and select GLB. Use metres, +Y Up, UVs and embedded textures. Turn off animation and skinning. Turn on Punctual Lights to bring your lamps.</p><p>Colour, normal, roughness, metallic, occlusion and emission maps come along when they are plugged into the Principled BSDF. Studio tells you what it found.</p><p>A PNG, JPG or WebP becomes a decal. Add a normal or roughness map by dropping it together with the picture, for example <b>tag.png</b>, <b>tag_normal.png</b> and <b>tag_rough.png</b>.</p>'
        );
        $('chooseModel').onclick = () => this.choose(false);
    }
    choose(project) {
        dismiss();
        $('file').accept = project ? '.hesh' : '.glb,.obj,.png,.jpg,.jpeg,.webp';
        $('file').multiple = !project;
        $('file').value = '';
        $('file').click();
    }
    replaceModel(source) {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.glb,.obj';
        input.onchange = () => {
            if (input.files.length) this.receive([...input.files], null, source);
        };
        input.click();
    }
    async receive(files, at, replacement = null) {
        if (!files.length) return;
        await this.task('Opening files…', async () => {
            if (!replacement && files.length === 1 && /\.hesh$/i.test(files[0].name)) {
                const opened = await openProject(files[0]);
                await this.open(opened.doc, opened.files);
                return;
            }
            const pictures = files.filter((f) => isImage(f.name));
            if (pictures.length && !replacement) await this.addPictures(pictures);
            files = files.filter((f) => !pictures.includes(f));
            if (!files.length) return;
            const models = [];
            for (const file of files) {
                if (!/\.(glb|obj)$/i.test(file.name))
                    throw Error(
                        'Export your Blender scene as a GLB or OBJ, open a .hesh project, or drop a PNG as a decal.'
                    );
                const id = 'import_' + identity();
                const model = await importModel(file);
                const name = file.name;
                const o = defaults({ id, name: name.replace(/\.(glb|obj)$/i, '') });
                o.p = (at || this.view.camera.target).toArray();
                if (!at && !this.doc.base) o.p[2] = 0;
                models.push({ id, file, name, o, model });
            }
            if (replacement) {
                const source = this.doc.files.find((f) => f.id === replacement);
                if (!source) throw Error('Select an existing imported model first.');
                const { id, name, model, file } = models[0];
                this.files.set(id, file);
                this.kit.loaded.set(id, model);
                this.edit(() => {
                    Object.assign(source, { id, name });
                    for (const item of this.doc.items) {
                        if (item.type === replacement) {
                            item.type = id;
                            setChildren(item, model, this.kit.loaded.get(replacement));
                        }
                    }
                });
                this.browser.refresh();
                toast('Updated every copy of this model. Ctrl Z restores the previous file.');
                return;
            }
            this.begin();
            for (const { id, name, model, file } of models) {
                this.files.set(id, file);
                this.kit.loaded.set(id, model);
                this.doc.files.push({ id, name });
            }
            this.insert(models.map((m) => m.o));
            this.browser.refresh();
            this.view.focus();
            if (models.some((m) => m.model.meshes)) this.browser.tab(false);
            this.importReport(models);
        });
    }
    // Say what came along from Blender, so a missing map is noticed at once.
    importReport(models) {
        const found = models.filter((m) => m.model.maps);
        if (!found.length) return toast('Model imported.');
        const lines = found.flatMap(({ name, model: { maps, lights, notes } }) => [
            `<p><b>${esc(name)}</b></p>` + mapsText(maps, lights),
            ...notes.map((n) => '<p class="note">' + esc(n) + '</p>'),
        ]);
        const missing = found.some(({ model: { maps } }) => !maps.normal || !maps.surface);
        modal(
            'Imported',
            lines.join('') +
                (missing
                    ? '<p>A map counts when it is an image plugged straight into the Principled BSDF: roughness into Roughness, and normals through a Normal Map node. Bake procedural materials to images first.</p>'
                    : '')
        );
    }
    // Pictures wait in the library until they are stuck somewhere.
    async addPictures(pictures) {
        const added = [];
        for (const set of pairPictures(pictures)) {
            const model = await importPicture(set.file, set);
            const ids = {},
                files = [];
            for (const role of ['file', 'normal', 'rough'])
                if (set[role]) {
                    ids[role] = 'import_' + identity();
                    files.push({ id: ids[role], name: set[role].name, file: set[role] });
                }
            added.push({ model, files, ids, size: model.size.map((v) => v * 1.5), directx: !!set.directx });
        }
        this.edit(() => {
            for (const { model, files, ids, size, directx } of added) {
                this.kit.loaded.set(ids.file, model);
                for (const { id, name, file } of files) {
                    this.files.set(id, file);
                    this.doc.files.push(
                        id === ids.file
                            ? { id, name, size, normal: ids.normal, rough: ids.rough, directx }
                            : { id, name, of: ids.file }
                    );
                }
            }
        });
        this.browser.refresh();
        this.browser.tab(true);
        $('group').value = 'My decals';
        this.browser.render();
        if (added.length === 1) await this.stampMode(added[0].ids.file);
        else toast(added.length + ' decals added. Pick one and click a wall.');
    }
    fileMenu() {
        const used = new Set(this.doc.items.map((o) => o.type));
        const unused = this.doc.files.filter((f) => !used.has(f.of ?? f.id));
        modal(
            'Project',
            `<form id="nameForm" class="actions"><input id="mapName" aria-label="Map name" maxlength="64" value="${esc(this.doc.title)}"><button class="mutedButton">Rename</button></form>` +
                action(
                    'create',
                    'FilePlus2',
                    'New map',
                    'Start empty, use the example or build on a Hesh location'
                ) +
                action('local', 'FolderOpen', 'Open saved map', 'Browse projects saved on this device') +
                action('open', 'ArrowUpFromLine', 'Open project file', 'Load an editable .hesh project') +
                action('fileSave', 'Save', 'Save a copy', 'Include all imported models in a .hesh file') +
                (unused.length
                    ? action(
                          'prune',
                          'Trash2',
                          'Remove unused imports (' + unused.length + ')',
                          'Keep only files placed in this project. Undo with Ctrl Z.'
                      )
                    : '')
        );
        if (unused.length)
            $('prune').onclick = () => {
                dismiss();
                this.edit(() => {
                    this.doc.files = this.doc.files.filter((f) => used.has(f.of ?? f.id));
                });
                this.browser.refresh();
            };
        $('nameForm').onsubmit = (e) => {
            e.preventDefault();
            this.edit(() => (this.doc.title = $('mapName').value.trim() || this.doc.title));
            dismiss();
        };
        $('open').onclick = () => this.choose(true);
        $('fileSave').onclick = () => this.backup();
        $('create').onclick = () => this.newMenu();
        $('local').onclick = async () => {
            try {
                await this.serial;
                const projects = await listProjects();
                modal(
                    'Saved maps',
                    projects
                        .map((p, i) =>
                            action(
                                'p' + i,
                                'Folder',
                                p.title,
                                p.count + ' objects · ' + new Date(p.time).toLocaleString()
                            )
                        )
                        .join('')
                );
                projects.forEach(
                    (p, i) =>
                        ($('p' + i).onclick = () =>
                            this.task('Opening ' + p.title + '…', async () => {
                                const data = await restore(p.id);
                                await this.open(data.doc, data.files);
                            }))
                );
            } catch (e) {
                showError(e);
            }
        };
    }
    newMenu() {
        const choices = { blank: 'Empty ground', yard: 'Switchyard', ...games };
        modal(
            'New map',
            '<input id="newTitle" aria-label="New map name" placeholder="Map name" maxlength="64">' +
                Object.entries(choices)
                    .map(([id, name]) =>
                        action(
                            'new_' + id,
                            'MapPin',
                            name,
                            id === 'blank'
                                ? 'A ground plane and a start'
                                : id === 'yard'
                                  ? 'Editable starter park'
                                  : 'Fixed base geometry with editable starts'
                        )
                    )
                    .join('')
        );
        for (const [id, name] of Object.entries(choices))
            $('new_' + id).onclick = () => {
                const title =
                    $('newTitle').value.trim() || (id === 'blank' ? 'Untitled map' : name + ' copy');
                this.task('Building ' + name + '…', () => this.create(id, title));
            };
    }
    async backup() {
        dismiss();
        try {
            const saved = await exportProject(this.doc, this.files);
            if (saved !== false) toast(desktop ? 'Project copy saved' : 'Project download started');
        } catch (error) {
            showError(error);
        }
    }
    exportDialog() {
        modal(
            'Export',
            action(
                'download',
                'FileDown',
                'Editable project · .hesh',
                'Includes your models, lighting, objects and starts.'
            ) +
                action(
                    'publish',
                    'PackageOpen',
                    'Finished map · .zip',
                    'For adding it to Hesh: materials, baked light, decals, paths and collision.'
                ) +
                '<p>Send the <b>.hesh</b> file to another mapper or to whoever builds the game. They can open it here, edit it and press <b>P</b> to skate. The ZIP is the finished level for the game itself and cannot be edited.</p>'
        );
        $('download').onclick = () => this.backup();
        $('publish').onclick = () =>
            this.task('Building your Hesh map…', async () => {
                const preview = await this.view.flush(),
                    card = await this.view.card();
                const light = await this.view.finalLight(preview, this.doc.env, (done) =>
                    loading('Baking light… ' + Math.round(done * 100) + '%')
                );
                const saved = await exportMap(
                    compile(this.doc, this.entries, this.kit),
                    card,
                    light,
                    (done) => loading('Packing textures… ' + Math.round(done * 100) + '%')
                );
                if (saved !== false) toast(desktop ? 'Map ZIP saved' : 'Map ZIP download started');
            });
    }
    // Steps of 15 degrees clockwise or back, for the decal on the mouse or
    // the selected ones.
    turnDecals(way) {
        if (this.place === 'decal') {
            this.brush.spin -= 15 * way;
            if (this.brush.at) this.hover(...this.brush.at);
            return true;
        }
        const decals = this.selection().filter((o) => o.decal && !o.locked);
        if (this.place || !decals.length) return false;
        this.edit(() => decals.forEach((o) => (o.r = turned(o.r, turnOf(o.r) + 15 * way))));
        return true;
    }
    placingKey(k) {
        if (this.place === 'path') {
            const sketch = this.view.sketch;
            if (k === 'enter') this.finishPath();
            else if (k === 'backspace' && sketch.fixed) {
                sketch.points.splice(--sketch.fixed, 1);
                this.view.redraw(false);
            } else return k === 'backspace';
            return true;
        }
        if (this.place !== 'decal') return false;
        const { brush } = this;
        if (k === '[' || k === ']')
            brush.size = Math.min(20, Math.max(0.05, brush.size * (k === ']' ? 1.15 : 1 / 1.15)));
        else if (k === ',' || k === '.') return this.turnDecals(k === '.' ? 1 : -1);
        else return false;
        if (brush.at) this.hover(...brush.at);
        return true;
    }
    bind() {
        $('project').onclick = () => this.fileMenu();
        $('import').onclick = $('addModel').onclick = () => this.importDialog();
        $('file').onchange = () => this.receive([...$('file').files]);
        $('export').onclick = () => this.exportDialog();
        $('undo').onclick = () => this.undo();
        $('redo').onclick = () => this.undo(true);
        $('play').onclick = () => this.play();
        $('stop').onclick = () => this.stop();
        $('restart').onclick = () => {
            this.ride.reset();
            $('game').focus();
        };
        $('starts').onchange = (e) => {
            this.ride.jump(e.target.value);
            $('game').focus();
        };
        $('focus').onclick = () => this.view.focus();
        $('home').onclick = () => {
            const s = this.doc.items.find((o) => o.key === this.doc.start);
            this.view.home(this.doc.base && s ? s.p : [0, 0, 0.5], this.doc.base ? 0.46 : 1);
        };
        $('world').onclick = () => {
            this.world = true;
            this.panel();
        };
        $('inspector').onclick = () => {
            this.world = false;
            this.panel();
        };
        $('grid').onclick = () => {
            this.view.grid.visible = $('grid').classList.toggle('active');
            this.view.redraw();
        };
        $('snap').onclick = () =>
            this.view.setSnap($('snap').classList.toggle('active') ? +$('step').value : 0);
        $('step').onchange = () => {
            $('snap').classList.add('active');
            this.view.setSnap(+$('step').value);
        };
        $('draw').onclick = () => this.placement(this.place === 'edge' ? null : 'edge');
        $('path').onclick = () => this.placement(this.place === 'path' ? null : 'path');
        $('spawn').onclick = () => this.placement(this.place === 'start' ? null : 'start');
        $('expand').onclick = () => document.body.classList.toggle('wide');
        for (const b of document.querySelectorAll('[data-axis]'))
            b.onclick = () => this.view.view(b.dataset.axis.split(',').map(Number));
        for (const b of document.querySelectorAll('[data-tool]')) b.onclick = () => this.mode(b.dataset.tool);
        for (const [id, label] of [
            ['left', 'Assets'],
            ['right', 'Properties'],
        ]) {
            const b = document.createElement('button');
            b.className = 'smallScreen';
            b.textContent = label;
            b.onclick = () => {
                const open = $(id).classList.contains('open');
                hideMobile();
                if (!open) $(id).classList.add('open');
            };
            document.querySelector('footer').prepend(b);
        }
        $('canvas').addEventListener('pointerdown', hideMobile);
        window.addEventListener('dragover', (e) => e.preventDefault());
        window.addEventListener('drop', (e) => {
            e.preventDefault();
            if (this.riding || this.busy || $('modal').open || $('preferences').open) return;
            const point = e.target === $('canvas') ? this.view.point(e) : null;
            const id = e.dataTransfer.getData('text/hesh');
            const rect = $('canvas').getBoundingClientRect();
            if (id && point && this.browser.defs.get(id)?.size)
                this.dropDecal(id, [e.clientX - rect.left, e.clientY - rect.top]);
            else if (id && point) this.add(id, point);
            else this.receive([...e.dataTransfer.files], point);
        });
        window.addEventListener('keydown', (e) => {
            if ($('preferences').open) return;
            if (this.riding) {
                if (e.key === 'Escape') this.stop();
                return;
            }
            if (!this.doc || this.busy || this.view.drag || $('modal').open) return;
            if (this.view.flightKey(e)) return;
            const k = e.key.toLowerCase();
            if (!e.target.matches('input,select,textarea') && this.placingKey(k)) return e.preventDefault();
            if (e.target.matches('input,select,textarea')) {
                if ((e.ctrlKey || e.metaKey) && (k === 's' || k === 'o')) e.target.blur();
                else if (
                    k === 'p' &&
                    e.target.matches('input[type=range],input[type=checkbox],input[type=number]')
                )
                    e.target.blur();
                else return;
            }
            if (e.ctrlKey || e.metaKey) {
                if (!['s', 'z', 'y', 'd', 'o'].includes(k)) return;
                e.preventDefault();
                if (k === 's') this.backup();
                if (k === 'o') this.choose(true);
                if (k === 'z' || k === 'y') this.undo(k === 'y' || e.shiftKey);
                if (k === 'd') this.duplicate();
                return;
            }
            if (k === 'escape') {
                this.placement(null);
                this.select([], true);
                hideMobile();
                return;
            }
            if (k === 'delete' || k === 'backspace') this.remove();
            if (e.shiftKey && k === 's') {
                $('snap').click();
                return;
            }
            if ((k === ',' || k === '.') && this.turnDecals(k === '.' ? 1 : -1)) return e.preventDefault();
            const modes = { q: 'select', w: 'translate', e: 'rotate', r: 'scale' };
            if (modes[k]) this.mode(modes[k]);
            const pan = {
                arrowleft: 'a',
                arrowright: 'd',
                arrowup: 'w',
                arrowdown: 's',
                a: 'a',
                s: 's',
                d: 'd',
            };
            if (pan[k]) {
                e.preventDefault();
                this.view.pan(pan[k], e.shiftKey);
            }
            if (e.repeat) return;
            const btn = {
                f: 'focus',
                home: 'home',
                g: 'draw',
                x: 'spawn',
                n: 'path',
                p: 'play',
                tab: 'expand',
                '?': 'help',
            }[k];
            if (btn) {
                e.preventDefault();
                $(btn).click();
            }
            if (k === '/') {
                e.preventDefault();
                $('search').focus();
            }
        });
    }
}
async function start() {
    mount();
    const [bytes, materials, props, decals] = await Promise.all([
        read('./kit/parts.wasm', 'arrayBuffer'),
        read('./kit/materials.json'),
        read('./kit/scenery.json'),
        read('./kit/decals.json'),
    ]);
    const kit = await loadKit(bytes, materials);
    for (const def of [...props, ...decals]) kit.defs.set(def.id, def);
    try {
        for (const clip of JSON.parse(localStorage.getItem('hesh.clips') || '[]')) addClip(kit, clip);
    } catch (e) {
        console.warn(e);
    }
    kit.loaded = new Map();
    kit.models = new Map();
    const app = new Studio(kit);
    if (location.hostname === '127.0.0.1' && location.search.includes('test')) window.studio = app;
    await app.init();
    if (desktop) watchProjects(app, showError);
}
start().catch((error) => {
    loading('');
    showError(error);
});
