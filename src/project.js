import { addClip, capture, validateClip } from './capture.js';

import { defaults, games, rad, terrain, transform, V } from './kit.js';
import { loadLevel } from './levels.js';
import { groupEntries } from './groups.js';
import { importModel } from './import.js';
import { addDecals, importPicture, isImage, loadDecal } from './decals.js';
import { pathModel, validPath } from './paths.js';

export const skyDefaults = { hour: 16.5, azimuth: 261, sun: 1, ambient: 1, fog: 22 };
export const environmentKeys = ['hour', 'azimuth', 'sun', 'ambient', 'fog'];
export function project(kit, preset = 'yard', title = 'Switchyard') {
    const doc = {
        heshStudio: 1,
        id: crypto.randomUUID(),
        title,
        env: { ...skyDefaults },
        items: [],
        files: [],
    };
    function add(id, x = 0, y = 0, yaw = 0, values = [], props = {}) {
        const d = defaults(kit.defs.get(id));
        d.p = [x, y, 0];
        d.r[2] = yaw;
        for (const [i, v] of values.entries()) d.values[i] = v;
        Object.assign(d, props);
        doc.items.push(d);
        return d;
    }
    if (Object.hasOwn(games, preset)) {
        const meta = kit.loaded.get(preset).meta;
        doc.base = preset;
        doc.env.hour = preset === 'osaka' ? 21 : preset === 'b3' ? 18.25 : 16;
        const starts = Object.entries(meta.spots);
        for (const [name, [x, y, z, angle]] of starts) {
            const s = add('start', x, -y, -angle / rad, [], { name });
            s.p[2] = z - 0.08;
            if (Math.hypot(meta.spawn[0] - x, meta.spawn[1] - y) < 0.01) doc.start = s.key;
        }
        doc.start ??= doc.items[0]?.key;
        return doc;
    }
    add('ground', 0, 0, 0, [], { tint: '#cdd5de' });
    doc.start = add('start', -10, -2.4, 2, [], { name: 'Main start' }).key;
    if (preset === 'blank') return doc;
    // Leave a push lane between the centre box and the near rail.
    add('funboxrail', 0, 1.35, 0, [0.72, 4.5, 2.75, 22, 0.42]);
    add('flatbar', -2, -4.5, 0, [5.5, 0.41]);
    add('ledge', 5, -5, 0, [4.5, 0.72, 0.42]);
    add('padbank', -8.5, 1.8, 0, [4.5, 2.8, 0.28]);
    add('quarter', 11, 1.5, 0, [2.05, 7, 1, 1.7]);
    add('bank', 11, -4.2, 0, [1.25, 4.4, 26, 1.6]);
    add('stairall', -5, 7.6, 0, [7, 4.8, 0.16, 0.32, 3.5]);
    add('bank', -9.65, 7.6, 0, [1.12, 4.8, 24, 0.5]);
    add('ledge', 3.7, 7.6, 0, [5, 1, 0.44]);
    add('quarter', -15, 3.5, 180, [1.65, 10, 1, 2]);
    add('kerb', -6, -7.8, 0, [5.5, 0.18]);
    add('pyramid', 3, -12, 0);
    add('prop_wreck', -13, -9, -15);
    add('mini', 17, -8, 90, [1.5, 5, 4]);
    add('start', 7.8, 1.7, 180, [], { name: 'Return line' });
    for (const x of [-18, -6, 6, 18]) add('fence', x, 12.8, 0, [12, 2.8]);
    for (const x of [-23.8, 23.8]) add('fence', x, -1.2, 90, [28, 2.8]);
    for (const x of [-18, -6, 6, 18]) add('wall', x, -17, 180, [12, 2.5, 0.28]);
    // Lower aprons beyond the playable fence close the view under the buildings.
    for (const [x, y, w, h] of [
        [0, 32, 110, 28],
        [0, -32, 110, 28],
        [-40, 0, 28, 36],
        [40, 0, 28, 36],
    ]) {
        add('cube', x, y, 0, [], {
            name: 'Outer paving',
            p: [x, y, -1.13],
            s: [w / 2, h / 2, 1],
            solid: false,
            material: 'asphalt',
            locked: true,
        });
    }
    add('prop_depot', -17, 20, 180);
    add('prop_mill', 8, 22, 180);
    add('prop_stack', 12, 24);
    add('prop_stack', 15, 24, 0, [], { s: [0.9, 0.9, 0.78] });
    add('prop_tower', -8, 28);
    add('prop_mill', 30, -1, 90);
    for (const [i, x] of [-21, -13, -9, -2, 0, 7, 15, 20].entries()) {
        add(i % 3 ? 'prop_maple' : 'prop_ash', x, 14 + (i % 2), i * 49);
        add('prop_weeds', x, 12.3, i * 64);
    }
    for (const x of [-14, -1, 13]) {
        add('prop_pole', x, 12.1, 90);
        add('bench', x + 2.8, 11, 180);
    }
    add('prop_machines', -19, 10, 180);
    add('dumpster', 19, 10);
    add('container', 17, 7, 0, [6]);
    add('prop_depot', 25, 22, 180, [], { s: [1.1, 1, 0.72] });
    for (const [i, x] of [-26, -12, 0, 12, 27].entries()) {
        add('tower', x, 42, 0, [11, 10, 3 + ((i * 3) % 5)]);
        add('prop_ash', 25, -17 + 7 * i, i * 67, [], { s: [1.5, 1.5, 1.65] });
    }
    add('prop_cone', 5, 3.6);
    add('prop_cone', 5.7, 3.6);
    add('letters', 0, -7.6, 90, [1.25], { text: 'HESH', p: [0, -7.6, 0.009] });
    return doc;
}
export function modelKey(o) {
    return JSON.stringify([o.type, o.values, o.text, o.power, o.tint, o.length, o.radius, o.kind, o.surface]);
}
export function modelOf(kit, o) {
    if (kit.loaded.has(o.type)) return kit.loaded.get(o.type);
    const k = modelKey(o);
    if (!kit.models.has(k)) {
        const model = kit.piece(o);
        model.authored = kit.defs.get(o.type).index != null;
        kit.models.set(k, model);
    }
    return kit.models.get(k);
}
export function assemble(doc, kit) {
    const entries = [],
        cuts = [];
    if (doc.base)
        entries.push({
            o: { ...defaults({ id: doc.base, name: games[doc.base] }), locked: true, key: 'base' },
            model: kit.loaded.get(doc.base),
        });
    for (const o of doc.items) {
        if (o.type === 'ground' || o.decal) continue;
        if (o.type === 'path') {
            entries.push({ o, model: pathModel(o) });
            continue;
        }
        const model = modelOf(kit, o);
        if (model.meshes) {
            groupEntries(o, model, entries);
            continue;
        }
        if (o.children) throw Error('Only a GLB can have mesh children.');
        entries.push({ o, model });
        if (o.hidden || !model.cuts.length || Math.abs(o.p[2]) > 0.001) continue;
        const matrix = transform(o);
        for (const cut of model.cuts)
            cuts.push(
                cut.map(([x, y]) => {
                    const v = new V(x, y, 0).apply(matrix);
                    return [v.x, v.y];
                })
            );
    }
    const ground = doc.items.find((o) => o.type === 'ground');
    if (ground) {
        const key = JSON.stringify([ground.width, ground.depth, ground.material, cuts]);
        if (key !== kit.floor?.key) {
            const model = terrain(ground, cuts, kit.materials[ground.material]?.[4]);
            kit.floor = { key, model };
        }
        entries.push({ o: ground, model: kit.floor.model });
    }
    kit.decals ??= new Map();
    addDecals(
        doc.items.filter((o) => o.decal),
        entries,
        (o) => kit.loaded.get(o.type),
        kit.decals
    );
    return entries;
}
export async function loadSource(kit, id) {
    if (!kit.loaded.has(id)) {
        if (id.startsWith('clip_')) {
            const recipe = kit.defs.get(id);
            await loadSource(kit, recipe.source);
            kit.loaded.set(id, capture(kit.loaded.get(recipe.source), recipe));
            return;
        }
        if (id.startsWith('decal_')) {
            kit.loaded.set(id, await loadDecal(kit.defs.get(id)));
            return;
        }
        const model = await loadLevel(id, kit.defs.get(id));
        model.authored = true;
        kit.loaded.set(id, model);
    }
}
export async function prepare(kit, doc, files) {
    for (const o of doc.items) if (o.clip) addClip(kit, o.clip);
    const ids = new Set(
        doc.items.map((o) => o.type).filter((id) => /^(prop|clip|decal)_/.test(id) && kit.defs.has(id))
    );
    if (doc.base) ids.add(doc.base);
    await Promise.all([...ids].filter((id) => !id.startsWith('clip_')).map((id) => loadSource(kit, id)));
    for (const id of ids) if (id.startsWith('clip_')) await loadSource(kit, id);
    for (const { id, name, of, normal, rough, directx } of doc.files) {
        if (of || kit.loaded.has(id)) continue;
        const read = (key) => {
            const blob = files.get(key);
            if (!blob) throw Error('Missing file ' + name);
            return new File([blob], name);
        };
        kit.loaded.set(
            id,
            isImage(name)
                ? await importPicture(read(id), {
                      normal: normal && read(normal),
                      rough: rough && read(rough),
                      directx,
                  })
                : await importModel(read(id))
        );
    }
}
export function imports(doc) {
    return doc.files
        .filter((f) => !f.of)
        .map(({ id, name, size }) => ({
            id,
            name: name.replace(/\.\w+$/, ''),
            group: isImage(name) ? 'My decals' : 'Imported',
            ...(size && { size }),
        }));
}
export function validate(doc, kit) {
    const assert = (b) => {
        if (!b) throw Error('Invalid Hesh Studio project. Check the file version and map data.');
    };
    const num = (n, min = -Infinity, max = Infinity) =>
        Number.isFinite(n) && Number.isFinite(Math.fround(n)) && n >= min && n <= max;
    const triple = (v, min, max) => Array.isArray(v) && v.length === 3 && v.every((x) => num(x, min, max));
    const str = (x) => typeof x === 'string';
    assert(doc?.heshStudio === 1 && str(doc.title) && Array.isArray(doc.files));
    assert(Array.isArray(doc.items) && (!doc.base || Object.hasOwn(games, doc.base)));
    const files = new Map(),
        keys = new Set();
    for (const f of doc.files) {
        assert(
            str(f.id) &&
                /^import_[0-9a-f-]+$/.test(f.id) &&
                !files.has(f.id) &&
                str(f.name) &&
                (/\.(obj|glb)$/i.test(f.name) || isImage(f.name))
        );
        files.set(f.id, f);
        if (isImage(f.name) && !f.of)
            assert(Array.isArray(f.size) && f.size.length === 2 && f.size.every((x) => num(x, 0.001, 1000)));
    }
    for (const f of doc.files) for (const id of [f.of, f.normal, f.rough]) assert(!id || files.has(id));
    for (const [i, key] of environmentKeys.entries()) assert(num(doc.env?.[key], 0, [24, 360, 3, 3, 100][i]));
    assert(doc.items.filter((o) => o.type === 'ground').length <= 1);
    for (const root of doc.items) {
        if (root.children !== undefined) assert(files.has(root.type) && Array.isArray(root.children));
        assert(root.mesh === undefined);
        for (const o of [root, ...(root.children || [])]) {
            if (o !== root)
                assert(
                    ['source', 'blend', 'opaque', 'mask'].includes(o.alphaMode ?? 'source') &&
                        o.type === root.type &&
                        str(o.mesh) &&
                        !!o.mesh &&
                        o.children === undefined &&
                        !o.clip &&
                        !o.capture &&
                        ['auto', 'off', 'rail', 'ledge', 'coping'].includes(o.grinds ?? 'auto')
                );
            const d = o.clip ? validateClip(o.clip) : kit.defs.get(o.type);
            if (o.clip) assert(typeof o.clip.id === 'string' && o.clip.group === 'Captured');
            if (o.type.startsWith('clip_') || o.clip) assert(o.clip && d.id === o.type);
            if (o.capture) assert(o.type === 'cube' && doc.base);
            assert(
                (d || files.has(o.type)) && str(o.key) && !keys.has(o.key) && o.key !== 'base' && str(o.name)
            );
            keys.add(o.key);
            assert(triple(o.p) && triple(o.r) && triple(o.s) && o.s.every((x) => Math.fround(x) > 0));
            assert(Number.isInteger(o.surface) && num(o.surface, -1, 9) && /^#[a-f0-9]{6}$/i.test(o.tint));
            assert(!o.material || Object.hasOwn(kit.materials, o.material));
            for (const [key, most] of [
                ['rough', 4],
                ['bump', 4],
                ['glow', 20],
                ['lamps', 20],
                ['opacity', 1],
            ])
                assert(o[key] === undefined || num(o[key], 0, most));
            const picture = o.type.startsWith('decal_') || isImage(files.get(o.type)?.name ?? '');
            assert(!!o.decal === picture && (!picture || (o === root && !o.solid && !files.get(o.type)?.of)));
            if (o.type === 'path') assert(validPath(o, num));
            assert(!o.text || str(o.text));
            assert(
                Array.isArray(o.values) &&
                    o.values.length === (d?.params?.length || 0) &&
                    o.values.every(Number.isFinite)
            );
            if (o.collisionOnly)
                assert(o.solid && (o.type.startsWith('import_') || ['cube', 'cylinder'].includes(o.type)));
            if (o.type === 'ground')
                assert(
                    num(o.width, 0) &&
                        o.width > 0 &&
                        num(o.depth, 0) &&
                        o.depth > 0 &&
                        o.p.every((x) => !x) &&
                        o.s.every((x) => x === 1) &&
                        o.r.every((x) => !x)
                );
            if (o.type === 'edge')
                assert(num(o.length, 0.05) && num(o.radius, 0.002, 0.25) && [0, 1, 2].includes(o.kind));
            if (o.type === 'light') assert(num(o.radius, 0.1) && num(o.power, 0));
        }
    }
    return doc;
}
