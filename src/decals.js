// Decals: pictures pressed onto whatever surface lies behind them. Each one is
// a box. Width and height are the picture, its depth reaches into the surface.
// The covered triangles are cut out of the map and drawn again with the picture.
import { Bounds, V, angles, determinant, inverse, normalMatrix, product, rad, transform } from './math.js';
import { geometry } from './geometry.js';
import { empty } from './kit.js';
import { worldMatrix } from './groups.js';
import { Images } from './textures.js';

export const isImage = (name) => /\.(png|jpe?g|webp)$/i.test(name);
export const isDecal = (o) => !!o.decal;
export const DEPTH = 0.3;

// Triangles in groups of 256 with a box around each. Neighbours in a mesh are
// usually neighbours in space, so most groups are skipped with one test.
const GROUP = 768;
const blocks = new WeakMap();
function groupsOf(g) {
    let list = blocks.get(g);
    if (!list) {
        const p = g.attributes.position.array,
            ix = g.index?.array,
            n = ix?.length ?? p.length / 3;
        list = new Float32Array(Math.ceil(n / GROUP) * 6);
        for (let b = 0; b * GROUP < n; b++) {
            const lo = [Infinity, Infinity, Infinity],
                hi = [-Infinity, -Infinity, -Infinity];
            for (let i = b * GROUP; i < Math.min(n, (b + 1) * GROUP); i++) {
                const j = 3 * (ix ? ix[i] : i);
                for (let k = 0; k < 3; k++) {
                    lo[k] = Math.min(lo[k], p[j + k]);
                    hi[k] = Math.max(hi[k], p[j + k]);
                }
            }
            list.set([...lo, ...hi], 6 * b);
        }
        blocks.set(g, list);
    }
    return list;
}
// Does a box in the space of `m` reach the unit cube around the origin?
function reaches(m, lo, hi, at = 0) {
    for (let k = 0; k < 3; k++) {
        let mid = m[9 + k],
            reach = 0.5;
        for (let c = 0; c < 3; c++) {
            const a = lo[at + c],
                b = hi[(hi === lo ? 3 : 0) + at + c];
            mid += (m[3 * c + k] * (a + b)) / 2;
            reach += (Math.abs(m[3 * c + k]) * (b - a)) / 2;
        }
        if (!(Math.abs(mid) <= reach)) return false;
    }
    return true;
}

// Leaves, wire fences, glass and other see-through surfaces carry no decals.
const BARE = new Set([32, 33, 34, 49, 52, 61, 62, 63]);
const carries = ({ o, model, effective }) =>
    !isDecal(o) &&
    !(effective ?? o).hidden &&
    !(effective ?? o).collisionOnly &&
    !o.capture &&
    !['start', 'light', 'edge', 'path'].includes(o.type) &&
    model.parts.length > 0;

