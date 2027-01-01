// Lights a compiled map: the sky through windows and doors, light bouncing off
// painted walls, glowing surfaces and the shadow of every lamp.
import {
    coarser,
    fillBuried,
    frameOf,
    gridValues,
    lampChannels,
    packLamp,
    packLamps,
    packProbes,
    probeCount,
    sealWalls,
    smoothProbes,
    volumeGrid,
} from './volume.js';

const linear = Float32Array.from({ length: 256 }, (_, i) =>
    i <= 10 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4
);
const averages = new WeakMap(),
    shipped = new Map();
// The average colour of a texture, which is all that a bounce of light needs.
function average(source) {
    if (!source) return Promise.resolve([1, 1, 1, 1]);
    // Forget an imported image as soon as its model is gone.
    const store = typeof source === 'string' ? shipped : averages;
    if (!store.has(source))
        store.set(
            source,
            (async () => {
                const blob =
                    typeof source === 'string'
                        ? await (await fetch('./game/art/' + source + '.webp')).blob()
                        : source;
                const image = await createImageBitmap(blob, {
                    resizeWidth: 16,
                    resizeHeight: 16,
                    resizeQuality: 'medium',
                });
                const ctx = new OffscreenCanvas(16, 16).getContext('2d', { willReadFrequently: true });
                ctx.drawImage(image, 0, 0);
                image.close();
                const { data } = ctx.getImageData(0, 0, 16, 16);
                const sum = [0, 0, 0, 0];
                for (let i = 0; i < data.length; i += 4) {
                    const a = data[i + 3] / 255;
                    for (let k = 0; k < 3; k++) sum[k] += linear[data[i + k]] * a;
                    sum[3] += a;
                }
                return [...sum.slice(0, 3).map((v) => v / Math.max(0.01, sum[3])), sum[3] / 256];
            })().catch((error) => {
                store.delete(source);
                console.warn('No average colour for ' + source, error);
                return [0.5, 0.5, 0.5, 1];
            })
        );
    return store.get(source);
}

const SHEER = new Set([49, 52, 62, 63]); // glass, leaves, blended surfaces and decals
const BRIGHT = new Map([
    [38, 3],
    [43, 2.5],
    [53, 1],
    [54, 1],
    [60, 1.5],
]);

// Read the triangles back from the finished mesh, in world space.
export async function bakeScene({ mesh, materials }) {
    const u = new Uint32Array(mesh.buffer, mesh.byteOffset, mesh.byteLength / 4),
        f = new Float32Array(u.buffer, u.byteOffset, u.length);
    const [, vertices, indices, groups] = u;
    const start = 4 + 3 * groups,
        faces = start + 16 * vertices;
    const tones = await Promise.all(materials.map((m) => Promise.all([average(m.color), average(m.glow)])));
    const corners = new Float32Array(3 * indices),
        slots = new Uint32Array(indices / 3),
        paint = [],
        known = new Map();
    let count = 0;
    for (let g = 0; g < groups; g++) {
        const [slot, first, end] = u.subarray(4 + 3 * g, 7 + 3 * g);
        const [[r, gr, b, opacity], glow] = tones[slot];
        for (let i = first; i < end; i += 3) {
            const v = start + 16 * u[faces + i];
            const kind = u[v + 9] & 255;
            if (SHEER.has(kind) || (opacity < 0.5 && kind !== 48)) continue;
            const tint = u[v + 8];
            const emission = [48, 61].includes(kind) ? u[v + 13] >>> 16 : 0;
            const key = slot + '|' + (tint & 0xfcfcfc) + '|' + kind + '|' + emission;
            let at = known.get(key);
            if (at === undefined) {
                known.set(key, (at = paint.length / 6));
                const colour = [r, gr, b].map((c, k) =>
                    Math.min(0.88, (c * ((tint >>> (8 * k)) & 255)) / 127.5)
                );
                const shine = BRIGHT.get(kind) ?? 0;
                paint.push(
                    ...colour,
                    ...colour.map((c, k) => Math.min(40, c * shine + (glow[k] * emission * 32) / 65535))
                );
            }
            for (let j = 0; j < 3; j++) {
                const p = start + 16 * u[faces + i + j];
                corners.set(f.subarray(p, p + 3), 9 * count + 3 * j);
            }
            slots[count++] = at;
        }
    }
    return {
        corners: corners.slice(0, 9 * count),
        slots: slots.slice(0, count),
        paint: Float32Array.from(paint),
    };
}

// Large backdrops would stretch the grid until it misses every room. When the
// map is wide, follow the detail instead of the outermost corners.
export function playArea({ corners }, bounds) {
    const low = [...bounds.low],
        high = [...bounds.high],
        n = corners.length / 9;
    for (let k = 0; k < 3; k++) {
        if (high[k] - low[k] < (k < 2 ? 170 : 30) || n < 20) continue;
        const step = Math.max(1, Math.floor(n / 20000)),
            at = [];
        for (let i = 0; i < n; i += step) at.push(corners[9 * i + k]);
        at.sort((a, b) => a - b);
        const pad = k < 2 ? 8 : 2;
        low[k] = Math.max(low[k], at[Math.floor(at.length * 0.015)] - pad);
        high[k] = Math.min(high[k], at[Math.floor(at.length * 0.985)] + pad);
    }
    return { low, high };
}

function lightValues({ bake }, lamps, channels) {
    const { dir, sun, low, high, ground } = bake;
    return Float32Array.from([
        ...dir,
        ...sun,
        ...low,
        ...high,
        ...ground,
        ...lamps.flatMap((l, i) => [
            l[0],
            l[1],
            l[2],
            l[3],
            ...[4, 5, 6].map((k) => l[k] * l[7]),
            channels[i],
        ]),
    ]);
}

