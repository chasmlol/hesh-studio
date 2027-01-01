// One of a few background workers tracing light through the map. The page
// stays responsive, and several of them share the probes between them.
let wasm,
    held = {};
function put(name, array) {
    if (held[name]) wasm.release(held[name]);
    const at = wasm.reserve(Math.max(16, array.byteLength));
    if (!at) throw Error('Not enough memory to light this map.');
    new Uint8Array(wasm.memory.buffer).set(
        new Uint8Array(array.buffer, array.byteOffset, array.byteLength),
        at
    );
    return (held[name] = at);
}
function drop(...names) {
    for (const name of names) {
        if (held[name]) wasm.release(held[name]);
        delete held[name];
    }
}
const jobs = {
    async start({ url }) {
        const none = () => 8;
        const { instance } = await WebAssembly.instantiate(await (await fetch(url)).arrayBuffer(), {
            wasi_snapshot_preview1: new Proxy({}, { get: () => none }),
        });
        wasm = instance.exports;
        wasm._initialize();
    },
    scene({ corners, slots, paint }) {
        wasm.scene(
            put('corners', corners),
            put('slots', slots),
            slots.length,
            put('paint', paint),
            paint.length / 6
        );
        drop('corners', 'slots', 'paint');
    },
    light({ values, lamps }) {
        wasm.light(put('light', values), lamps);
        drop('light');
    },
    reuse({ grid, data, walls }) {
        wasm.reuse(put('bounceGrid', grid), put('bounce', data), put('bounceWalls', walls));
    },
    spots({ grid, first, count }) {
        const out = put('out', new Float32Array(4 * count));
        wasm.spots(put('grid', grid), first, count, out);
        return new Float32Array(wasm.memory.buffer, out, 4 * count).slice();
    },
    place({ spots }) {
        wasm.place(put('spots', spots));
    },
    walls({ grid, first, count }) {
        const out = put('out', new Float32Array(3 * count));
        wasm.walls(put('grid', grid), first, count, out);
        return new Float32Array(wasm.memory.buffer, out, 3 * count).slice();
    },
    probes({ first, count, rays }) {
        const out = put('out', new Float32Array(8 * count));
        wasm.probes(first, count, rays, out);
        return new Float32Array(wasm.memory.buffer, out, 8 * count).slice();
    },
    lamps({ grid, first, count }) {
        const out = put('out', new Float32Array(4 * count));
        wasm.lamps(put('grid', grid), first, count, out);
        return new Float32Array(wasm.memory.buffer, out, 4 * count).slice();
    },
};
onmessage = async ({ data }) => {
    try {
        const result = await jobs[data.job](data);
        postMessage({ id: data.id, result }, result ? [result.buffer] : []);
    } catch (error) {
        postMessage({ id: data.id, error: String(error.message ?? error) });
    }
};