// Keep what lies inside the cube. Each corner is x, y, z, normal.
function clip(polygon) {
    for (let k = 0; k < 3 && polygon.length; k++)
        for (const side of [-1, 1]) {
            const out = [];
            for (let i = 0; i < polygon.length; i++) {
                const a = polygon[i],
                    b = polygon[(i + 1) % polygon.length];
                const da = 0.5 - side * a[k],
                    db = 0.5 - side * b[k];
                if (da >= 0) out.push(a);
                if (da >= 0 !== db >= 0) {
                    const t = da / (da - db);
                    out.push(a.map((v, j) => v + (b[j] - v) * t));
                }
            }
            polygon = out;
            if (polygon.length < 3) return [];
        }
    return polygon;
}
function cover(o, targets, flipped) {
    const place = transform(o),
        back = inverse(place),
        turn = inverse(transform({ r: o.r })),
        corners = [];
    const a = new V(),
        b = new V(),
        c = new V(),
        n = new V(),
        side = flipped ? -1 : 1;
    for (const { o: target, model, parent, world } of targets) {
        const m = product(back, world),
            norm = normalMatrix(product(turn, world)),
            turned = determinant(m) < 0 ? -side : side;
        for (const { g, mat, k: kinds } of model.parts) {
            if (BARE.has(mat?.kind) && !target.material && !parent?.material) continue;
            const p = g.attributes.position.array,
                normals = g.attributes.normal?.array,
                ix = g.index?.array,
                count = ix?.length ?? p.length / 3,
                boxes = groupsOf(g);
            for (let block = 0; block * GROUP < count; block++) {
                if (!reaches(m, boxes, boxes, 6 * block)) continue;
                const end = Math.min(count, (block + 1) * GROUP);
                for (let i = block * GROUP; i < end; i += 3) {
                    const ids = ix ? [ix[i], ix[i + 1], ix[i + 2]] : [i, i + 1, i + 2];
                    if (kinds && BARE.has(kinds[ids[0]])) continue;
                    a.fromArray(p, 3 * ids[0]).apply(m);
                    b.fromArray(p, 3 * ids[1]).apply(m);
                    c.fromArray(p, 3 * ids[2]).apply(m);
                    if (
                        Math.min(a.x, b.x, c.x) > 0.5 ||
                        Math.max(a.x, b.x, c.x) < -0.5 ||
                        Math.min(a.y, b.y, c.y) > 0.5 ||
                        Math.max(a.y, b.y, c.y) < -0.5 ||
                        Math.min(a.z, b.z, c.z) > 0.5 ||
                        Math.max(a.z, b.z, c.z) < -0.5
                    )
                        continue;
                    // Facing, in metres. The picture would smear down a steep side.
                    const [sx, sy, sz] = o.s;
                    const e = new V((b.x - a.x) * sx, (b.y - a.y) * sy, (b.z - a.z) * sz),
                        f = new V((c.x - a.x) * sx, (c.y - a.y) * sy, (c.z - a.z) * sz);
                    const face = e.cross(f).normalize().scale(turned);
                    if (face.z < 0.28) continue;
                    const polygon = clip(
                        [a, b, c].map((v, j) => {
                            if (normals)
                                n.fromArray(normals, 3 * ids[j])
                                    .apply(norm)
                                    .normalize()
                                    .scale(side);
                            else n.set(face.x, face.y, face.z);
                            return [v.x, v.y, v.z, n.x, n.y, n.z];
                        })
                    );
                    if (polygon.length < 3) continue;
                    // A hair above the surface, and fading where it turns away.
                    const fade = Math.min(1, (face.z - 0.28) / 0.25);
                    for (const q of polygon) {
                        q[0] += (face.x * 0.0015) / sx;
                        q[1] += (face.y * 0.0015) / sy;
                        q[2] += (face.z * 0.0015) / sz;
                        q.push(fade);
                    }
                    for (let j = 1; j < polygon.length - 1; j++)
                        corners.push(
                            polygon[0],
                            polygon[turned < 0 ? j + 1 : j],
                            polygon[turned < 0 ? j : j + 1]
                        );
                }
            }
        }
    }
    return corners;
}
export function decalTargets(entries) {
    return entries.filter(carries).map((entry) => {
        const { o, model, parent } = entry;
        const world = worldMatrix(o, parent);
        model.bounds ??= model.parts.reduce((box, { g }) => {
            const p = g.attributes.position.array;
            const v = new V();
            for (let i = 0; i < p.length; i += 3) box.include(v.fromArray(p, i));
            return box;
        }, new Bounds());
        const box = new Bounds();
        for (const v of model.bounds.corners()) box.include(v.apply(world));
        return { o, model, parent, world, low: box.min.toArray(), high: box.max.toArray() };
    });
}
// `room` is the number of corners to keep space for. The editor can then move
// a decal around without building the whole map again.
export function projectDecal(o, source, targets, { order = 0, room = 0 } = {}) {
    const back = inverse(transform(o)),
        near = targets.filter((t) => reaches(back, t.low, t.high));
    let corners = cover(o, near, false);
    // A wall made of a single sheet may face the other way.
    if (!corners.length) corners = cover(o, near, true);
    const size = room || Math.max(96, Math.ceil((corners.length * 1.4) / 96) * 96);
    corners.length = Math.min(corners.length, size);
    const p = new Float32Array(size * 3),
        n = new Float32Array(size * 3),
        uv = new Float32Array(size * 2),
        alpha = new Uint8Array(size);
    for (let i = 0; i < size; i++) n[3 * i + 2] = 1;
    for (const [i, q] of corners.entries()) {
        p.set(q.slice(0, 3), 3 * i);
        n.set([q[3] * o.s[0], q[4] * o.s[1], q[5] * o.s[2]], 3 * i);
        uv.set([o.mirror ? 0.5 - q[0] : 0.5 + q[0], 0.5 - q[1]], 2 * i);
        alpha[i] = Math.round(255 * q[6] * (o.opacity ?? 1));
    }
    const model = empty();
    const mat = {
        kind: 63,
        rough: source.rough ?? 0.8,
        metal: 0,
        bump: source.normal ? (source.directx ? 1 : -1) : 0,
        color: source.color,
        normal: source.normal ?? null,
        surface: source.surface ?? null,
        order,
    };
    model.parts.push({ g: geometry(p, n, uv), mat, alpha, used: corners.length });
    model.bounds = new Bounds().include(new V(-0.5, -0.5, -0.5)).include(new V(0.5, 0.5, 0.5));
    model.decal = { source, order, room: size };
    return model;
}

