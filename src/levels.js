import { Bounds } from './math.js';
import { bounds as meshBounds, translate } from './geometry.js';
import { empty, geometry, games } from './kit.js';

export async function read(url, kind = 'json') {
    const r = await fetch(url);
    if (!r.ok) throw Error('Missing ' + url + '. Prepare the Hesh assets first.');
    if (kind === 'gzip')
        return new Uint8Array(
            await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
        );
    return r[kind]();
}
export async function loadLevel(id, def) {
    const prop = id.startsWith('prop_'),
        plaza = id === 'plaza';
    if (!prop && !Object.hasOwn(games, id)) throw Error('Unknown base level');
    const base = plaza ? './kit/plaza' : (prop ? './kit/spots/' : './game/spots/') + id;
    const module = new URL('./game/packed.js', document.baseURI).href;
    const [meta, mesh, world, { decodeMesh }] = await Promise.all([
        def || read(base + '.json'),
        read(plaza ? './game/street.krz' : base + '.krz', 'gzip'),
        read(base + '.world.krz', 'gzip'),
        import(/* @vite-ignore */ module),
    ]);
    if (plaza) meta.materials = await read('./game/materials.json');
    return decodeLevel(meta, prop ? mesh : decodeMesh(mesh), world, plaza, prop);
}
export function decodeLevel(meta, mesh, world, plaza = false, prop = false) {
    const model = empty();
    const u = new Uint32Array(mesh.buffer, mesh.byteOffset, mesh.byteLength / 4),
        f = new Float32Array(u.buffer, u.byteOffset, u.length);
    const [, nv, , groups] = u,
        start = 4 + groups * 3,
        io = start + nv * 16;
    const remap = new Int32Array(nv);
    const bounds = new Bounds();
    for (let j = 0; j < groups; j++) {
        if (plaza && j > 3) continue;
        const [slot, a, b] = u.subarray(4 + j * 3, 7 + j * 3);
        if (b <= a) continue;
        let count = 0;
        const indices = new Uint32Array(b - a);
        for (let i = a; i < b; i++) {
            const v = u[io + i];
            if (!remap[v]) remap[v] = ++count;
            indices[i - a] = remap[v] - 1;
        }
        const p = new Float32Array(3 * count),
            n = new Float32Array(p.length),
            c = new Float32Array(p.length);
        const uv = new Float32Array(count * 2),
            k = new Uint8Array(count),
            alpha = new Uint8Array(count);
        for (let i = a; i < b; i++) {
            const v = u[io + i],
                q = remap[v] - 1;
            if (q < 0) continue;
            remap[v] = 0;
            const t = start + v * 16;
            p[3 * q] = f[t];
            p[3 * q + 1] = -f[t + 1];
            p[3 * q + 2] = f[t + 2];
            n[3 * q] = f[t + 3];
            n[3 * q + 1] = -f[t + 4];
            n[3 * q + 2] = f[t + 5];
            uv[2 * q] = f[t + 6];
            uv[2 * q + 1] = f[t + 7];
            const color = u[t + 8],
                div = plaza ? 255 : 127.5;
            c[3 * q] = (color & 255) / div;
            c[3 * q + 1] = ((color >>> 8) & 255) / div;
            c[3 * q + 2] = ((color >>> 16) & 255) / div;
            alpha[q] = color >>> 24;
            k[q] = plaza ? [48, 34, 45, 32][slot] : u[t + 9];
        }
        for (let i = 0; i < indices.length; i += 3) {
            const x = indices[i + 1];
            indices[i + 1] = indices[i + 2];
            indices[i + 2] = x;
        }
        const g = geometry(p, n, uv, c, indices);
        bounds.union(meshBounds(g));
        const [color, normal] = meta.materials[slot];
        model.parts.push({ g, k, alpha, mat: { color, normal, kind: k[0] } });
    }
    const numbers = new Float32Array(world.buffer, world.byteOffset, world.byteLength / 4);
    const ints = new Uint32Array(numbers.buffer, numbers.byteOffset, numbers.length);
    const nt = ints[2],
        ne = ints[3];
    model.hits = new Float32Array(19 * nt);
    for (let i = 0; i < nt; i++) {
        const t = i * 19 + 4;
        for (let j = 0; j < 18; j += 3) {
            const at = t + (j % 9 === 3 ? j + 3 : j % 9 === 6 ? j - 3 : j);
            model.hits[i * 19 + j] = numbers[at];
            model.hits[i * 19 + j + 1] = -numbers[at + 1];
            model.hits[i * 19 + j + 2] = numbers[at + 2];
        }
        model.hits[i * 19 + 18] = ints[t + 18];
    }
    for (let i = 0; i < ne; i++) {
        const t = 4 + 19 * nt + 16 * i;
        const e = [...numbers.subarray(t, t + 13), ...ints.subarray(t + 13, t + 16)];
        for (const j of [1, 4, 7, 10]) e[j] *= -1;
        model.edges.push(e);
    }
    model.lights = (meta.lights || []).map(([x, y, ...v]) => [x, -y, ...v]);
    if (prop) {
        // Move scenery authored in district coordinates back onto its pivot.
        const center = bounds.center();
        if (Math.hypot(center.x, center.y) > 5) {
            const d = [center.x, center.y, bounds.min.z];
            for (const { g } of model.parts) translate(g, [-d[0], -d[1], -d[2]]);
            for (let i = 0; i < model.hits.length; i += 19)
                for (let j = 0; j < 9; j++) model.hits[i + j] -= d[j % 3];
            for (const e of model.edges) for (let j = 0; j < 6; j++) e[j] -= d[j % 3];
            for (const l of model.lights) for (let j = 0; j < 3; j++) l[j] -= d[j];
        }
    } else model.meta = meta;
    return model;
}
