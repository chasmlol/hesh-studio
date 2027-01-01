import { worldMatrix } from './groups.js';
import { geometry } from './geometry.js';
import { Color, product, normalMatrix } from './math.js';
import { V, rad, transform } from './kit.js';
import { decalTargets, projectDecal } from './decals.js';
import { pathData } from './paths.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const textureIds = new WeakMap();
function textureId(source) {
    if (!source || typeof source === 'string') return source || '';
    if (!textureIds.has(source)) textureIds.set(source, crypto.randomUUID());
    return textureIds.get(source);
}
// Roughness and metal of the kit's own sheets. They only have a colour and a
// normal map, drawn for DirectX like everything in the game.
const finishes = {
    steel: [0.42, 0.55],
    rust: [0.78, 0.25],
    lamp: [0.5, 0],
    blank: [0.7, 0],
    os_ply: [0.62, 0],
};
export function material(kit, o, part) {
    const name = o.material || part.style;
    const preset = kit.materials[name];
    let mat = part.mat;
    if (preset) {
        const [color, normal, kind] = preset;
        const [rough, metal] = finishes[name] ?? [0.84, 0];
        mat = { color, normal, kind, rough, metal, bump: 1 };
    }
    if (!preset && o.mesh && o.alphaMode && o.alphaMode !== 'source') {
        mat = { ...mat, kind: { mask: 61, blend: 62, opaque: 48 }[o.alphaMode] };
    }
    const tint = new Color(o.tint);
    if (mat.tint) tint.multiply(mat.tint);
    return {
        ...mat,
        tint,
        id:
            [mat.color, mat.normal, mat.surface, mat.glow].map(textureId).join('|') +
            (layers[mat.kind] ? '|' + mat.kind : '') +
            (mat.order ? '|' + mat.order : ''),
    };
}
// Decals lie on the surfaces below them. Glass and other blended surfaces
// come last, so they never hide a decal on the wall behind.
const layers = { 63: 1, 62: 2, 49: 2 };
const imported = new Set([48, 61, 62, 63]);
// Roughness, metal, bumps and glow in the sixteen bytes read by custom.wgsl.
// Bumps are positive for DirectX normal maps and negative for OpenGL ones.
export function finish(mat, o = {}) {
    const unit = (x) => Math.round(clamp(x, 0, 1) * 65535);
    const rough = clamp((mat.rough ?? 0.8) * (o.rough ?? 1), 0, 1),
        bump = (mat.bump ?? 1) * (o.bump ?? 1) * (o.flip ? -1 : 1);
    return [
        unit(rough) | (unit(mat.metal ?? 0) << 16),
        unit(0.5 + clamp(bump, -4, 4) / 8) | (unit(((mat.power ?? 0) * (o.glow ?? 1)) / 32) << 16),
    ];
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
    // The sky lights an open floor with `ambient`, in the sky's own colours.
    const luma = (c) => 0.27 * c[0] + 0.6 * c[1] + 0.13 * c[2];
    const share = luma(ambient) / Math.max(0.001, (luma(horizon) + 2 * luma(top)) / 3);
    const bake = {
        dir: [dir[0], -dir[1], dir[2]],
        sun: sun.map((v) => v * power),
        low: horizon.map((v) => v * share),
        high: top.map((v) => v * share),
        ground: mist.map((v) => v * share * 0.3),
        // Nobody can build in a pitch black room.
        least: ambient.map((v) => 0.012 + v * 0.03),
    };
    return {
        bake,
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
const onlyEditor = new Set(['start', 'light', 'edge', 'path']);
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
const finite = (x) => Number.isFinite(Math.fround(x));
function check(p) {
    if (!finite(p.x) || !finite(p.y) || !finite(p.z)) throw Error('Invalid geometry coordinates.');
}
// Rust receives each compiled buffer as one wasm32 slice. The source model
// and editable project are independent of that address space.
function payload(bytes, label) {
    if (bytes > 0x7fffffff) throw Error('The compiled ' + label + ' cannot fit in one wasm32 slice.');
    return new Uint8Array(bytes);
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
    const low = [Infinity, Infinity, Infinity],
        high = [-Infinity, -Infinity, -Infinity];
    // The flat ground only catches shadows. Leave it out for sharper ones.
    const casters = { low: [...low], high: [...high] };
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
        for (const whole of m.parts) {
            const part = preview || cached ? whole : trimmed(whole),
                { g } = part;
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
            batches
                .get(style.id)
                .parts.push({ key: o.key, o, part, style, mat, norm, override: !!o.material });
            nv += g.attributes.position.count;
            ni += counts(g);
        }
    }
    spawn ??= fallBack;
    if (!preview && !spawn) throw Error('Add a skater start before playing.');
    if (Object.values(spots).some((p) => !p.every(finite))) throw Error('Invalid start coordinates.');
    if (!preview && (!nt || !ni)) throw Error('Add a solid floor or a skateable mesh.');
    // KRM2 stores a 32-bit slot for each nonempty draw, one or more triangles per slot.
    const header = 4 + 3 * batches.size,
        io = header + 16 * nv;
    const mesh = cached?.mesh ?? payload(4 * (io + ni), 'mesh');
    const u = new Uint32Array(mesh.buffer),
        f = new Float32Array(mesh.buffer);
    if (!cached) u.set([0x324d524b, nv, ni, batches.size]);
    const ordered = [...batches.values()].sort(
        (a, b) =>
            (layers[a.style.kind] ?? 0) - (layers[b.style.kind] ?? 0) ||
            (a.style.order ?? 0) - (b.style.order ?? 0)
    );
    const materials = cached?.materials ?? [];
    let vertex = 0,
        index = 0;
    for (const { style, parts } of ordered) {
        const { id, color, normal, surface, glow } = style;
        const slot = materials.push({ id, color, normal, surface, glow }) - 1,
            first = index;
        for (const { key, o, part, style, mat, norm, override } of parts) {
            const { g } = part,
                { position, normal, uv, color } = g.attributes;
            const flat = o.type === 'ground';
            const tint = style.tint,
                base = vertex,
                [first, second] = finish(style, o);
            if (preview) {
                if (!spans.has(key)) spans.set(key, []);
                spans.get(key).push({ g, base, offset: header + 16 * base });
            }
            for (let i = 0; i < position.count; i++) {
                const j = header + 16 * vertex++;
                v.fromArray(position.array, 3 * i).apply(mat);
                check(v);
                low[0] = Math.min(low[0], v.x);
                low[1] = Math.min(low[1], v.y);
                low[2] = Math.min(low[2], v.z);
                high[0] = Math.max(high[0], v.x);
                high[1] = Math.max(high[1], v.y);
                high[2] = Math.max(high[2], v.z);
                if (!flat) {
                    casters.low[0] = Math.min(casters.low[0], v.x);
                    casters.low[1] = Math.min(casters.low[1], v.y);
                    casters.low[2] = Math.min(casters.low[2], v.z);
                    casters.high[0] = Math.max(casters.high[0], v.x);
                    casters.high[1] = Math.max(casters.high[1], v.y);
                    casters.high[2] = Math.max(casters.high[2], v.z);
                }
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
                const kind = override ? style.kind : (part.k?.[i] ?? style.kind);
                u[j + 9] = kind;
                u[j + 10] = 255;
                if (imported.has(kind)) {
                    u[j + 12] = first;
                    u[j + 13] = second;
                }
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
    if (cached) {
        low.splice(0, 3, ...cached.bounds.low);
        high.splice(0, 3, ...cached.bounds.high);
        Object.assign(casters, cached.casters);
    } else if (!ni) {
        low.fill(-10);
        high.fill(10);
    }
    if (!(casters.low[0] <= casters.high[0])) Object.assign(casters, { low, high });
    const bounds = { low, high };
    const { sky, ambient, bake } = lighting(doc.env);
    if (preview) {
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
                bake,
                bounds,
                casters,
                metadata: { lights: lamps },
            };
        }
        return { mesh, materials, spans, sky, ambient, bake, bounds, casters, metadata: { lights: lamps } };
    }
    const world = payload(16 + nt * 76 + rails.length * 64, 'collision data');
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
    const paths = entries.filter(({ o }) => o.type === 'path' && !o.hidden).map(({ o }) => pathData(o));
    const area = [low[0], low[1], high[0], high[1]];
    const metadata = {
        id: 'studio',
        name: doc.title,
        spawn,
        map: area,
        spots,
        areas: [{ box: area, name: doc.title }],
        kind: 5,
        range: 36,
        lights: lamps,
        views: {},
        ...(paths.length && { paths }),
        sounds: [{ name: 'amb_city_loop', pos: spawn.slice(0, 3), vol: 0.16 }],
    };
    return {
        metadata,
        world,
        mesh,
        sky,
        ambient,
        bake,
        bounds,
        casters,
        materials,
        stats: { vertices: nv, faces: ni / 3, contacts: nt, edges: rails.length },
    };
}

// The editor keeps room for a decal to grow while it is dragged. Leave the
// unused corners out of a finished map.
function trimmed(part) {
    if (part.used === undefined || part.used === counts(part.g)) return part;
    const { position, normal, uv } = part.g.attributes,
        n = part.used;
    return {
        ...part,
        g: geometry(position.array.slice(0, 3 * n), normal.array.slice(0, 3 * n), uv.array.slice(0, 2 * n)),
        alpha: part.alpha.slice(0, n),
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

// Press a moving decal onto whatever it passes over.
export function patchDecal(build, entry, entries, upload) {
    const { o } = entry,
        [span] = build.spans.get(o.key) ?? [];
    if (!span) return;
    entry.model = projectDecal(o, entry.model.decal.source, decalTargets(entries), entry.model.decal);
    const [{ g, alpha }] = entry.model.parts,
        mat = product(reflection, transform(o)),
        norm = normalMatrix(mat),
        { position, normal, uv } = g.attributes,
        f = new Float32Array(build.mesh.buffer);
    for (let i = 0; i < position.count; i++) {
        const j = span.offset + i * 16;
        put(f, j, v.fromArray(position.array, i * 3).apply(mat));
        put(
            f,
            j + 3,
            n
                .fromArray(normal.array, i * 3)
                .apply(norm)
                .normalize()
        );
        f[j + 6] = uv.getX(i);
        f[j + 7] = uv.getY(i);
        build.mesh[4 * (j + 8) + 3] = alpha[i];
    }
    upload(span.base, build.mesh.subarray(4 * span.offset, 4 * span.offset + position.count * 64));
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
    return lamps;
}