const numbers = new WeakMap();
let counter = 0;
const numberOf = (x) => numbers.get(x) ?? (numbers.set(x, ++counter), counter);
const overlap = (a, b) => [0, 1, 2].every((k) => a.low[k] <= b.high[k] && a.high[k] >= b.low[k]);

// All decals of a map, in the order of the scene list. Later ones lie on top.
export function addDecals(decals, entries, sourceOf, cache = new Map()) {
    if (!decals.length) return cache.clear();
    const targets = decalTargets(entries),
        placed = [],
        used = new Set();
    for (const o of decals) {
        const source = sourceOf(o),
            box = new Bounds(),
            place = transform(o);
        for (let i = 0; i < 8; i++)
            box.include(new V((i & 1) - 0.5, ((i >> 1) & 1) - 0.5, (i >> 2) - 0.5).apply(place));
        const spot = { low: box.min.toArray(), high: box.max.toArray() };
        // Only those which overlap need an order, and with it their own draw.
        spot.order = placed.reduce(
            (top, other) => (overlap(spot, other) ? Math.max(top, other.order + 1) : top),
            0
        );
        placed.push(spot);
        const near = targets.filter((t) => overlap(spot, t));
        const key = JSON.stringify([
            o.p,
            o.r,
            o.s,
            o.opacity,
            o.mirror,
            spot.order,
            numberOf(source),
            near.map((t) => [numberOf(t.model), t.o.material, t.parent?.material, t.world]),
        ]);
        let hit = cache.get(o.key);
        if (hit?.key !== key) {
            hit = { key, model: projectDecal(o, source, near, { order: spot.order }) };
            cache.set(o.key, hit);
        }
        used.add(o.key);
        entries.push({ o, model: hit.model });
    }
    for (const key of cache.keys()) if (!used.has(key)) cache.delete(key);
}

