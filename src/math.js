// Right-handed editor space in metres, Z up. Matrices are the four
// three-component columns of an affine map, including the translation.
export const rad = Math.PI / 180;
export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export class V {
    constructor(x = 0, y = 0, z = 0) {
        this.set(x, y, z);
    }
    set(x, y, z) {
        this.x = x;
        this.y = y;
        this.z = z;
        return this;
    }
    clone() {
        return new V(this.x, this.y, this.z);
    }
    fromArray(a, i = 0) {
        return this.set(a[i], a[i + 1], a[i + 2]);
    }
    toArray() {
        return [this.x, this.y, this.z];
    }
    add(v) {
        return this.addScaledVector(v, 1);
    }
    sub(v) {
        return this.addScaledVector(v, -1);
    }
    lerp(v, s) {
        return this.scale(1 - s).addScaledVector(v, s);
    }
    addScaledVector(v, s) {
        this.x += s * v.x;
        this.y += s * v.y;
        this.z += s * v.z;
        return this;
    }
    scale(t) {
        this.x *= t;
        this.y *= t;
        this.z *= t;
        return this;
    }
    dot(v) {
        return this.x * v.x + this.y * v.y + this.z * v.z;
    }
    cross(v) {
        return new V(this.y * v.z - this.z * v.y, this.z * v.x - this.x * v.z, this.x * v.y - this.y * v.x);
    }
    length() {
        return Math.sqrt(this.dot(this));
    }
    normalize() {
        return this.scale(1 / (this.length() || 1));
    }
    apply(m, w = 1) {
        const { x, y, z } = this;
        return this.set(
            m[0] * x + m[3] * y + m[6] * z + w * m[9],
            m[1] * x + m[4] * y + m[7] * z + w * m[10],
            m[2] * x + m[5] * y + m[8] * z + w * m[11]
        );
    }
}
export const axis = (i) => new V(+(i === 0), +(i === 1), +(i === 2));
export function transform({ p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1] } = {}) {
    const [x, y, z] = r.map((a) => a * rad);
    const a = Math.cos(x),
        b = Math.sin(x),
        c = Math.cos(y),
        d = Math.sin(y),
        e = Math.cos(z),
        f = Math.sin(z);
    return [
        e * c * s[0],
        f * c * s[0],
        -d * s[0],
        (e * d * b - f * a) * s[1],
        (f * d * b + e * a) * s[1],
        c * b * s[1],
        (e * d * a + f * b) * s[2],
        (f * d * a - e * b) * s[2],
        c * a * s[2],
        ...p,
    ];
}
export function angles(m) {
    const y = Math.asin(clamp(-m[2], -1, 1));
    return Math.abs(m[2]) < 0.99999999
        ? [Math.atan2(m[5], m[8]) / rad, y / rad, Math.atan2(m[1], m[0]) / rad]
        : [0, y / rad, Math.atan2(-m[3], m[4]) / rad];
}
export function product(left, right) {
    const out = [];
    for (let i = 0; i < 12; i += 3)
        out.push(
            ...new V()
                .fromArray(right, i)
                .apply(left, +(i === 9))
                .toArray()
        );
    return out;
}
export const determinant = (m) =>
    m[0] * (m[4] * m[8] - m[5] * m[7]) +
    m[1] * (m[5] * m[6] - m[3] * m[8]) +
    m[2] * (m[3] * m[7] - m[4] * m[6]);
export function normalMatrix(m) {
    const a = new V().fromArray(m),
        b = new V().fromArray(m, 3),
        c = new V().fromArray(m, 6);
    const det = determinant(m);
    if (!Number.isFinite(det) || Math.abs(det) < 1e-16) throw Error('A model has a zero or invalid scale.');
    return [
        ...b
            .cross(c)
            .scale(1 / det)
            .toArray(),
        ...c
            .cross(a)
            .scale(1 / det)
            .toArray(),
        ...a
            .cross(b)
            .scale(1 / det)
            .toArray(),
        0,
        0,
        0,
    ];
}
export function inverse(m) {
    const n = normalMatrix(m);
    const result = [n[0], n[3], n[6], n[1], n[4], n[7], n[2], n[5], n[8], 0, 0, 0];
    result.splice(9, 3, ...new V().fromArray(m, 9).apply(result).scale(-1).toArray());
    return result;
}
const linear = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const gamma = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
export class Color {
    constructor(r, g, b) {
        if (g === undefined) {
            const hex = typeof r === 'string' ? parseInt(r.slice(1), 16) : r;
            [r, g, b] = [16, 8, 0].map((k) => linear(((hex >> k) & 255) / 255));
        }
        Object.assign(this, { r, g, b });
    }
    static srgb(c) {
        return new Color(...c.map(linear));
    }
    getHexString() {
        return this.toArray()
            .map((x) =>
                Math.round(clamp(gamma(x), 0, 1) * 255)
                    .toString(16)
                    .padStart(2, '0')
            )
            .join('');
    }
    multiply(c) {
        this.r *= c.r;
        this.g *= c.g;
        this.b *= c.b;
        return this;
    }
    lerp(c, t) {
        this.r += (c.r - this.r) * t;
        this.g += (c.g - this.g) * t;
        this.b += (c.b - this.b) * t;
        return this;
    }
    toArray() {
        return [this.r, this.g, this.b];
    }
}
export class Bounds {
    min = new V(Infinity, Infinity, Infinity);
    max = new V(-Infinity, -Infinity, -Infinity);
    include({ x, y, z }) {
        const { min, max } = this;
        min.x = Math.min(min.x, x);
        min.y = Math.min(min.y, y);
        min.z = Math.min(min.z, z);
        max.x = Math.max(max.x, x);
        max.y = Math.max(max.y, y);
        max.z = Math.max(max.z, z);
        return this;
    }
    union(other) {
        return this.include(other.min).include(other.max);
    }
    center() {
        return this.min.clone().lerp(this.max, 0.5);
    }
    size() {
        return this.max.clone().sub(this.min);
    }
    corners() {
        return Array.from(
            { length: 8 },
            (_, i) =>
                new V(
                    (i & 1 ? this.max : this.min).x,
                    (i & 2 ? this.max : this.min).y,
                    (i & 4 ? this.max : this.min).z
                )
        );
    }
}
