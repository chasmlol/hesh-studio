import { worldMatrix } from './groups.js';
import { Color, product, normalMatrix } from './math.js';
import { V, rad, transform } from './kit.js';

export const collisionLimit = 2_000_000;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const textureIds = new WeakMap();
function textureId(source) {
    if (!source || typeof source === 'string') return source || '';
    if (!textureIds.has(source)) textureIds.set(source, crypto.randomUUID());
    return textureIds.get(source);
}
export function material(kit, o, part) {
    const preset = kit.materials[o.material || part.style];
    let mat = part.mat;
    if (preset) {
        const [color, normal, kind] = preset;
        mat = { color, normal, kind };
    }
    if (!preset && o.mesh && o.alphaMode && o.alphaMode !== 'source') {
        mat = { ...mat, kind: { mask: 61, blend: 62, opaque: 48 }[o.alphaMode] };
    }
    const tint = new Color(o.tint);
    if (mat.tint) tint.multiply(mat.tint);
    return {
        ...mat,
        tint,
        id: textureId(mat.color) + '|' + textureId(mat.normal) + (mat.kind === 62 ? '|blend' : ''),
    };
}
export function lighting(env) {
    const h = env.hour,
        phase = ((h - 6) * Math.PI) / 12;
    const rise = Math.sin(phase),
        day = clamp((rise + 0.19) * 3.9, 0, 1),
        clear = clamp(rise * 1.75, 0, 1);
    const rgb = (night, warm, noon) =>
        new Color(night).lerp(new Color(warm).lerp(new Color(noon), clear), day).toArray();
    const horizon = rgb(0x444770, 0xffae77, 0xe3e6ec),
        top = rgb(0x101831, 0x5c617e, 0x6398ca);
    const sun = rgb(0x889cd9, 0xff973a, 0xfff1cf);
    const angle = (env.azimuth + 15 * (h - 12)) * rad;
    const alt = (10 + 52 * Math.max(0, rise)) * rad;
    const dir = [Math.cos(angle) * Math.cos(alt), Math.sin(angle) * Math.cos(alt), Math.sin(alt)];
    const power = (0.18 + day * (1.65 + clear)) * env.sun;
    const mist = horizon.map((v) => v * 0.64);
    const ambient = rgb(0x465281, 0x9a7880, 0xb3bfce).map((v) => v * env.ambient);
    const haze = env.fog * 0.00021;
    return {
        dir,
        sun,
        day,
        top,
        horizon,
        power,
        mist,
        haze,
        ambient,
        sky: [dir[0], -dir[1], dir[2], power, ...sun, haze, ...top, 0, ...horizon, 0, ...mist, 0],
    };
}
export function budget(entries) {
    let contacts = 0,
        edges = 0,
        vertices = 0,
        faces = 0;
    for (const entry of entries) {
        const { model } = entry,
            o = entry.effective ?? entry.o;
        if (o.hidden || o.capture) continue;
        if (o.solid) edges += (entry.edges ?? model.edges).length;
        const authored = model.authored && !o.meshCollision;
        if (o.solid && authored) contacts += model.hits.length / 19;
        if (!visibleMesh(o)) continue;
        for (const { g } of model.parts) {
            if (o.solid && !authored) contacts += counts(g) / 3;
            if (!o.collisionOnly) {
                vertices += g.attributes.position.count;
                faces += counts(g) / 3;
            }
        }
    }
    return { contacts, edges, vertices, faces };
}
const onlyEditor = new Set(['start', 'light', 'edge']);
export const visibleMesh = (o) => !onlyEditor.has(o.type);
function counts(g) {
    return g.index?.count ?? g.attributes.position.count;
}
const reflection = transform({ s: [1, -1, 1] });
const v = new V(),
    n = new V(),
    a = new V(),
    b = new V(),
    t = new V();
function check(p) {
    if (!(Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) < 2000))
        throw Error('Keep all geometry within 2 km of the origin.');
}
function put(target, i, p) {
    target[i] = p.x;
    target[i + 1] = p.y;
    target[i + 2] = p.z;
}

