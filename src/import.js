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
        xyz = Float32Array.from(positions);
    const n = new Float32Array(xyz.length),
        tri = Uint32Array.from(indices);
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

function obj(text) {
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
        if (id >= 2e6) bad('Use up to two million vertices.');
        return id;
    }
    for (const line of text.replace(/\\\r?\n/g, ' ').split('\n')) {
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
        if (indices.length > 6e6) bad('Use up to two million triangles.');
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
function glbData(bytes) {
    const v = new DataView(bytes),
        word = (i) => v.getUint32(i, true);
    if (
        v.byteLength < 24 ||
        word(0) !== 0x46546c67 ||
        word(4) !== 2 ||
        word(8) !== v.byteLength ||
        word(16) !== 0x4e4f534a
    )
        bad('Use a binary glTF 2.0 (.glb) export.');
    const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, word(12))));
    if (doc.skins?.length || doc.animations?.length)
        bad('Export a static scene without skinning or animation.');
    if (doc.nodes?.length > 20000) bad('Split the scene into smaller GLBs.');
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
    const buffers = (doc.buffers || []).map((b, i) => {
        if (b.uri !== undefined) return embedded(b.uri);
        if (i || offset + 8 > bytes.byteLength || word(offset + 4) !== 0x004e4942)
            bad('Missing GLB binary data.');
        return new Uint8Array(bytes, offset + 8, word(offset));
    });
    function view(index) {
        const spec = doc.bufferViews[index],
            buf = buffers[spec.buffer],
            first = spec.byteOffset ?? 0;
        if (
            !Number.isInteger(first) ||
            first < 0 ||
            !Number.isInteger(spec.byteLength) ||
            spec.byteLength <= 0 ||
            first + spec.byteLength > buf.length
        )
            bad();
        return new Uint8Array(buf.buffer, buf.byteOffset + first, spec.byteLength);
    }
    const types = {
        5120: ['getInt8', 1, 127],
        5121: ['getUint8', 1, 255],
        5122: ['getInt16', 2, 32767],
        5123: ['getUint16', 2, 65535],
        5125: ['getUint32', 4, 4294967295],
        5126: ['getFloat32', 4, 1],
    };
    function values(index, offset, type, size, normalized = false) {
        const [get, width, max] = types[type] || bad();
        const bytes = view(index),
            d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const step = doc.bufferViews[index].byteStride || width * size;
        if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(step) || step < width * size)
            bad();
        return (i, k) => {
            const x = d[get](offset + step * i + k * width, true);
            return normalized ? Math.max(-1, x / max) : x;
        };
    }
    function accessor(i, components) {
        const a = doc.accessors[i],
            count = a.count,
            size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
        if (!components.includes(size) || !Number.isInteger(count) || count < 1 || count > 6e6)
            bad('Invalid glTF accessor.');
        const get =
            a.bufferView === undefined
                ? () => 0
                : values(a.bufferView, a.byteOffset ?? 0, a.componentType, size, a.normalized);
        const patch = new Map();
        if (a.sparse) {
            const { indices: ix, values: val, count: n } = a.sparse;
            if (!Number.isInteger(n) || n < 0 || n > count) bad();
            const pos = values(ix.bufferView, ix.byteOffset ?? 0, ix.componentType, 1);
            const data = values(val.bufferView, val.byteOffset ?? 0, a.componentType, size, a.normalized);
            for (let j = 0; j < n; j++)
                patch.set(
                    pos(j, 0),
                    Array.from({ length: size }, (_, k) => data(j, k))
                );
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
    const image = await createImageBitmap(new Blob([data]), {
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
async function glb(bytes) {
    const { doc, view, accessor } = glbData(bytes);
    const textures = new Map(),
        parts = [],
        visited = new Set();
    const nodes = [],
        occurrences = new Map();
    let verts = 0,
        indices = 0;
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
        const pos = accessor(a.POSITION, [3]),
            norm = a.NORMAL === undefined ? null : accessor(a.NORMAL, [3]);
        const color = a.COLOR_0 === undefined ? null : accessor(a.COLOR_0, [3, 4]);
        const material = doc.materials?.[def.material] || {},
            pbr = material.pbrMetallicRoughness || {};
        const map = pbr.baseColorTexture || material.normalTexture,
            uvTransform = map?.extensions?.KHR_texture_transform;
        const uvKey = 'TEXCOORD_' + (uvTransform?.texCoord ?? map?.texCoord ?? 0);
        const tex = a[uvKey] === undefined ? null : accessor(a[uvKey], [2]);
        const [sx, sy] = uvTransform?.scale || [1, 1],
            [dx, dy] = uvTransform?.offset || [0, 0],
            angle = uvTransform?.rotation || 0;
        const idx = def.indices === undefined ? null : accessor(def.indices, [1]);
        const count = idx?.count ?? pos.count;
        if ((indices += count) > 6e6 || count % 3 || (verts += pos.count) > 2e6)
            bad('Split this model into smaller meshes.');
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
    async function visit(id, parent) {
        if (visited.has(id)) bad('Invalid glTF scene hierarchy.');
        visited.add(id);
        const node = doc.nodes[id],
            matrix = product(parent, localMatrix(node));
        ensureFinite(matrix);
        if (node.mesh !== undefined) {
            const ext = node.extensions?.EXT_mesh_gpu_instancing?.attributes;
            const attrs = Object.entries({ TRANSLATION: 3, ROTATION: 4, SCALE: 3 })
                .filter(([key]) => ext?.[key] !== undefined)
                .map(([key, size]) => [key.toLowerCase(), size, accessor(ext[key], [size])]);
            const count = attrs[0]?.[2].count ?? 1;
            if (count > 20000) bad('Too many mesh instances.');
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
                if (nodes.length > 20000) bad('Too many mesh instances.');
            }
        }
        for (const child of node.children || []) await visit(child, matrix);
    }
    for (const id of doc.scenes?.[doc.scene ?? 0]?.nodes || []) await visit(id, up);
    return { parts, nodes };
}
export async function importModel(file) {
    if (file.size > 256 * 1024 ** 2) bad('Keep each import under 256 MB.');
    const result = empty();
    if (/\.obj$/i.test(file.name)) result.parts = obj(await file.text());
    else Object.assign(result, await glb(await file.arrayBuffer()));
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
