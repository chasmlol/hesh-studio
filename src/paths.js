// Lines for the computer's skaters and pedestrians. The game reads them from
// the map's metadata: x, y, z and what to do at each point.
import { Bounds, V, inverse, transform } from './math.js';
import { empty } from './kit.js';

export const actions = {
    skater: [
        [0, 'Ride'],
        [1, 'Trick'],
        [2, 'Grind rail'],
        [3, 'Grind ledge'],
    ],
    ped: [
        [0, 'Walk'],
        [4, 'Wait a moment'],
    ],
};
export const riders = {
    skater: { name: 'Skater path', color: '#4fd8ff', speed: [2, 7.5, 5.4], most: 4 },
    ped: { name: 'Pedestrian path', color: '#ffd45c', speed: [0.9, 3.2, 1.3], most: 8 },
};
export function pathModel(o) {
    const model = empty();
    model.bounds = new Bounds();
    for (const [x, y, z] of o.points) model.bounds.include(new V(x, y, z));
    return model;
}
// Points in world space, with the object's own position taken out.
export function pathFrom(rider, points, loop) {
    const box = new Bounds();
    for (const [x, y, z] of points) box.include(new V(x, y, z));
    const c = box.center();
    c.z = box.min.z;
    return {
        name: riders[rider].name,
        rider,
        loop,
        p: c.toArray(),
        points: points.map(([x, y, z, action]) => [x - c.x, y - c.y, z - c.z, action]),
    };
}
export const worldPoints = (o) => {
    const m = transform(o);
    return o.points.map(([x, y, z, action]) => [...new V(x, y, z).apply(m).toArray(), action]);
};
export const localPoint = (o, v) =>
    v
        .clone()
        .apply(inverse(transform(o)))
        .toArray();

// The closest grind line within reach, for a click on a rail or an edge.
export function nearGrind(lines, v, reach = 0.35) {
    let best = reach,
        found;
    for (const { a, b, kind } of lines) {
        const d = b.clone().sub(a),
            length = d.length();
        if (length < 0.5) continue;
        // Stay a little away from the ends.
        const inset = Math.min(0.45, 0.25 / length);
        const t = Math.min(1 - inset, Math.max(inset, v.clone().sub(a).dot(d) / (length * length)));
        const q = a.clone().lerp(b, t),
            gap = q.clone().sub(v).length();
        if (gap < best) {
            best = gap;
            found = { point: q, action: kind === 0 ? 2 : 3 };
        }
    }
    return found;
}
// Everything a mapper should know before pressing Play.
export function pathNotes(o, doc) {
    const notes = [],
        { most } = riders[o.rider];
    const total = doc.items
        .filter((i) => i.type === 'path' && i.rider === o.rider && !i.hidden)
        .reduce((n, i) => n + i.count, 0);
    const who = o.rider === 'skater' ? 'skaters' : 'pedestrians';
    if (total > most) notes.push(`The game shows at most ${most} ${who}. Your paths ask for ${total}.`);
    if (o.rider !== 'skater') return notes;
    const points = worldPoints(o),
        n = points.length,
        grinds = (i) => points[i] && points[i][3] >= 2;
    const gap = (i, j) => Math.hypot(points[i][0] - points[j][0], points[i][1] - points[j][1]);
    for (let i = 0; i < n; i++) {
        if (!grinds(i)) continue;
        const before = o.loop ? (i + n - 1) % n : i - 1,
            after = o.loop ? (i + 1) % n : i + 1;
        if (!grinds(before) && !grinds(after)) {
            notes.push('A grind needs two points: one at each end of the rail or ledge.');
            break;
        }
        const open = grinds(before) ? after : before;
        if (!points[open] || gap(i, open) < 4.4) {
            notes.push('Leave at least 4.5 m of straight ground before and after a grind.');
            break;
        }
    }
    return notes;
}
export function pathData(o) {
    return {
        kind: o.rider,
        loop: !!o.loop,
        count: o.count,
        speed: o.speed,
        points: worldPoints(o).map(([x, y, z, action]) =>
            [x, -y, z, action].map((v) => Math.round(v * 1000) / 1000)
        ),
    };
}
export function validPath(o, num) {
    return (
        Object.hasOwn(riders, o.rider) &&
        typeof (o.loop ?? false) === 'boolean' &&
        Number.isInteger(o.count) &&
        num(o.count, 1, 8) &&
        num(o.speed, 0, 20) &&
        Array.isArray(o.points) &&
        o.points.length >= 2 &&
        o.points.length <= 500 &&
        o.points.every(
            (p) =>
                Array.isArray(p) &&
                p.length === 4 &&
                p.slice(0, 3).every((x) => num(x, -1e5, 1e5)) &&
                actions[o.rider].some(([id]) => id === p[3])
        )
    );
}