// KRM2 and SKWD v2 are the same buffers as Web/tools/spots/compile.py.
// One pass budgets both buffers, then writes directly into the final layout.
export function compile(doc, entries, kit, { preview = false, cached = null } = {}) {
    const batches = new Map(),
        physical = [],
        rails = [],
        lamps = [],
        spots = Object.create(null);
    let nv = 0,
        ni = 0,
        nt = 0,
        chain = 0,
        spawn,
        fallBack;
    const bounds = cached?.bounds || [Infinity, Infinity, -Infinity, -Infinity];
    const spans = new Map();
    for (const entry of entries) {
        const { model: m, parent } = entry,
            o = entry.effective ?? entry.o;
        if (o.hidden || o.capture) continue;
        const mat = product(reflection, worldMatrix(entry.o, parent));
        const norm = normalMatrix(mat);
        if (o.type === 'start') {
            const pos = [o.p[0], -o.p[1], o.p[2] + 0.08, -o.r[2] * rad];
            let name = o.name || 'Start',
                i = 2;
            while (Object.hasOwn(spots, name)) name = (o.name || 'Start') + ' ' + i++;
            spots[name] = pos;
            fallBack ??= pos;
            if (o.key === doc.start) spawn = pos;
        }
        addLamps(lamps, m, mat);
        if (o.solid && !preview) {
            const chains = new Map();
            for (const e of entry.edges ?? m.edges) {
                a.fromArray(e).apply(mat);
                b.fromArray(e, 3).apply(mat);
                if (a.clone().sub(b).length() ** 2 < 0.0016) continue;
                t.set(b.x, b.y, b.z).sub(a).normalize();
                n.fromArray(e, 6).apply(norm).normalize();
                n.addScaledVector(t, -n.dot(t)).normalize();
                v.fromArray(e, 9).apply(norm).normalize();
                if (!chains.has(e[15])) chains.set(e[15], ++chain);
                rails.push([
                    ...a.toArray(),
                    ...b.toArray(),
                    ...n.toArray(),
                    ...v.toArray(),
                    clamp(e[12] * o.s[2] * (parent?.s[2] ?? 1), 0.002, 0.25),
                    e[13],
                    o.surface >= 0 ? o.surface : e[14],
                    chains.get(e[15]),
                ]);
            }
            if (m.hits.length && !o.meshCollision) {
                nt += m.hits.length / 19;
                physical.push({ hits: m.hits, mat, norm, surface: o.surface });
            }
        }
        if (!visibleMesh(o)) continue;
        for (const part of m.parts) {
            const { g } = part;
            if (!counts(g)) continue;
            if (!preview && o.solid && (o.meshCollision || (!m.hits.length && !m.authored))) {
                nt += counts(g) / 3;
                physical.push({
                    g,
                    mat,
                    norm,
                    surface: o.surface >= 0 ? o.surface : kit.materials[o.material]?.[3] || 0,
                });
            }
            if (o.collisionOnly) continue;
            if (cached) {
                nv += g.attributes.position.count;
                ni += counts(g);
                continue;
            }
            const style = material(kit, o, part);
            if (parent) style.tint.multiply(new Color(parent.tint));
            if (!batches.has(style.id)) batches.set(style.id, { style, parts: [] });
            batches.get(style.id).parts.push({ key: o.key, part, style, mat, norm, override: !!o.material });
            nv += g.attributes.position.count;
            ni += counts(g);
        }
    }
    spawn ??= fallBack;
    if (!preview && !spawn) throw Error('Add a skater start before playing.');
    if (Object.values(spots).some((p) => p.some((x) => !Number.isFinite(x) || Math.abs(x) >= 2000)))
        throw Error('Move your start inside the map bounds.');
    if (!preview && (!nt || !ni)) throw Error('Add a solid floor or a skateable mesh.');
    if (nv > 2e6 || ni > 6e6)
        throw Error('Reduce the rendered level to two million vertices and two million triangles.');
    if (nt > collisionLimit)
        throw Error(
            'The map has ' +
                nt.toLocaleString() +
                ' collision faces. Studio allows 2,000,000. Disable collision on decoration or add a simpler collision-only mesh.'
        );
    if (rails.length > 25000) throw Error('Hesh allows 25,000 grind segments.');
    if (batches.size > 64)
        throw Error('Hesh uses up to 64 texture pairs per map. Reuse a material or atlas your imports.');
    const header = 4 + 3 * batches.size,
        io = header + 16 * nv;
    const mesh = cached?.mesh ?? new Uint8Array(4 * (io + ni));
    const u = new Uint32Array(mesh.buffer),
        f = new Float32Array(mesh.buffer);
    if (!cached) u.set([0x324d524b, nv, ni, batches.size]);
    const materials = cached?.materials ?? [];
    let vertex = 0,
        index = 0;
    for (const { style, parts } of batches.values()) {
        const slot = materials.push({ id: style.id, color: style.color, normal: style.normal }) - 1,
            first = index;
        for (const { key, part, style, mat, norm, override } of parts) {
            const { g } = part,
                { position, normal, uv, color } = g.attributes;
            const tint = style.tint,
                base = vertex;
            if (preview) {
                if (!spans.has(key)) spans.set(key, []);
                spans.get(key).push({ g, base, offset: header + 16 * base });
            }
            for (let i = 0; i < position.count; i++) {
                const j = header + 16 * vertex++;
                v.fromArray(position.array, 3 * i).apply(mat);
                check(v);
                bounds[0] = Math.min(bounds[0], v.x);
                bounds[1] = Math.min(bounds[1], v.y);
                bounds[2] = Math.max(bounds[2], v.x);
                bounds[3] = Math.max(bounds[3], v.y);
                put(f, j, v);
                n.fromArray(normal.array, 3 * i)
                    .apply(norm)
                    .normalize();
                put(f, j + 3, n);
                f[j + 6] = uv?.getX(i) || 0;
                f[j + 7] = uv?.getY(i) || 0;
                const offset = (j + 8) * 4;
                mesh[offset] = clamp(Math.round(127.5 * tint.r * (color?.getX(i) ?? 1)), 0, 255);
                mesh[offset + 1] = clamp(Math.round(127.5 * tint.g * (color?.getY(i) ?? 1)), 0, 255);
                mesh[offset + 2] = clamp(Math.round(127.5 * tint.b * (color?.getZ(i) ?? 1)), 0, 255);
                mesh[offset + 3] =
                    override || (style.kind === 48 && !part.k) ? 255 : (part.alpha?.[i] ?? 255);
                if (style.kind === 61) u[j + 11] = style.cutoff << 16;
                u[j + 9] = override ? style.kind : (part.k?.[i] ?? style.kind);
                u[j + 10] = 255;
            }
            const idx = g.index?.array;
            for (let j = 0; j < counts(g); j += 3) {
                u[io + index++] = base + (idx ? idx[j] : j);
                u[io + index++] = base + (idx ? idx[j + 2] : j + 2);
                u[io + index++] = base + (idx ? idx[j + 1] : j + 1);
            }
        }
        u.set([slot, first, index], 4 + slot * 3);
    }
    if (preview) {
        const { sky, ambient } = lighting(doc.env);
        if (!ni) {
            // Hiding the final visible object must leave a working sky and grid.
            const stub = new Uint32Array(7 + 48 + 3);
            stub.set([0x324d524b, 3, 3, 1, 0, 0, 3]);
            stub.set([0, 1, 2], 55);
            return {
                mesh: new Uint8Array(stub.buffer),
                materials: [{ id: '|' }],
                spans,
                sky,
                ambient,
                bounds,
                metadata: { lights: lamps },
            };
        }
        return { mesh, materials, spans, sky, ambient, bounds, metadata: { lights: lamps } };
    }
    const world = new Uint8Array(16 + nt * 76 + rails.length * 64);
    const words = new Uint32Array(world.buffer),
        floats = new Float32Array(world.buffer);
    words.set([0x44574b53, 2, nt, rails.length]);
    let off = 4;
    for (const { hits, g, mat, norm, surface } of physical) {
        const total = hits ? hits.length / 19 : counts(g) / 3;
        for (let i = 0; i < total; i++) {
            for (let k = 0; k < 3; k++) {
                const corner = k === 0 ? 0 : 3 - k;
                if (hits) {
                    v.fromArray(hits, 19 * i + 3 * corner);
                    n.fromArray(hits, 19 * i + 9 + 3 * corner);
                } else {
                    const idx = g.index ? g.index.getX(i * 3 + corner) : i * 3 + corner;
                    v.fromArray(g.attributes.position.array, 3 * idx);
                    n.fromArray(g.attributes.normal.array, 3 * idx);
                }
                v.apply(mat);
                check(v);
                put(floats, off + 3 * k, v);
                put(floats, off + 9 + 3 * k, n.apply(norm).normalize());
            }
            words[off + 18] = surface < 0 ? hits[19 * i + 18] : surface;
            off += 19;
        }
    }
    for (const e of rails) {
        floats.set(e.slice(0, 13), off);
        words.set(e.slice(13), off + 13);
        off += 16;
    }
    if (lamps.length > 1024) throw Error('Hesh supports up to 1,024 lights on a map.');
    const { sky, ambient } = lighting(doc.env);
    const metadata = {
        id: 'studio',
        name: doc.title,
        spawn,
        map: bounds,
        spots,
        areas: [{ box: bounds, name: doc.title }],
        range: 36,
        lights: lamps,
        views: {},
        sounds: [{ name: 'amb_city_loop', pos: spawn.slice(0, 3), vol: 0.16 }],
    };
    return {
        metadata,
        world,
        mesh,
        sky,
        ambient,
        materials,
        stats: { vertices: nv, faces: ni / 3, contacts: nt, edges: rails.length },
    };
}

