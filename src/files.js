import { zipSync, strToU8 } from 'fflate';
import { desktop, saveCopy } from './desktop.js';
import { encodeMesh } from './compiler.js';
import { png } from './volume.js';

let db;
async function transaction(mode, fn) {
    db ??= new Promise((resolve, reject) => {
        const r = indexedDB.open('hesh-studio', 1);
        r.onupgradeneeded = () => {
            for (const name of ['projects', 'models', 'index']) r.result.createObjectStore(name);
        };
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
    });
    const storage = await db;
    return new Promise((resolve, reject) => {
        const tx = storage.transaction(['projects', 'models', 'index'], mode);
        const result = fn(...['projects', 'models', 'index'].map((n) => tx.objectStore(n)));
        tx.oncomplete = () => resolve(result?.result);
        tx.onabort = () => reject(tx.error || Error('Storage unavailable'));
    });
}
export async function listProjects() {
    return (await transaction('readonly', (_, __, index) => index.getAll())).sort((a, b) => b.time - a.time);
}
export async function saveProject(doc, files) {
    const snapshot = structuredClone(doc);
    const blobs = snapshot.files.map((f) => files.get(f.id));
    await transaction('readwrite', (projects, models, index) => {
        // IDs belong to a single project. Opening a shared file assigns fresh IDs.
        // Retire old revisions here in the same transaction as the new snapshot.
        const previous = projects.get(snapshot.id);
        previous.onsuccess = () => {
            const keep = new Set(snapshot.files.map((f) => f.id));
            for (const f of previous.result?.files || []) if (!keep.has(f.id)) models.delete(f.id);
        };
        projects.put(snapshot, snapshot.id);
        snapshot.files.forEach((f, i) => {
            const req = models.getKey(f.id);
            req.onsuccess = () => {
                if (!req.result) models.put(blobs[i], f.id);
            };
        });
        index.put(
            { id: snapshot.id, title: snapshot.title, time: Date.now(), count: snapshot.items.length },
            snapshot.id
        );
    });
    localStorage.setItem('hesh.last', snapshot.id);
}
export async function restore(id) {
    const doc = await transaction('readonly', (p) => p.get(id));
    if (!doc) throw Error('No saved project found.');
    const files = new Map();
    await Promise.all(
        doc.files.map(async (f) => files.set(f.id, await transaction('readonly', (_, m) => m.get(f.id))))
    );
    return { doc, files };
}
async function download(name, data) {
    if (desktop) return saveCopy(name, data instanceof Blob ? data : new Blob([data]));
    const el = document.createElement('a');
    el.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data]));
    el.download = name.replace(/[^a-z0-9 ._()-]/gi, '_');
    el.click();
    setTimeout(() => URL.revokeObjectURL(el.href), 60000);
}
export function projectBlob(doc, files) {
    const models = doc.files.map((f) => files.get(f.id));
    const header = strToU8(JSON.stringify({ doc, lengths: models.map((f) => f.size) }));
    if (header.length > 0xffffffff) throw Error('Project metadata exceeds the 32-bit .hesh header field.');
    return new Blob(['HESHST01', new Uint32Array([header.length]), header, ...models]);
}
export function exportProject(doc, files) {
    return download(doc.title + '.hesh', projectBlob(doc, files));
}
export async function openProject(blob) {
    const head = await blob.slice(0, 12).arrayBuffer();
    if (head.byteLength !== 12 || new TextDecoder().decode(head.slice(0, 8)) !== 'HESHST01')
        throw Error('Choose an editable .hesh project.');
    let start = 12 + new DataView(head).getUint32(8, true);
    if (start > blob.size) throw Error('Invalid project header.');
    const { doc, lengths } = JSON.parse(await blob.slice(12, start).text());
    const files = new Map(),
        ids = new Map();
    if (!Array.isArray(lengths) || !Array.isArray(doc?.files) || lengths.length !== doc.files.length)
        throw Error('Invalid model list.');
    for (const [i, f] of doc.files.entries()) {
        const len = lengths[i];
        if (!Number.isSafeInteger(len) || len < 1 || len > blob.size - start)
            throw Error('Invalid model data.');
        if (typeof f.id !== 'string' || ids.has(f.id)) throw Error('Invalid model ID.');
        const id = 'import_' + crypto.randomUUID();
        ids.set(f.id, id);
        f.id = id;
        files.set(id, blob.slice(start, start + len));
        start += len;
    }
    if (start !== blob.size) throw Error('Incomplete project.');
    // A picture also names its normal and roughness maps.
    for (const f of doc.files)
        for (const key of ['of', 'normal', 'rough']) if (ids.has(f[key])) f[key] = ids.get(f[key]);
    for (const o of doc.items)
        if (ids.has(o.type)) {
            o.type = ids.get(o.type);
            if (o.children) for (const child of o.children) child.type = o.type;
        }
    doc.id = crypto.randomUUID();
    return { doc, files };
}
async function gzip(bytes) {
    return new Uint8Array(
        await new Response(
            new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))
        ).arrayBuffer()
    );
}
async function webp(c, quality = 1) {
    return new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality })).arrayBuffer());
}
// Imported PNGs are several times larger than they need to be.
async function packed(blob, quality) {
    if (blob.type === 'image/webp') return new Uint8Array(await blob.arrayBuffer());
    const image = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
    const canvas = new OffscreenCanvas(image.width, image.height);
    canvas.getContext('2d').drawImage(image, 0, 0);
    image.close();
    return webp(canvas, quality);
}
async function radar({ world, metadata }) {
    const canvas = new OffscreenCanvas(768, 768),
        ctx = canvas.getContext('2d');
    const [l, b, r, t] = metadata.map;
    const f = new Float32Array(world.buffer),
        u = new Uint32Array(world.buffer);
    ctx.setTransform(768 / (r - l), 0, 0, -768 / (t - b), (-768 * l) / (r - l), (768 * t) / (t - b));
    for (let i = 0; i < u[2]; i++) {
        const j = 4 + 19 * i;
        ctx.fillStyle = f[j + 2] > 0.1 ? '#948978' : '#d2c8b0';
        ctx.beginPath();
        ctx.moveTo(f[j], f[j + 1]);
        ctx.lineTo(f[j + 3], f[j + 4]);
        ctx.lineTo(f[j + 6], f[j + 7]);
        ctx.fill();
    }
    ctx.strokeStyle = '#332d29';
    ctx.lineWidth = 0.15;
    for (let i = 0; i < u[3]; i++) {
        const j = 4 + 19 * u[2] + i * 16;
        ctx.beginPath();
        ctx.moveTo(f[j], f[j + 1]);
        ctx.lineTo(f[j + 3], f[j + 4]);
        ctx.stroke();
    }
    return webp(canvas);
}
// The same files as a map that ships with Hesh. tools/studio.py in the game
// adds them to its level list.
export async function exportMap(build, card, light, progress = () => {}) {
    const { mesh, world, metadata, materials, sky } = build;
    const files = {};
    // Every channel of the light has its own meaning. Keep it exact.
    files['art/studio_light.webp'] = await png(light.lamps);
    files['art/studio_probes.webp'] = await png(light.probes);
    files['art/ui_map_studio.webp'] = await radar(build);
    files['art/ui_card_studio.webp'] = new Uint8Array(await card.arrayBuffer());
    // Colour, normal, surface and glow. Many materials share the same image.
    const images = new Map();
    for (const { color, normal, surface, glow } of materials)
        for (const [data, quality] of [
            [color, 0.9],
            [normal, 0.95],
            [surface, 0.92],
            [glow, 0.9],
        ])
            if (data && typeof data !== 'string' && !images.has(data))
                images.set(data, { key: 'studio_' + crypto.randomUUID(), quality });
    let done = 0;
    const queue = [...images];
    await Promise.all(
        Array.from({ length: 4 }, async () => {
            while (queue.length) {
                const [data, { key, quality }] = queue.shift();
                files['art/' + key + '.webp'] = await packed(data, quality);
                progress(++done / images.size);
            }
        })
    );
    const name = (data) => (typeof data === 'string' ? data : (images.get(data)?.key ?? null)) || null;
    const level = {
        ...metadata,
        lights: light.lights,
        materials: materials.map((m) => [m.color, m.normal, m.surface, m.glow].map(name)),
        sky,
        frame: light.frame,
    };
    files['spots/studio.json'] = strToU8(JSON.stringify(level));
    files['spots/studio.krz'] = await gzip(encodeMesh(mesh));
    files['spots/studio.world.krz'] = await gzip(world);
    files['INSTALL.txt'] = strToU8(
        'A finished Hesh map from Hesh Studio, with its own materials, baked light, decals and paths.\n\n' +
            'To add it to the game, run this in the Web folder of Hesh:\n' +
            'python tools/studio.py "' +
            metadata.name +
            ' - Hesh map.zip" map-id\n\n' +
            'To keep working on the map, or to skate it in Studio, use the .hesh project file.\n'
    );
    return download(metadata.name + ' - Hesh map.zip', zipSync(files, { level: 0 }));
}
