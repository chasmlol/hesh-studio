import earcut from 'earcut';
import { Bounds, V, Color, transform, product, determinant, normalMatrix } from './math.js';
import { geometry, bounds, translate } from './geometry.js';
import { empty } from './kit.js';

const bad = (message = 'Invalid mesh data.') => {
    throw Error(message);
};
const up = transform({ r: [90, 0, 0] });
const ensureFinite = (data) => {
    if (!data.every(Number.isFinite)) bad('Invalid model coordinates.');
};

function makePart(matrix, positions, normals, uv, colors, indices, mat) {
    const normal = normalMatrix(matrix),
        xyz = positions instanceof Float32Array ? positions : Float32Array.from(positions);
    const n = normals instanceof Float32Array ? normals : new Float32Array(xyz.length),
        tri = indices instanceof Uint32Array ? indices : Uint32Array.from(indices);
    const p = new V();
    for (let i = 0; i < xyz.length; i += 3) {
        xyz.set(p.fromArray(xyz, i).apply(matrix).toArray(), i);
        if (normals) n.set(p.fromArray(normals, i).apply(normal).normalize().toArray(), i);
    }
    for (let j = 0, mirror = determinant(matrix) < 0; j < tri.length; j += 3) {
        if (mirror) [tri[j], tri[j + 1]] = [tri[j + 1], tri[j]];
        if (normals) continue;
        const i = tri[j] * 3;
        const a = new V().fromArray(xyz, i);
        const face = new V()
            .fromArray(xyz, tri[j + 1] * 3)
            .sub(a)
            .cross(new V().fromArray(xyz, tri[j + 2] * 3).sub(a));
        for (let k = j; k < j + 3; k++) {
            const at = tri[k] * 3;
            n[at] += face.x;
            n[at + 1] += face.y;
            n[at + 2] += face.z;
        }
    }
    if (!normals) for (let i = 0; i < n.length; i += 3) n.set(p.fromArray(n, i).normalize().toArray(), i);
    for (const attr of [xyz, n, uv, colors]) if (attr) ensureFinite(attr);
    return { g: geometry(xyz, n, uv, colors, tri), mat };
}

// Decode progressively so a large OBJ never has to fit in one JS string.
async function* lines(file) {
    const decoder = new TextDecoder();
    let pending = '';
    const chunk = 1024 * 1024;
    for (let start = 0; start < file.size; start += chunk) {
        const bytes = await file.slice(start, start + chunk).arrayBuffer();
        const text = pending + decoder.decode(bytes, { stream: true });
        const end = text.lastIndexOf('\n');
        if (end < 0) {
            pending = text;
            continue;
        }
        const rows = text
            .slice(0, end + 1)
            .replace(/\\\r?\n/g, ' ')
            .split('\n');
        pending = rows.pop() + text.slice(end + 1);
        yield rows;
    }
    yield [pending + decoder.decode()];
}
async function obj(file) {
    const points = [],
        normals = [],
        tex = [],
        colors = [],
        indices = [],
        p = [],
        n = [],
        u = [],
        c = [],
        remap = new Map();
    let hasNormals = true;
    function read(ref, array) {
        const v = Number(ref);
        return array[v < 0 ? array.length + v : v - 1] || bad('Invalid OBJ vertex reference.');
    }
    function vertex(ref) {
        if (remap.has(ref)) return remap.get(ref);
        const [a, b, d] = ref.split('/');
        const id = p.length / 3;
        p.push(...read(a, points));
        u.push(...(b ? read(b, tex) : [0, 0]));
        if (!d) hasNormals = false;
        n.push(...(d ? read(d, normals) : [0, 0, 0]));
        c.push(...read(a, colors));
        remap.set(ref, id);
        return id;
    }
    for await (const rows of lines(file))
        for (const line of rows) {
            const [op, ...args] = line.split('#', 1)[0].trim().split(/\s+/);
            if (op === 'v' || op === 'vn' || op === 'vt') {
                const values = args.map(Number);
                ensureFinite(values);
                if (values.length < (op === 'vt' ? 2 : 3)) bad('Incomplete OBJ vertex.');
                if (op === 'vn') normals.push(values.slice(0, 3));
                if (op === 'vt') tex.push(values.slice(0, 2));
                if (op === 'v') {
                    points.push(values.slice(0, 3));
                    colors.push(values.length >= 6 ? Color.srgb(values.slice(3, 6)).toArray() : [1, 1, 1]);
                }
            }
            if (op !== 'f' || args.length < 3) continue;
            const face = args.map(vertex);
            if (face.length === 3) indices.push(...face);
            else {
                // Triangulate a concave n-gon on its dominant plane. Keep its winding.
                const normal = new V();
                for (let j = 0; j < face.length; j++) {
                    const a = new V().fromArray(p, face[j] * 3),
                        b = new V().fromArray(p, face[(j + 1) % face.length] * 3);
                    normal.add(a.cross(b));
                }
                const xyz = normal.toArray(),
                    mag = xyz.map(Math.abs),
                    axis = mag.indexOf(Math.max(...mag));
                const flat = face.flatMap((i) => [p[3 * i + ((axis + 1) % 3)], p[3 * i + ((axis + 2) % 3)]]);
                const tris = earcut(flat);
                if (xyz[axis] < 0) tris.reverse();
                for (const i of tris) indices.push(face[i]);
            }
        }
    return indices.length
        ? [makePart(up, p, hasNormals ? n : null, u, c, indices, { kind: 48, tint: new Color(0xffffff) })]
        : [];
}