// Undo the byte-plane transform performed by the game's packed.js decoder.
export function encodeMesh(raw) {
    const w = new Uint32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
    let offset = 16 + w[3] * 12;
    const bytes = new Uint8Array(raw.length);
    bytes.set(raw.subarray(0, offset));
    bytes[3] = 51;
    for (const [count, width] of [
        [w[1], 16],
        [w[2], 1],
    ]) {
        for (let c = 0; c < width; c++) {
            let last = 0;
            for (let j = 0; j < count; j++) {
                const current = w[offset / 4 + width * j + c],
                    d = (current - last) | 0,
                    z = (d << 1) ^ (d >> 31);
                last = current;
                const x = offset + 4 * c * count + j;
                bytes[x] = z;
                bytes[x + count] = z >>> 8;
                bytes[x + count * 2] = z >>> 16;
                bytes[x + count * 3] = z >>> 24;
            }
        }
        offset += width * count * 4;
    }
    return bytes;
}

// While dragging, preserve UVs, tint and material words. Rewrite only the
// transformed positions and inverse-transpose normals for this instance.
export function patchObject(build, o, upload, parent) {
    const spans = build.spans.get(o.key);
    if (!spans) return;
    const mat = product(reflection, worldMatrix(o, parent)),
        norm = normalMatrix(mat);
    const f = new Float32Array(build.mesh.buffer);
    for (const { g, base, offset } of spans) {
        const { position, normal } = g.attributes;
        for (let i = 0; i < position.count; i++) {
            const j = offset + i * 16;
            put(f, j, v.fromArray(position.array, i * 3).apply(mat));
            put(
                f,
                j + 3,
                n
                    .fromArray(normal.array, i * 3)
                    .apply(norm)
                    .normalize()
            );
        }
        upload(base, build.mesh.subarray(4 * offset, 4 * offset + position.count * 64));
    }
}

function addLamps(lamps, m, mat) {
    for (const l of m.lights) {
        v.fromArray(l).apply(mat);
        lamps.push([...v.toArray(), Math.max(0.1, l[3]), ...l.slice(4, 8)]);
    }
}
export function lampPositions(entries) {
    const lamps = [];
    for (const { o, model } of entries)
        if (model.lights.length) addLamps(lamps, model, product(reflection, transform(o)));
    return new Float32Array(lamps.flat());
}
