// All screen-space controls live above Hesh's surface. Never bake a tool,
// picker, proxy or spawn marker into a playable level or the exported cover.
import { V, axis, transform, Bounds, clamp } from './math.js';
import { worldMatrix } from './groups.js';
import { bounds } from './geometry.js';

const colors = ['#ff5757', '#75e673', '#5ba6ff'];
export const localBounds = (model) =>
    (model.bounds ??= model.parts.reduce((b, p) => b.union(bounds(p.g)), new Bounds()));
const corners = ({ o, model, parent }) => {
    const m = worldMatrix(o, parent);
    return localBounds(model)
        .corners()
        .map((v) => v.apply(m));
};
export function selectionBox(entries) {
    const box = new Bounds();
    for (const entry of entries) for (const v of corners(entry)) box.include(v);
    return box;
}
const distance = (x, y, a, b) => {
    const u = b.x - a.x,
        v = b.y - a.y;
    const t = clamp(((x - a.x) * u + (y - a.y) * v) / (u * u + v * v || 1), 0, 1);
    return Math.hypot(x - a.x - t * u, y - a.y - t * v);
};
export class Overlay {
    constructor(canvas, camera) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.camera = camera;
        this.handles = [];
    }
    resize(w, h) {
        const ratio = Math.min(devicePixelRatio, 2);
        this.canvas.width = Math.round(w * ratio);
        this.canvas.height = Math.round(h * ratio);
        this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        this.ctx.lineCap = 'round';
    }
    line(a, b, color, width = 1) {
        const { ctx, camera } = this;
        let p = camera.project(a),
            q = camera.project(b);
        if (!p && !q) return;
        if (!p || !q) {
            const va = a.clone().sub(camera.eye).dot(camera.forward);
            const vb = b.clone().sub(camera.eye).dot(camera.forward);
            const clip = camera.project(a.clone().lerp(b, (0.04 - va) / (vb - va)));
            if (!clip) return;
            p ??= clip;
            q ??= clip;
        }
        ctx.beginPath();
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(q.x, q.y);
        ctx.stroke();
    }
    grid() {
        const { target, distance } = this.camera;
        const step = distance > 260 ? 10 : distance > 80 ? 5 : 1;
        const x = Math.round(target.x / step) * step,
            y = Math.round(target.y / step) * step,
            d = step * 65;
        for (let i = -65; i <= 65; i++) {
            const a = x + i * step,
                b = y + i * step;
            this.line(
                new V(a, y - d, 0.01),
                new V(a, y + d, 0.01),
                a === 0 ? '#70fc925e' : a % (5 * step) ? '#ffffff26' : '#ffffff4a'
            );
            this.line(
                new V(x - d, b, 0.01),
                new V(x + d, b, 0.01),
                b === 0 ? '#f974675e' : b % (5 * step) ? '#ffffff26' : '#ffffff4a'
            );
        }
    }
    poly(points, color) {
        if (points.some((p) => !p)) return;
        const c = this.ctx;
        c.beginPath();
        for (const p of points) c.lineTo(p.x, p.y);
        c.closePath();
        c.fillStyle = color;
        c.fill();
    }
    box(entry, stroke, fill) {
        const p = corners(entry);
        if (fill)
            for (const face of [
                [0, 1, 3, 2],
                [4, 5, 7, 6],
                [0, 1, 5, 4],
                [2, 3, 7, 6],
                [1, 3, 7, 5],
                [0, 2, 6, 4],
            ])
                this.poly(
                    face.map((i) => this.camera.project(p[i])),
                    fill
                );
        for (let i = 0; i < 8; i++)
            for (const bit of [1, 2, 4]) if (!(i & bit)) this.line(p[i], p[i + bit], stroke, 1.45);
    }
    marker({ o, model, parent, effective }) {
        const { ctx: c, camera } = this;
        const matrix = worldMatrix(o, parent);
        const at = (x, y, z) => new V(x, y, z).apply(matrix);
        if (o.capture) {
            this.box({ o, model }, '#ffad50', '#ff98491c');
            return;
        }
        if ((effective ?? o).collisionOnly) {
            this.box({ o, model, parent }, '#64dfff', '#52c8ff16');
            for (const { g } of model.parts) {
                const coords = g.attributes.position.array,
                    ix = g.index?.array,
                    count = ix?.length ?? coords.length / 3;
                const point = (i) => new V().fromArray(coords, 3 * (ix ? ix[i] : i)).apply(matrix);
                for (let i = 0; i < count; i += 3 * Math.ceil(count / 6000)) {
                    const a = point(i),
                        b = point(i + 1),
                        d = point(i + 2);
                    this.line(a, b, '#77dfff6b');
                    this.line(b, d, '#77dfff6b');
                    this.line(d, a, '#77dfff6b');
                }
            }
            return;
        }
        if (o.type === 'start') {
            const mint = '#78ffcf';
            let prev = at(0.52, 0, 0.055);
            for (let i = 1; i <= 36; i++) {
                const a = (i * Math.PI) / 18,
                    next = at(0.52 * Math.cos(a), 0.52 * Math.sin(a), 0.055);
                this.line(prev, next, mint, 2.5);
                prev = next;
            }
            this.poly(
                [
                    [0.31, -0.25],
                    [0.85, 0],
                    [0.31, 0.25],
                ].map(([x, y]) => camera.project(at(x, y, 0.06))),
                mint
            );
        } else if (o.type === 'edge') {
            const a = at(-o.length / 2, 0, 0),
                b = at(o.length / 2, 0, 0);
            this.line(a, b, '#3a1e14', 5);
            this.line(a, b, '#ff864c', 3);
            for (const v of [a, b]) this.dot(camera.project(v), 4, '#ffb583');
        } else if (o.type === 'light') {
            const p = camera.project(at(0, 0, 0));
            this.dot(p, 8, '#2a241e');
            this.dot(p, 6, o.tint);
            if (p) {
                c.lineWidth = 1.5;
                c.strokeStyle = '#fff';
                c.beginPath();
                c.arc(p.x, p.y, 6, 0, Math.PI * 2);
                c.stroke();
            }
        }
    }
    dot(p, size, color) {
        if (!p) return;
        const c = this.ctx;
        c.beginPath();
        c.arc(p.x, p.y, size, 0, 2 * Math.PI);
        c.fillStyle = color;
        c.fill();
    }
    hit(x, y) {
        let chosen = null,
            best = 9;
        for (const h of this.handles) {
            if (h.i === 3 && Math.hypot(x - h.center.x, y - h.center.y) <= 8) return h;
            if (h.plane) {
                const signs = h.plane.map((p, i) => {
                    const q = h.plane[(i + 1) % 4];
                    return (q.x - p.x) * (y - p.y) - (q.y - p.y) * (x - p.x);
                });
                if (signs.every((n) => n >= 0) || signs.every((n) => n <= 0)) return h;
                continue;
            }
            const d = distance(x, y, h.a, h.b);
            if (d < best) {
                best = d;
                chosen = h;
            }
        }
        return chosen;
    }
    gizmo(selected, mode, hover) {
        this.handles = [];
        if (!selected.length || mode === 'select') return;
        const pivot = new V(),
            c = this.ctx,
            cam = this.camera;
        for (const { o, parent } of selected) pivot.add(new V().fromArray(worldMatrix(o, parent), 9));
        pivot.scale(1 / selected.length);
        const a = cam.project(pivot);
        if (!a) return;
        const size = (a.depth * 80) / cam.focal;
        const basis =
            mode === 'scale' && selected.length === 1
                ? worldMatrix(selected[0].o, selected[0].parent)
                : transform();
        c.save();
        c.shadowBlur = 3;
        c.shadowColor = '#000b';
        if (mode === 'translate') {
            for (let normal = 0; normal < 3; normal++) {
                const direction = axis(normal),
                    u = axis((normal + 1) % 3),
                    v = axis((normal + 2) % 3);
                if (Math.abs(direction.dot(pivot.clone().sub(cam.eye).normalize())) < 0.15) continue;
                const plane = [
                    [0.22, 0.22],
                    [0.46, 0.22],
                    [0.46, 0.46],
                    [0.22, 0.46],
                ].map(([x, y]) =>
                    cam.project(
                        pivot
                            .clone()
                            .addScaledVector(u, x * size)
                            .addScaledVector(v, y * size)
                    )
                );
                if (plane.some((p) => !p)) continue;
                const i = 4 + normal,
                    color = hover === i ? '#ffe66a' : colors[normal];
                this.poly(plane, color + '99');
                c.strokeStyle = color;
                c.lineWidth = 1.4;
                c.stroke();
                this.handles.push({ i, plane, direction, pivot, center: a, a, b: a });
            }
        }
        for (let i = 0; i < 3; i++) {
            const color = hover === i ? '#ffe66a' : colors[i],
                direction = axis(i).apply(basis, 0).normalize();
            const handle = { i, pivot, direction, center: a };
            c.strokeStyle = color;
            c.fillStyle = color;
            c.lineWidth = hover === i ? 4 : 3;
            c.beginPath();
            if (mode === 'rotate') {
                const u = axis((i + 1) % 3),
                    v = axis((i + 2) % 3);
                let last;
                for (let j = 0; j <= 72; j++) {
                    const angle = (Math.PI * j) / 36;
                    const next = cam.project(
                        pivot
                            .clone()
                            .addScaledVector(u, size * 0.82 * Math.cos(angle))
                            .addScaledVector(v, size * 0.82 * Math.sin(angle))
                    );
                    if (last && next) {
                        c.lineTo(next.x, next.y);
                        this.handles.push({ ...handle, a: last, b: next, angle });
                    } else if (next) c.moveTo(next.x, next.y);
                    last = next;
                }
                c.stroke();
                continue;
            }
            const b = cam.project(pivot.clone().addScaledVector(direction, size));
            if (!b || Math.hypot(b.x - a.x, b.y - a.y) < 7) continue;
            this.handles.push({ ...handle, a, b, size });
            c.moveTo(a.x, a.y);
            c.lineTo(b.x, b.y);
            c.stroke();
            if (mode === 'scale') c.fillRect(b.x - 5, b.y - 5, 10, 10);
            else {
                const alpha = Math.atan2(b.y - a.y, b.x - a.x),
                    dx = Math.cos(alpha),
                    dy = Math.sin(alpha);
                this.poly(
                    [
                        { x: b.x + 5 * dx, y: b.y + 5 * dy },
                        { x: b.x - 9 * dx - 5 * dy, y: b.y - 9 * dy + 5 * dx },
                        { x: b.x - 9 * dx + 5 * dy, y: b.y - 9 * dy - 5 * dx },
                    ],
                    color
                );
            }
        }
        if (mode !== 'rotate') {
            this.dot(a, 7, hover === 3 ? '#ffe66a' : '#fff');
            this.handles.unshift({ i: 3, pivot, center: a, a, b: a });
        }
        c.restore();
    }
    draw(view) {
        const { ctx, camera } = this;
        ctx.clearRect(0, 0, camera.width, camera.height);
        if (view.grid.visible) this.grid();
        for (const entry of view.entries) {
            const { o } = entry;
            if (
                o.capture ||
                (entry.effective ?? o).collisionOnly ||
                ['start', 'light', 'edge'].includes(o.type)
            )
                this.marker(entry);
        }
        for (const entry of view.picked) {
            if (entry.o.type !== 'ground') this.box(entry, '#ff782c');
            if (entry.edges?.length && entry.effective.solid) {
                const mat = worldMatrix(entry.o, entry.parent);
                for (const line of entry.edges) {
                    const a = new V().fromArray(line).apply(mat),
                        b = new V().fromArray(line, 3).apply(mat);
                    this.line(a, b, '#17302a', 5);
                    this.line(a, b, '#82f7c6', 2.5);
                }
            }
        }
        this.gizmo(view.selected, view.mode, view.hover);
    }
}
