import { zipSync, strToU8 } from 'fflate';
import { desktop, saveCopy } from './desktop.js';
import { encodeMesh } from './compiler.js';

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
async function webp(c) {
    return new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality: 1 })).arrayBuffer());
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
export async function exportMap(build, card) {
    const { mesh, world, metadata, materials, sky, ambient } = build;
    const files = {},
        table = [];
    const canvas = new OffscreenCanvas(4, 32),
        ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgb(' + ambient.map((x) => Math.round(127.5 * Math.sqrt(x))).join(',') + ')';
    ctx.fillRect(0, 0, 4, 32);
    files['art/studio_probes.webp'] = files['art/studio_light.webp'] = await webp(canvas);
    files['art/ui_map_studio.webp'] = await radar(build);
    files['art/ui_card_studio.webp'] = new Uint8Array(await card.arrayBuffer());
    // One GLB image may be used by many colour/normal pairs and render passes.
    const images = new Map();
    for (const { color, normal } of materials) {
        const pair = [];
        for (const data of [color, normal]) {
            if (!data || typeof data === 'string') {
                pair.push(data || null);
                continue;
            }
            if (!images.has(data)) {
                const key = 'studio_' + crypto.randomUUID();
                files['art/' + key + '.webp'] = new Uint8Array(await data.arrayBuffer());
                images.set(data, key);
            }
            pair.push(images.get(data));
        }
        table.push(pair);
    }
    files['spots/studio.json'] = strToU8(JSON.stringify({ ...metadata, materials: table, sky }));
    files['spots/studio.krz'] = await gzip(encodeMesh(mesh));
    files['spots/studio.world.krz'] = await gzip(world);
    const html = await (await fetch(desktop ? './game/level-template.txt' : './game/index.html')).text();
    files['studio.html'] = strToU8(
        html.replace(
            '<head>',
            '<head><meta name="studio-map" content="' + encodeURIComponent(metadata.name) + '">'
        )
    );
    files['INSTALL.txt'] = strToU8(
        'This ZIP contains compiled level data. Use a matching Hesh Studio runtime. The legacy 0.2 browser kit cannot play all Studio maps. Extract into site/game and open /game/studio.html on its server. For desktop play, share your .hesh project and press P in Studio 0.5.2 or later.'
    );
    return download(metadata.name + ' - Hesh map.zip', zipSync(files, { level: 0 }));
}