class Cancelled extends Error {}

export class Baker {
    constructor(url = './kit/bake.wasm') {
        this.url = new URL(url, document.baseURI).href;
        this.turn = 0;
        // Leave room for the renderer, the system and whatever else is open.
        this.count = Math.min(6, Math.max(1, Math.floor((navigator.hardwareConcurrency || 4) / 2) - 1));
    }
    async workers() {
        if (!this.pool) {
            this.pool = Promise.all(
                Array.from({ length: this.count }, async () => {
                    const worker = new Worker(new URL('./bake-worker.js', import.meta.url), {
                        type: 'module',
                    });
                    const waiting = new Map();
                    let next = 0;
                    worker.onmessage = ({ data }) => {
                        const { resolve, reject } = waiting.get(data.id);
                        waiting.delete(data.id);
                        if (data.error) reject(Error(data.error));
                        else resolve(data.result);
                    };
                    worker.onerror = (event) => {
                        for (const { reject } of waiting.values())
                            reject(Error(event.message || 'Lighting failed'));
                        waiting.clear();
                    };
                    const call = (job, data = {}) =>
                        new Promise((resolve, reject) => {
                            const id = next++;
                            waiting.set(id, { resolve, reject });
                            worker.postMessage({ id, job, ...data });
                        });
                    await call('start', { url: this.url });
                    return { call };
                })
            );
            this.pool.catch(() => (this.pool = null));
        }
        return this.pool;
    }
    cancel() {
        this.turn++;
    }
    // Resolves to undefined when a newer request has taken over.
    async run(build, { quality = 1, progress = () => {} } = {}) {
        const turn = ++this.turn;
        const check = () => {
            if (this.turn !== turn) throw new Cancelled();
        };
        // One bake at a time. The previous one stops within a few blocks.
        const before = this.busy;
        let done;
        this.busy = new Promise((resolve) => (done = resolve));
        try {
            await before;
            check();
            return await this.bake(build, quality, progress, check);
        } catch (error) {
            if (!(error instanceof Cancelled)) throw error;
        } finally {
            done();
        }
    }
    async bake(build, quality, progress, check) {
        let pool = await this.workers();
        check();
        // Every worker holds its own copy of the map.
        const faces = new Uint32Array(build.mesh.buffer, build.mesh.byteOffset, 4)[2] / 3;
        if (faces > 1e6) pool = pool.slice(0, Math.max(1, Math.round(4e6 / faces)));
        const all = (job, data) => Promise.all(pool.map((w) => w.call(job, data)));
        if (this.scene?.mesh !== build.mesh || build.moved) {
            const scene = await bakeScene(build);
            check();
            this.scene = null;
            await all('scene', scene);
            this.scene = { mesh: build.mesh, area: playArea(scene, build.bounds) };
            build.moved = false;
            check();
        }
        const lamps = build.metadata.lights;
        const channels = lampChannels(lamps);
        await all('light', { values: lightValues(build, lamps, channels), lamps: lamps.length });
        check();
        const grid = volumeGrid(this.scene.area.low, this.scene.area.high, {
            budget: 60000 * quality,
            finest: quality > 1 ? 0.55 : 0.7,
        });
        const rough = coarser(grid);
        const total = probeCount(grid) + probeCount(rough) + (lamps.length ? probeCount(grid) * 0.2 : 0);
        let finished = 0;
        const each = async (job, target, width, cost, extra) => {
            const values = gridValues(target),
                n = probeCount(target),
                out = new Float32Array(width * n),
                block = Math.max(64, Math.min(768, Math.ceil(n / (pool.length * 12))));
            let next = 0;
            await Promise.all(
                pool.map(async (worker) => {
                    while (next < n) {
                        const first = next,
                            count = Math.min(block, n - first);
                        next += count;
                        out.set(
                            await worker.call(job, { grid: values, first, count, ...extra }),
                            width * first
                        );
                        check();
                        finished += count * cost;
                        progress(Math.min(1, finished / total));
                    }
                })
            );
            return out;
        };
        const valid = (data) => (i) => data[8 * i + 7] > 0.5;
        await all('place', { spots: await each('spots', rough, 4, 0) });
        const between = await each('walls', rough, 3, 0);
        await all('reuse', {
            grid: gridValues(rough),
            data: new Float32Array(8 * probeCount(rough)),
            walls: between,
        });
        const first = await each('probes', rough, 8, 1, { rays: 96 });
        const open = valid(first.slice());
        sealWalls(between, rough.size, open);
        fillBuried(first, rough.size, 8, open);
        for (let i = 7; i < first.length; i += 8) first[i] = 1;
        await all('reuse', { grid: gridValues(rough), data: first, walls: between });
        check();
        await all('place', { spots: await each('spots', grid, 4, 0) });
        const rays = Math.round(Math.min(400, Math.max(64, (12e6 * quality) / probeCount(grid))));
        let probes = await each('probes', grid, 8, 1, { rays });
        const good = valid(probes.slice());
        const walls = await each('walls', grid, 3, 0);
        sealWalls(walls, grid.size, good);
        fillBuried(probes, grid.size, 8, good);
        for (let pass = 0; pass < 2; pass++) probes = smoothProbes(probes, walls, grid.size);
        let seen = new Float32Array(4 * probeCount(grid)).fill(1);
        if (lamps.length) {
            seen = await each('lamps', grid, 4, 0.2);
            fillBuried(seen, grid.size, 4, good);
        }
        return {
            frame: frameOf(build.casters, grid),
            probes: packProbes(grid, probes, walls, build.bake.least),
            lamps: packLamps(grid, seen),
            lights: lamps.map((l, i) => packLamp(l, channels[i])),
            grid,
            raw: probes,
            walls,
        };
    }
}
