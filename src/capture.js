import { inverse } from './math.js';
import { empty, geometry, games, V, transform } from './kit.js';

// Districts are draw batches. A clip references a box in an installed map,
// so the portable project needn't embed a whole city or copy its textures.
export function validateClip(d) {
    if (
        !d ||
        !Object.hasOwn(games, d.source) ||
        typeof d.name !== 'string' ||
        d.name.length > 100 ||
        !/^clip_[a-f0-9-]+$/.test(d.id)
    )
        throw Error('Invalid captured asset.');
    for (const key of ['p', 'r', 's']) {
        const v = d[key];
        if (
            !Array.isArray(v) ||
            v.length !== 3 ||
            v.some(
                (x) =>
                    !Number.isFinite(x) ||
                    !Number.isFinite(Math.fround(x)) ||
                    (key === 's' && Math.fround(x) <= 0)
            )
        )
            throw Error('Invalid capture dimensions.');
    }
    return { id: d.id, name: d.name, p: d.p, r: d.r, s: d.s, source: d.source, group: 'Captured' };
}
export function addClip(kit, def) {
    const d = validateClip(def);
    kit.defs.set(d.id, d);
    return d;
}
export function capture(source, recipe) {
    const result = empty();
    result.authored = true;
    const local = inverse(transform(recipe));
    const v = new V(),
        offset = new V(...recipe.p);
    const inside = (p, i = 0) => {
        v.fromArray(p, i).apply(local);
        return Math.abs(v.x) <= 1.00001 && Math.abs(v.y) <= 1.00001 && v.z >= -0.00001 && v.z <= 1.00001;
    };
    // Require all corners so roads or structural slabs passing underneath a
    // small prop do not become giant unintended floors in the destination.
    for (const { g, mat, k, alpha } of source.parts) {
        const { position, normal, uv, color } = g.attributes;
        const index = g.index.array,
            used = new Map(),
            indices = [],
            inBox = new Uint8Array(position.count);
        for (let i = 0; i < position.count; i++) inBox[i] = inside(position.array, i * 3);
        for (let i = 0; i < index.length; i += 3) {
            if (!(inBox[index[i]] && inBox[index[i + 1]] && inBox[index[i + 2]])) continue;
            for (let j = 0; j < 3; j++) {
                const id = index[i + j];
                if (!used.has(id)) used.set(id, used.size);
                indices.push(used.get(id));
            }
        }
        if (!indices.length) continue;
        const p = [],
            n = [],
            u = [],
            c = [],
            kind = [],
            opacity = [];
        for (const i of used.keys()) {
            p.push(
                ...v
                    .fromArray(position.array, 3 * i)
                    .sub(offset)
                    .toArray()
            );
            n.push(normal.getX(i), normal.getY(i), normal.getZ(i));
            u.push(uv.getX(i), uv.getY(i));
            c.push(color.getX(i), color.getY(i), color.getZ(i));
            kind.push(k[i]);
            opacity.push(alpha[i]);
        }
        result.parts.push({
            g: geometry(p, n, u, c, indices),
            k: Uint8Array.from(kind),
            alpha: Uint8Array.from(opacity),
            mat,
        });
    }
    if (!result.parts.length)
        throw Error('No complete faces in this box. Enlarge the capture or move it over the scenery.');
    const hits = source.hits;
    for (let i = 0; i < hits.length; i += 19) {
        if (!(inside(hits, i) && inside(hits, i + 3) && inside(hits, i + 6))) continue;
        for (let j = 0; j < 9; j += 3)
            result.hits.push(
                ...v
                    .fromArray(hits, i + j)
                    .sub(offset)
                    .toArray()
            );
        result.hits.push(...hits.subarray(i + 9, i + 19));
    }
    result.hits = Float32Array.from(result.hits);
    for (const e of source.edges)
        if (inside(e) && inside(e, 3)) {
            result.edges.push([
                ...v.fromArray(e).sub(offset).toArray(),
                ...v.fromArray(e, 3).sub(offset).toArray(),
                ...e.slice(6),
            ]);
        }
    for (const l of source.lights)
        if (inside(l)) result.lights.push([...v.fromArray(l).sub(offset).toArray(), ...l.slice(3)]);
    return result;
}