function embedded(uri) {
    if (typeof uri !== 'string' || !/^data:[^,]*;base64,/i.test(uri))
        bad('Pack textures and buffers inside the GLB.');
    const raw = atob(uri.slice(uri.indexOf(',') + 1));
    return Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
}
// Leave images and unused data in the original Blob. Only the JSON and the
// individual attribute ranges being decoded need to be in the JS heap.
async function glbData(file) {
    const v = new DataView(await file.slice(0, 20).arrayBuffer()),
        word = (i) => v.getUint32(i, true);
    if (
        v.byteLength !== 20 ||
        word(0) !== 0x46546c67 ||
        word(4) !== 2 ||
        word(8) !== file.size ||
        20 + word(12) > file.size ||
        word(16) !== 0x4e4f534a
    )
        bad('Use a binary glTF 2.0 (.glb) export.');
    const doc = JSON.parse(await file.slice(20, 20 + word(12)).text());
    if (doc.skins?.length || doc.animations?.length)
        bad('Export a static scene without skinning or animation.');
    for (const key of doc.extensionsRequired || []) {
        if (
            ![
                'KHR_mesh_quantization',
                'KHR_texture_transform',
                'KHR_materials_unlit',
                'EXT_texture_webp',
                'EXT_mesh_gpu_instancing',
            ].includes(key)
        )
            bad('Disable ' + key + ' when exporting the GLB.');
    }
    const offset = 20 + word(12);
    const buffers = [];
    for (const b of doc.buffers || []) {
        let data;
        if (b.uri !== undefined) data = new Blob([embedded(b.uri)]);
        else {
            const header = new DataView(await file.slice(offset, offset + 8).arrayBuffer());
            if (buffers.length || header.byteLength !== 8 || header.getUint32(4, true) !== 0x004e4942)
                bad('Missing GLB binary data.');
            const end = offset + 8 + header.getUint32(0, true);
            if (end > file.size) bad('Incomplete GLB binary data.');
            data = file.slice(offset + 8, end);
        }
        if (!Number.isSafeInteger(b.byteLength) || b.byteLength < 1 || b.byteLength > data.size) bad();
        buffers.push(data.slice(0, b.byteLength));
    }
    function view(index) {
        const spec = doc.bufferViews[index] ?? bad(),
            buf = buffers[spec.buffer] ?? bad(),
            first = spec.byteOffset ?? 0;
        if (
            !Number.isSafeInteger(first) ||
            first < 0 ||
            !Number.isSafeInteger(spec.byteLength) ||
            spec.byteLength <= 0 ||
            spec.byteLength > buf.size - first
        )
            bad();
        return buf.slice(first, first + spec.byteLength);
    }
    const types = {
        5120: ['getInt8', 1, 127],
        5121: ['getUint8', 1, 255],
        5122: ['getInt16', 2, 32767],
        5123: ['getUint16', 2, 65535],
        5125: ['getUint32', 4, 4294967295],
        5126: ['getFloat32', 4, 1],
    };
    // A Blender export often lays out thousands of small mesh streams
    // back to back. Reuse a single read window for adjacent accesses.
    let cache;
    async function range(index, offset, end) {
        const spec = doc.bufferViews[index];
        const buffer = buffers[spec.buffer];
        const start = (spec.byteOffset ?? 0) + offset;
        const length = end - offset;
        if (cache?.buffer !== buffer || start < cache.start || start + length > cache.end) {
            const limit = Math.min(buffer.size, start + Math.max(length, 1024 ** 2));
            const data = await buffer.slice(start, limit).arrayBuffer();
            cache = { buffer, start, end: limit, data };
        }
        return new DataView(cache.data, start - cache.start, length);
    }
    async function values(index, offset, type, size, count, normalized = false) {
        const [get, width, max] = types[type] || bad();
        const bytes = view(index);
        const step = doc.bufferViews[index].byteStride ?? width * size;
        const end = offset + (count - 1) * step + width * size;
        if (
            !Number.isSafeInteger(offset) ||
            offset < 0 ||
            !Number.isSafeInteger(step) ||
            step < width * size ||
            !Number.isSafeInteger(end) ||
            end > bytes.size
        )
            bad('Invalid glTF accessor range.');
        const d = await range(index, offset, end);
        return (i, k) => {
            const x = d[get](step * i + k * width, true);
            return normalized ? Math.max(-1, x / max) : x;
        };
    }
    async function accessor(i, components) {
        const a = doc.accessors[i],
            count = a.count,
            size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
        if (
            !components.includes(size) ||
            !Number.isSafeInteger(count) ||
            count < 1 ||
            count > 0xffffffff ||
            !types[a.componentType]
        )
            bad('Invalid glTF accessor.');
        const get =
            a.bufferView === undefined
                ? () => 0
                : await values(a.bufferView, a.byteOffset ?? 0, a.componentType, size, count, a.normalized);
        const patch = new Map();
        if (a.sparse) {
            const { indices: ix, values: val, count: n } = a.sparse;
            if (!Number.isInteger(n) || n < 1 || n > count) bad();
            const pos = await values(ix.bufferView, ix.byteOffset ?? 0, ix.componentType, 1, n);
            const data = await values(
                val.bufferView,
                val.byteOffset ?? 0,
                a.componentType,
                size,
                n,
                a.normalized
            );
            for (let j = 0; j < n; j++) {
                if (!Number.isInteger(pos(j, 0)) || pos(j, 0) < 0 || pos(j, 0) >= count) bad();
                patch.set(
                    pos(j, 0),
                    Array.from({ length: size }, (_, k) => data(j, k))
                );
            }
        }
        return {
            count,
            size,
            at: (j, k = 0) => {
                if (!Number.isInteger(j) || j < 0 || j >= count) bad('Invalid model index.');
                return patch.get(j)?.[k] ?? get(j, k);
            },
        };
    }
    return { doc, view, accessor };
}
async function packImage(data) {
    const image = await createImageBitmap(data instanceof Blob ? data : new Blob([data]), {
        colorSpaceConversion: 'none',
        premultiplyAlpha: 'none',
    });
    try {
        const scale = Math.min(1, 4096 / Math.max(image.width, image.height));
        const canvas = new OffscreenCanvas(
            Math.max(1, Math.round(image.width * scale)),
            Math.max(1, Math.round(image.height * scale))
        );
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        return await canvas.convertToBlob({ type: 'image/webp', quality: 0.97 });
    } finally {
        image.close();
    }
}
function localMatrix(node) {
    if (node.matrix) {
        if (node.matrix.length !== 16) bad();
        return node.matrix.filter((_, i) => i % 4 !== 3);
    }
    const [x, y, z, w] = node.rotation || [0, 0, 0, 1],
        [a, b, c] = node.scale || [1, 1, 1];
    return [
        (1 - 2 * (y * y + z * z)) * a,
        2 * (x * y + z * w) * a,
        2 * (x * z - y * w) * a,
        2 * (x * y - z * w) * b,
        (1 - 2 * (x * x + z * z)) * b,
        2 * (y * z + x * w) * b,
        2 * (x * z + y * w) * c,
        2 * (y * z - x * w) * c,
        (1 - 2 * (x * x + y * y)) * c,
        ...(node.translation || [0, 0, 0]),
    ];
}
async function glb(file) {
    const { doc, view, accessor } = await glbData(file);
    const textures = new Map(),
        parts = [],
        visited = new Set();
    const nodes = [],
        occurrences = new Map();
    function texture(info) {
        if (!info) return null;
        const t = doc.textures[info.index],
            id = t.extensions?.EXT_texture_webp?.source ?? t.source;
        if (!textures.has(id)) {
            const image = doc.images[id];
            textures.set(
                id,
                packImage(image.uri === undefined ? view(image.bufferView) : embedded(image.uri))
            );
        }
        return textures.get(id);
    }
    async function primitive(def, matrix) {
        if ((def.mode ?? 4) !== 4) bad('Export triangulated static meshes.');
        const a = def.attributes;
        const pos = await accessor(a.POSITION, [3]),
            norm = a.NORMAL === undefined ? null : await accessor(a.NORMAL, [3]);
        const color = a.COLOR_0 === undefined ? null : await accessor(a.COLOR_0, [3, 4]);
        const material = doc.materials?.[def.material] || {},
            pbr = material.pbrMetallicRoughness || {};
        const map = pbr.baseColorTexture || material.normalTexture,
            uvTransform = map?.extensions?.KHR_texture_transform;
        const uvKey = 'TEXCOORD_' + (uvTransform?.texCoord ?? map?.texCoord ?? 0);
        const tex = a[uvKey] === undefined ? null : await accessor(a[uvKey], [2]);
        const [sx, sy] = uvTransform?.scale || [1, 1],
            [dx, dy] = uvTransform?.offset || [0, 0],
            angle = uvTransform?.rotation || 0;
        const idx = def.indices === undefined ? null : await accessor(def.indices, [1]);
        const count = idx?.count ?? pos.count;
        if (count % 3 || [norm, color, tex].some((attr) => attr && attr.count !== pos.count))
            bad('Inconsistent glTF primitive data.');
        const factor = pbr.baseColorFactor ?? [1, 1, 1, 1];
        const mode = material.alphaMode ?? 'OPAQUE';
        // Keep alpha even on OPAQUE imports so the mapper can opt into
        // a cutout or blend for incorrectly tagged Blender materials.
        const alpha = factor[3] !== 1 || color?.size === 4 ? new Uint8Array(pos.count) : null;
        if (
            !['OPAQUE', 'BLEND', 'MASK'].includes(mode) ||
            factor.length !== 4 ||
            !Number.isFinite(factor[3]) ||
            !Number.isFinite(material.alphaCutoff ?? 0.5)
        )
            bad('Invalid GLB material.');
        const p = new Float32Array(pos.count * 3),
            n = norm ? new Float32Array(pos.count * 3) : null,
            u = tex ? new Float32Array(pos.count * 2) : null,
            c = color ? new Float32Array(pos.count * 3) : null,
            tri = new Uint32Array(count);
        for (let j = 0; j < count; j++) {
            const k = idx ? idx.at(j) : j;
            if (!Number.isInteger(k) || k < 0 || k >= pos.count) bad('Invalid glTF index.');
            tri[j] = k;
        }
        for (let i = 0; i < pos.count; i++) {
            for (let j = 0; j < 3; j++) {
                p[3 * i + j] = pos.at(i, j);
                if (norm) n[3 * i + j] = norm.at(i, j);
                if (color) c[3 * i + j] = color.at(i, j);
            }
            if (alpha) {
                const opacity = factor[3] * (color?.size === 4 ? color.at(i, 3) : 1);
                if (!Number.isFinite(opacity)) bad('Invalid vertex alpha.');
                alpha[i] = Math.round(Math.max(0, Math.min(1, opacity)) * 255);
            }
            if (tex) {
                const x = sx * tex.at(i),
                    y = sy * tex.at(i, 1);
                u[i * 2] = dx + x * Math.cos(angle) - y * Math.sin(angle);
                u[i * 2 + 1] = dy + x * Math.sin(angle) + y * Math.cos(angle);
            }
        }
        const tint = (pbr.baseColorFactor || [1, 1, 1, 1]).slice(0, 3);
        if (tint.length !== 3) bad();
        ensureFinite(tint);
        parts.push(
            makePart(matrix, p, norm ? n : null, u, c, tri, {
                kind: mode === 'MASK' ? 61 : mode === 'BLEND' ? 62 : 48,
                cutoff: Math.round(Math.min(1, Math.max(0, material.alphaCutoff ?? 0.5)) * 255),
                tint: new Color(...tint),
                color: await texture(pbr.baseColorTexture),
                normal: await texture(material.normalTexture),
            })
        );
        if (alpha) parts.at(-1).alpha = alpha;
    }
    const queue = (doc.scenes?.[doc.scene ?? 0]?.nodes || []).map((id) => [id, up]).reverse();
    while (queue.length) {
        const [id, parent] = queue.pop();
        if (visited.has(id)) bad('Invalid glTF scene hierarchy.');
        visited.add(id);
        const node = doc.nodes[id],
            matrix = product(parent, localMatrix(node));
        ensureFinite(matrix);
        if (node.mesh !== undefined) {
            const ext = node.extensions?.EXT_mesh_gpu_instancing?.attributes;
            const attrs = [];
            for (const [key, size] of Object.entries({ TRANSLATION: 3, ROTATION: 4, SCALE: 3 }))
                if (ext?.[key] !== undefined)
                    attrs.push([key.toLowerCase(), size, await accessor(ext[key], [size])]);
            const count = attrs[0]?.[2].count ?? 1;
            if (attrs.some(([, , data]) => data.count !== count)) bad('Inconsistent instance data.');
            for (let i = 0; i < count; i++) {
                const tr = {};
                for (const [key, size, data] of attrs)
                    tr[key] = Array.from({ length: size }, (_, j) => data.at(i, j));
                const world = attrs.length ? product(matrix, localMatrix(tr)) : matrix;
                const mesh = doc.meshes[node.mesh];
                const name = String(node.name || mesh.name || 'Mesh ' + (node.mesh + 1)).slice(0, 125);
                const occurrence = (occurrences.get(name) ?? 0) + 1;
                occurrences.set(name, occurrence);
                const first = parts.length;
                for (const def of mesh.primitives) await primitive(def, world);
                if (parts.length > first)
                    nodes.push({
                        id: occurrence + '/' + name,
                        name: name + (occurrence > 1 ? ' (' + occurrence + ')' : ''),
                        parts: parts.slice(first),
                    });
            }
        }
        for (let i = (node.children?.length ?? 0) - 1; i >= 0; i--) queue.push([node.children[i], matrix]);
    }
    return { parts, nodes };
}
export async function importModel(file) {
    const result = empty();
    if (/\.obj$/i.test(file.name)) result.parts = await obj(file);
    else Object.assign(result, await glb(file));
    if (!result.parts.length) bad('No static mesh found in this file.');
    const box = new Bounds();
    for (const { g } of result.parts) box.union(bounds(g));
    const center = box.center();
    for (const { g } of result.parts) translate(g, [-center.x, -center.y, -box.min.z]);
    // Keep the shared, centred file mesh for asset previews. Each scene
    // node owns only a local position stream. Textures, indices and other
    // attributes remain shared between the preview and every placed copy.
    if (result.nodes) {
        result.meshes = new Map();
        for (const node of result.nodes) {
            const box = new Bounds();
            for (const { g } of node.parts) box.union(bounds(g));
            const pivot = box.center();
            pivot.z = box.min.z;
            const model = empty();
            model.name = node.name;
            model.origin = pivot.toArray();
            for (const part of node.parts) {
                const { position, normal, uv, color } = part.g.attributes;
                const g = geometry(
                    position.array.slice(),
                    normal.array,
                    uv?.array,
                    color?.array,
                    part.g.index?.array
                );
                translate(
                    g,
                    model.origin.map((x) => -x)
                );
                model.parts.push({ ...part, g });
            }
            result.meshes.set(node.id, model);
        }
        delete result.nodes;
    }
    return result;
}
