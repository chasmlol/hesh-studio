import { V, Bounds } from './math.js';
import { bounds } from './geometry.js';

// Match shared positions across Blender's UV seams, hard normals and materials.
// Only exposed top/side pairs can become ledges. Flat triangulation diagonals
// must never stop wheels or attract a grind.
const pointKey = (p) => [p.x, p.y, p.z].map((x) => Math.round(x * 1000)).join(',');
const segmentKey = (a, b) => (a < b ? a + ';' + b : b + ';' + a);
const up = new V(0, 0, 1);
function triangles(model, visit) {
    const a = new V(),
        b = new V(),
        c = new V(),
        ab = new V(),
        ac = new V();
    for (const { g } of model.parts) {
        const p = g.attributes.position.array,
            ix = g.index?.array;
        const count = ix?.length ?? p.length / 3;
        for (let i = 0; i < count; i += 3) {
            a.fromArray(p, 3 * (ix ? ix[i] : i));
            b.fromArray(p, 3 * (ix ? ix[i + 1] : i + 1));
            c.fromArray(p, 3 * (ix ? ix[i + 2] : i + 2));
            ab.set(b.x - a.x, b.y - a.y, b.z - a.z);
            ac.set(c.x - a.x, c.y - a.y, c.z - a.z);
            const n = ab.cross(ac);
            if (n.length() > 1e-8) visit(a, b, c, n.normalize());
        }
    }
}

function ledges(model, automatic = false) {
    const sides = new Map(),
        found = [];
    function side(a, b, n) {
        const d = b.clone().sub(a);
        if (d.length() < 0.12 || Math.abs(d.normalize().z) > 0.62 || d.cross(n).z < 0.62) return;
        const key = segmentKey(pointKey(a), pointKey(b));
        sides.set(key, up.cross(d).normalize());
    }
    triangles(model, (a, b, c, n) => {
        if (n.z > 0.6 || n.z < -0.45) return;
        side(a, b, n);
        side(b, c, n);
        side(c, a, n);
    });
    if (!sides.size) return found;
    const ends = new Map();
    function top(a, b, n) {
        if (a.clone().sub(b).length() < 0.12) return;
        const start = pointKey(a),
            end = pointKey(b),
            key = segmentKey(start, end);
        const out = sides.get(key);
        if (!out) return;
        sides.delete(key);
        const d = b.clone().sub(a).normalize();
        // Winding of the upper face runs opposite the side's upper edge.
        if (d.cross(out).z > 0) [a, b] = [b, a];
        const line = { a: a.clone(), b: b.clone(), out, n, start: pointKey(a), end: pointKey(b) };
        found.push(line);
        for (const key of [line.start, line.end]) {
            if (!ends.has(key)) ends.set(key, []);
            ends.get(key).push(line);
        }
    }
    triangles(model, (a, b, c, n) => {
        if (n.z < 0.72) return;
        top(a, b, n);
        top(b, c, n);
        top(c, a, n);
    });
    // Give continuations a shared chain for slides across split faces.
    const lengths = [0];
    let chain = 0;
    for (const line of found) {
        if (line.chain) continue;
        const queue = [line];
        line.chain = ++chain;
        lengths[chain] = 0;
        while (queue.length) {
            const current = queue.pop();
            lengths[chain] += current.a.clone().sub(current.b).length();
            for (const key of [current.start, current.end])
                for (const other of ends.get(key)) {
                    if (!other.chain && current.out.dot(other.out) > 0.84) {
                        other.chain = chain;
                        queue.push(other);
                    }
                }
        }
    }
    // Short isolated rims on props should not attract the board or consume
    // the map's grind budget. A hand-picked Ledge can still opt in.
    return found
        .filter((line) => !automatic || lengths[line.chain] >= 0.4)
        .map(({ a, b, n, out, chain }) => [
            ...a.toArray(),
            ...b.toArray(),
            ...n.toArray(),
            ...out.toArray(),
            0.014,
            1,
            0,
            chain,
        ]);
}

// Fit a single centreline to narrow flat bars and round tubes. Use the
// highest samples at each end so posts don't drag the rail down to the floor.
function rail(model, force) {
    const box = model.parts.reduce((b, p) => b.union(bounds(p.g)), new Bounds());
    const size = box.size(),
        span = Math.hypot(size.x, size.y);
    if (span < 0.4 || (!force && (span > 40 || size.z < 0.012))) return [];
    let count = 0,
        xx = 0,
        yy = 0,
        xy = 0;
    const center = box.center();
    function points(fn) {
        for (const { g } of model.parts) {
            const p = g.attributes.position.array;
            for (let i = 0; i < p.length; i += 3) fn(p[i] - center.x, p[i + 1] - center.y, p[i + 2]);
        }
    }
    points((x, y) => {
        xx += x * x;
        yy += y * y;
        xy += x * y;
        count++;
    });
    if (!count) return [];
    const angle = 0.5 * Math.atan2(2 * xy, xx - yy),
        u = Math.cos(angle),
        v = Math.sin(angle);
    let lo = Infinity,
        hi = -Infinity,
        left = Infinity,
        right = -Infinity;
    points((x, y) => {
        const t = x * u + y * v,
            s = y * u - x * v;
        lo = Math.min(lo, t);
        hi = Math.max(hi, t);
        left = Math.min(left, s);
        right = Math.max(right, s);
    });
    const width = right - left,
        length = hi - lo;
    const named = /rail|coping|flat[ _-]?bar|hand[ _-]?bar/i.test(model.name);
    if (
        !force &&
        (width > 0.22 ||
            width < 0.008 ||
            length < 4 * width ||
            (!named && (size.z > Math.max(0.22, width * 2.5) || size.z < width * 0.2)))
    )
        return [];
    let z0 = -Infinity,
        z1 = -Infinity;
    const margin = Math.min(0.05, length * 0.04);
    points((x, y, z) => {
        const t = x * u + y * v;
        if (t <= lo + margin) z0 = Math.max(z0, z);
        if (t >= hi - margin) z1 = Math.max(z1, z);
    });
    if (Math.abs(z1 - z0) > 0.72 * length) return [];
    const s = (left + right) / 2;
    const p = (t, z) => [center.x + u * t - v * s, center.y + v * t + u * s, z];
    return [
        [
            ...p(lo, z0),
            ...p(hi, z1),
            0,
            0,
            1,
            0,
            0,
            0,
            Math.max(0.008, Math.min(0.065, width * 0.5)),
            0,
            4,
            1,
        ],
    ];
}
export function meshGrinds(model, mode = 'auto') {
    model.grinds ??= new Map();
    if (!model.grinds.has(mode)) {
        let edges = [];
        if (mode === 'rail' || mode === 'coping') {
            edges = rail(model, true);
            if (mode === 'coping' && edges.length) {
                const e = edges[0],
                    side = new V(e[4] - e[1], e[0] - e[3], 0).normalize();
                e.splice(9, 3, ...side.toArray());
                e[13] = 2;
            }
        } else if (mode === 'ledge') edges = ledges(model);
        else if (
            mode === 'auto' &&
            !/no[_ -]?grind|foliage|debris|trash|ceiling|roof|glass|window|fence|leaf|leaves|poster|decal/i.test(
                model.name
            )
        ) {
            edges = rail(model, false);
            if (!edges.length) edges = ledges(model, true);
        }
        model.grinds.set(mode, edges);
    }
    return model.grinds.get(mode);
}
