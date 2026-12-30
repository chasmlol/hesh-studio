import { Bounds, V } from './math.js';
import earcut from 'earcut';

// All geometry, including authored Hesh batches, uses indexed or triangle-list
// typed arrays. No scene graph or second graphics context is needed.
class Stream {
    constructor(values, stride) {
        this.array =
            values instanceof Float32Array || values instanceof Uint32Array
                ? values
                : Float32Array.from(values);
        this.count = this.array.length / stride;
        this.stride = stride;
    }
    getX(i) {
        return this.array[i * this.stride];
    }
    getY(i) {
        return this.array[i * this.stride + 1];
    }
    getZ(i) {
        return this.array[i * this.stride + 2];
    }
}
export function geometry(p, n, uv, color, indices) {
    const attributes = { position: new Stream(p, 3) };
    if (n?.length) attributes.normal = new Stream(n, 3);
    if (uv?.length) attributes.uv = new Stream(uv, 2);
    if (color?.length) attributes.color = new Stream(color, 3);
    const index = indices?.length
        ? new Stream(indices instanceof Uint32Array ? indices : Uint32Array.from(indices), 1)
        : null;
    return { attributes, index };
}
export function bounds(g) {
    if (!g.bounds) {
        const box = new Bounds(),
            v = new V(),
            a = g.attributes.position.array;
        for (let i = 0; i < a.length; i += 3) box.include(v.fromArray(a, i));
        g.bounds = box;
    }
    return g.bounds;
}
export function translate(g, delta) {
    const a = g.attributes.position.array;
    for (let i = 0; i < a.length; i += 3) {
        a[i] += delta[0];
        a[i + 1] += delta[1];
        a[i + 2] += delta[2];
    }
    delete g.bounds;
    return g;
}
export function floorMesh(poly, tile) {
    const flat = [],
        holes = [],
        p = [],
        n = [],
        uv = [];
    for (const ring of poly) {
        if (flat.length) holes.push(flat.length / 2);
        for (const [x, y] of ring.slice(0, -1)) {
            flat.push(x, y);
            p.push(x, y, 0);
            n.push(0, 0, 1);
            uv.push(x / tile, -y / tile);
        }
    }
    return geometry(p, n, uv, null, earcut(flat, holes));
}
// Build flat faces with independent UVs and normals at material seams.
class Faces {
    p = [];
    n = [];
    uv = [];
    idx = [];
    face(...points) {
        const start = this.p.length / 3;
        const a = new V(...points[0]),
            b = new V(...points[1]).sub(a),
            c = new V(...points[2]).sub(a);
        const normal = b.cross(c).normalize(),
            u = b.normalize(),
            v = normal.cross(u);
        for (const point of points) {
            const d = new V(...point).sub(a);
            this.p.push(...point);
            this.n.push(...normal.toArray());
            this.uv.push(d.dot(u) / 2, -d.dot(v) / 2);
        }
        for (let i = 2; i < points.length; i++) this.idx.push(start, start + i - 1, start + i);
    }
    mesh() {
        return geometry(this.p, this.n, this.uv, null, this.idx);
    }
}
export function block() {
    const faces = new Faces();
    const corners = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
    ];
    const bottom = corners.map((x) => [...x, 0]),
        top = corners.map((x) => [...x, 1]);
    for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        faces.face(bottom[i], bottom[j], top[j], top[i]);
    }
    faces.face(...top);
    faces.face(...bottom.reverse());
    return faces.mesh();
}
export function roundMesh(type, radius = 1, length = 1) {
    const f = new Faces(),
        steps = type === 'edge' ? 8 : 32;
    const point = (i, r, z) => {
        const a = (i * 2 * Math.PI) / steps,
            x = Math.cos(a) * r,
            y = Math.sin(a) * r;
        return type === 'edge' ? [z - length / 2, x, y] : [x, y, z];
    };
    for (let i = 0; i < steps; i++) {
        const a = point(i, radius, 0),
            b = point(i + 1, radius, 0);
        if (type === 'start') {
            f.face(
                point(i, 0.48, 0.055),
                point(i, 0.56, 0.055),
                point(i + 1, 0.56, 0.055),
                point(i + 1, 0.48, 0.055)
            );
        } else if (type === 'light') {
            f.face(a, b, [0, 0, radius]);
            f.face(b, a, [0, 0, -radius]);
        } else {
            const c = point(i + 1, radius, length),
                d = point(i, radius, length);
            f.face(a, b, c, d);
            f.face(point(0, 0, length), d, c);
            f.face(point(0, 0, 0), b, a);
        }
    }
    if (type === 'start') f.face([0.35, -0.2, 0.06], [0.83, 0, 0.06], [0.35, 0.2, 0.06]);
    return f.mesh();
}