// Face outward from the surface, with the picture upright on a wall. On the
// floor its top points away from the camera.
export function facing(normal, forward, spin = 0) {
    const z = normal.clone().normalize();
    let up = Math.abs(z.z) > 0.85 ? forward.clone() : new V(0, 0, 1);
    up.addScaledVector(z, -up.dot(z));
    if (up.length() < 0.001) up = new V(0, 1, 0).addScaledVector(z, -z.y);
    up.normalize();
    const right = up.cross(z),
        angle = (spin * Math.PI) / 180;
    const x = right.clone().scale(Math.cos(angle)).addScaledVector(up, Math.sin(angle));
    return [...x.toArray(), ...z.cross(x).toArray(), ...z.toArray(), 0, 0, 0];
}
// How far a decal is turned clockwise from upright, and the same decal turned
// to a given angle. It always stays flat on its surface.
const upright = (r) => facing(new V().fromArray(transform({ r }), 6), new V(0, 1, 0));
export function turnOf(r) {
    const level = upright(r),
        x = new V().fromArray(transform({ r }));
    const turn = -Math.atan2(x.dot(new V().fromArray(level, 3)), x.dot(new V().fromArray(level))) / rad;
    return Math.round(turn * 1000) / 1000 || 0;
}
export function turned(r, degrees) {
    return angles(facing(new V().fromArray(transform({ r }), 6), new V(0, 1, 0), -degrees));
}
// The smallest turn which brings `o` from one surface onto another.
export function tilt(matrix, normal) {
    const from = new V().fromArray(matrix, 6).normalize(),
        to = normal.clone().normalize();
    let across = from.cross(to);
    const cos = from.dot(to),
        sin = across.length();
    if (sin < 1e-5) {
        if (cos > 0) return matrix;
        across = new V().fromArray(matrix, 0);
    }
    across.normalize();
    const out = [];
    for (let i = 0; i < 9; i += 3) {
        const v = new V().fromArray(matrix, i);
        out.push(
            ...v
                .clone()
                .scale(cos)
                .addScaledVector(across.cross(v), sin)
                .addScaledVector(across, across.dot(v) * (1 - cos))
                .toArray()
        );
    }
    return [...out, 0, 0, 0];
}

// Pictures from the mapper. A normal and a roughness map may come along.
export async function importPicture(file, { normal, rough, directx } = {}) {
    const files = [file, normal, rough];
    const images = new Images(files.length * 3, async (i) => files[i]);
    const { width, height } = await images.fitted(0);
    return {
        ...empty(),
        picture: true,
        color: await images.plain(0),
        normal: normal ? await images.plain(1) : null,
        surface: rough ? await roughOnly(await images.plain(2)) : null,
        directx: !!directx,
        rough: rough ? 1 : 0.8,
        size: [width / Math.max(width, height), height / Math.max(width, height)],
    };
}
// A grey roughness image also holds grey where the renderer reads occlusion
// and metal. Clear those two.
async function roughOnly(blob) {
    const image = await createImageBitmap(blob),
        canvas = new OffscreenCanvas(image.width, image.height),
        ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    image.close();
    const all = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < all.data.length; i += 4) {
        all.data[i] = 255;
        all.data[i + 2] = 0;
    }
    ctx.putImageData(all, 0, 0);
    return canvas.convertToBlob({ type: 'image/png' });
}
export async function loadDecal(def) {
    const read = async (tail) => {
        const r = await fetch('./kit/decals/' + def.id + tail + '.webp');
        if (!r.ok) throw Error('Missing decal ' + def.name);
        return r.blob();
    };
    const [color, normal, surface] = await Promise.all([
        read(''),
        def.normal ? read('_n') : null,
        def.surface ? read('_s') : null,
    ]);
    return { ...empty(), picture: true, color, normal, surface, rough: def.rough, size: def.size };
}
// "poster.png", "poster_normal.png" and "poster_rough.png" are one decal.
export function pairPictures(files) {
    const stem = (name) => name.replace(/\.[^.]+$/, '');
    const roles = [
        ['normal', /[-_ ](n|nrm|nor|normal|normalgl|normal[-_]?opengl|normaldx|normal[-_]?directx)$/i],
        ['rough', /[-_ ](r|rgh|rough|roughness)$/i],
        ['', /[-_ ](c|col|color|colour|albedo|basecolor|diffuse|d)$/i],
    ];
    const sets = new Map(),
        extra = [];
    for (const file of files) {
        const name = stem(file.name),
            role = roles.find(([, pattern]) => pattern.test(name));
        const base = (role ? name.replace(role[1], '') : name).toLowerCase();
        if (role?.[0]) extra.push([base, role[0], file, /d(x|irectx)$/i.test(name)]);
        else sets.set(base, { file });
    }
    const alone = [];
    for (const [base, role, file, directx] of extra) {
        const set = sets.get(base);
        if (!set) alone.push({ file });
        else {
            set[role] = file;
            if (role === 'normal') set.directx = directx;
        }
    }
    return [...sets.values(), ...alone];
}
