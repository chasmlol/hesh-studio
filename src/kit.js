import clip from 'polygon-clipping';
import { Color } from './math.js';
import { block, floorMesh, geometry, roundMesh } from './geometry.js';
export { V, rad, transform } from './math.js';
export { geometry };

export const games = {
    foundry: 'Foundry Underpass',
    b3: 'Parkade B3',
    plaza: 'Westside Plaza',
    osaka: 'Midnight Special',
    lido: 'The Lido',
    sunjay: 'SunJay Warehouse 1',
};
export const surfaces = [
    'Concrete',
    'Tarmac',
    'Brick',
    'Wood',
    'Metal',
    'Grass',
    'Sand',
    'Dirt',
    'Glass',
    'Water',
];
export const special = [
    { id: 'ground', name: 'Ground plane', group: 'Ground' },
    { id: 'start', name: 'Skater start', group: 'Tools' },
    { id: 'light', name: 'Point light', group: 'Tools' },
    { id: 'edge', name: 'Grind line', group: 'Tools' },
    { id: 'path', name: 'Skater path', group: 'Tools', hint: 'A line for a skater to ride' },
    { id: 'path_ped', name: 'Pedestrian path', group: 'Tools', hint: 'A route for people to walk' },
    { id: 'cube', name: 'Block primitive', group: 'Tools' },
    { id: 'cylinder', name: 'Cylinder', group: 'Tools' },
];
export const important = [
    'quarter',
    'rail',
    'funboxledge',
    'stairrail',
    'bank',
    'ledge',
    'kicker',
    'mini',
    'aframerail',
    'roundbowl',
    'pad',
    'jersey',
    'bench',
    'tree',
    'fence',
    'lamp',
    'car',
    'dumpster',
];
export const empty = () => ({ parts: [], hits: [], edges: [], cuts: [], lights: [] });
export function flatPart(g, style = 'blank') {
    return { g, style };
}
export function defaults(def) {
    const base = {
        key: crypto.randomUUID(),
        type: def.id,
        name: def.name,
        p: [0, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        values: (def.params || []).map((p) => p[4]),
        tint: '#ffffff',
        surface: -1,
        solid: true,
    };
    switch (def.id) {
        case 'ground':
            return { ...base, locked: true, material: 'slab', width: 52, depth: 36 };
        case 'start':
            return { ...base, solid: false };
        case 'light':
            return { ...base, tint: '#ffbb74', power: 45, radius: 12, solid: false };
        case 'edge':
            return { ...base, length: 4, radius: 0.03, kind: 0, surface: 4 };
        case 'path':
            return { ...base, solid: false, rider: 'skater', loop: false, count: 1, speed: 0, points: [] };
        case 'cube':
        case 'cylinder':
            return { ...base, material: 'slab' };
    }
    if (def.size) return { ...base, decal: true, solid: false, opacity: 1, s: [...def.size, 0.3] };
    if (def.flags & 64) base.text = 'HESH';
    return base;
}
export async function loadKit(bytes, materials) {
    const noFile = () => 8;
    const {
        instance: { exports: w },
    } = await WebAssembly.instantiate(bytes, {
        wasi_snapshot_preview1: { fd_write: noFile, fd_close: noFile, fd_seek: noFile },
    });
    w._initialize();
    const p = w.list(),
        mem = new Uint8Array(w.memory.buffer);
    const { items, colors } = JSON.parse(new TextDecoder().decode(mem.subarray(p, mem.indexOf(0, p))));
    const palette = colors.map((c) => Color.srgb(c));
    const defs = new Map(
        [...items.map((d, index) => ({ ...d, index })).filter((d) => !(d.flags & 4)), ...special].map((d) => [
            d.id,
            d,
        ])
    );
    const piece = (o) => {
        const d = defs.get(o.type);
        if (!d) throw Error('Unknown part ' + o.type);
        if (d.index == null) return primitive(o);
        const text = new Uint8Array(w.memory.buffer, w.text(), 96);
        text.fill(0);
        new TextEncoder().encodeInto(o.text || 'HESH', text.subarray(0, 95));
        const ptr = w.build(d.index, ...d.params.map((a, i) => o.values?.[i] ?? a[4]));
        const data = new Float32Array(w.memory.buffer, ptr, w.size());
        const result = empty(),
            groups = new Map();
        let off = 4;
        function face(points, normals, col, surf, use) {
            // Hesh uses left-handed metres. The viewport uses right-handed Z up.
            const [a, b, c] = [0, 6, 3];
            const ps = [],
                ns = [];
            for (const j of [a, b, c]) {
                ps.push(points[j], -points[j + 1], points[j + 2]);
                ns.push(normals[j], -normals[j + 1], normals[j + 2]);
            }
            if (use & 2) result.hits.push(...ps, ...ns, surf);
            if (!(use & 1)) return;
            col = col < 2 ? d.paint[col] : col;
            let style = styleFor(surf, col);
            if (!materials[style]) style = 'blank';
            if (o.type === 'container') style = 'rust';
            if (!groups.has(style)) groups.set(style, { p: [], n: [], u: [], c: [] });
            const g = groups.get(style),
                tile = materials[style][4];
            const color = palette[col] || palette[2];
            const strength = style === 'slab' ? 2.2 : style === 'os_ply' ? 1.6 : style === 'steel' ? 1.35 : 1;
            g.p.push(...ps);
            g.n.push(...ns);
            for (let i = 0; i < 9; i += 3) {
                const flat = Math.abs(ns[i + 2]) > 0.65;
                g.u.push(
                    (flat || Math.abs(ns[i + 1]) > 0.65 ? ps[i] : ps[i + 1]) / tile,
                    (flat ? -ps[i + 1] : -ps[i + 2]) / tile
                );
                g.c.push(color.r * strength, color.g * strength, color.b * strength);
            }
        }
        for (let i = 0; i < data[0]; i++, off += 21)
            face(
                data.subarray(off, off + 9),
                data.subarray(off + 9, off + 18),
                data[off + 18],
                data[off + 19],
                data[off + 20]
            );
        for (let i = 0; i < data[1]; i++, off += 16) {
            const e = Array.from(data.subarray(off, off + 16));
            for (const k of [1, 4, 7, 10]) e[k] *= -1;
            result.edges.push(e);
        }
        for (let i = 0; i < data[2]; i++) {
            const count = data[off++],
                col = data[off++],
                surf = data[off++],
                poly = [];
            for (let j = 0; j < count; j++, off += 3) poly.push([data[off], data[off + 1], data[off + 2]]);
            result.cuts.push(poly.map(([x, y]) => [x, -y]));
            if (col >= 0)
                for (let j = 1; j < count - 1; j++)
                    face([...poly[0], ...poly[j], ...poly[j + 1]], [0, 0, 1, 0, 0, 1, 0, 0, 1], col, surf, 3);
        }
        for (let i = 0; i < data[3]; i++, off += 5) {
            const [x, y, z, power, radius] = data.subarray(off, off + 5);
            result.lights.push([x, -y, z, radius, 1, 0.72, 0.45, power * 34]);
        }
        for (const [style, g] of groups) result.parts.push(flatPart(geometry(g.p, g.n, g.u, g.c), style));
        result.hits = Float32Array.from(result.hits);
        return result;
    };
    return { defs, piece, materials };
}
function styleFor(surf, col) {
    if (col >= 48) return 'lamp';
    if (col === 34 || col === 35) return 'steel';
    if ([36, 37, 38, 39, 40, 41].includes(col)) return 'blank';
    if (col === 10) return 'brick';
    if (col === 2 || col === 3 || col === 4) return 'slab';
    if (col === 7 || col === 8 || col === 9) return 'os_ply';
    if (col >= 11 && col <= 29) return 'steel';
    if (surf === 1) return 'asphalt';
    if (surf === 2) return 'brick';
    if (surf === 7) return 'mud';
    return 'blank';
}
function primitive(o) {
    const result = empty();
    const add = (g, style) => result.parts.push(flatPart(g, style));
    if (o.type === 'cube') add(block(), 'slab');
    if (o.type === 'cylinder') add(roundMesh('cylinder'), 'slab');
    if (o.type === 'edge') {
        const r = o.radius;
        add(roundMesh('edge', r, o.length), 'blank');
        result.edges.push([
            -o.length / 2,
            0,
            0,
            o.length / 2,
            0,
            0,
            0,
            0,
            1,
            0,
            o.kind ? -1 : 0,
            0,
            r,
            o.kind,
            o.surface < 0 ? 4 : o.surface,
            1,
        ]);
    }
    if (o.type === 'light') {
        add(roundMesh('light', 0.16), 'lamp');
        result.lights.push([0, 0, 0, o.radius, ...new Color(o.tint).toArray(), o.power]);
    }
    if (o.type === 'start') {
        add(roundMesh('start'), 'blank');
    }
    return result;
}
// Keep visual terrain and skateable terrain identical, including recessed bowls.
export function terrain(o, cuts, tile = 3.7) {
    const w = o.width / 2,
        h = o.depth / 2;
    let polys = [
        [
            [
                [-w, -h],
                [w, -h],
                [w, h],
                [-w, h],
                [-w, -h],
            ],
        ],
    ];
    if (cuts.length) polys = clip.difference(polys, ...cuts.map((r) => [r]));
    const result = empty();
    for (const poly of polys) result.parts.push(flatPart(floorMesh(poly, tile), 'slab'));
    return result;
}
