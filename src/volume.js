// The light volume of a map: a grid of probes, packed into two small images.
// custom.wgsl reads them. All coordinates here are the game's (Y to the right).
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const SIDE = 4096;

// Space the probes evenly over the playable part of the map.
export function volumeGrid(low, high, { budget = 90000, finest = 1.1 } = {}) {
    const lo = low.map((v, k) => v - (k < 2 ? 0.5 : 0.1)),
        hi = high.map((v) => v + 0.6);
    hi[2] = Math.min(Math.max(hi[2], lo[2] + 3), lo[2] + 48);
    let step = finest,
        size;
    for (;;) {
        const cell = [step, step, Math.max(0.8, step * 0.85)];
        size = lo.map((v, k) => Math.max(2, Math.ceil((hi[k] - v) / cell[k]) + 1));
        if (size[0] * size[1] * size[2] <= budget && size[0] <= 256 && size[1] <= 256 && size[2] <= 48) break;
        step *= 1.06;
    }
    const cell = lo.map((v, k) => (hi[k] - v) / (size[k] - 1));
    return { origin: lo, cell, size };
}
// Every second probe. Its light reaches the surfaces seen by the others.
export function coarser({ origin, cell, size }) {
    return {
        origin,
        cell: cell.map((v) => v * 2),
        size: size.map((n) => Math.max(2, Math.ceil((n - 1) / 2) + 1)),
    };
}
export const probeCount = ({ size }) => size[0] * size[1] * size[2];
export const gridValues = ({ origin, cell, size }) => Float32Array.from([...origin, ...cell, ...size]);

// Lay the floors of the grid out side by side. The image has to fit in every
// GPU, so neither side may pass 4096.
export function columnsOf([nx, ny, nz]) {
    let columns = clamp(Math.round(Math.sqrt((nz * ny) / (3 * nx))), 1, nz);
    while (columns > 1 && 3 * columns * nx > SIDE) columns--;
    while (columns < nz && Math.ceil(nz / columns) * ny > SIDE) columns++;
    return columns;
}

// Probes inside a wall have no light of their own. Without this step their
// darkness would bleed out along the floor of every room.
export function fillBuried(data, size, width, valid) {
    const [nx, ny, nz] = size;
    const good = Uint8Array.from({ length: nx * ny * nz }, (_, i) => +valid(i));
    const steps = [1, -1, nx, -nx, nx * ny, -nx * ny];
    for (let pass = 0; pass < 4; pass++) {
        const found = [];
        for (let z = 0, i = 0; z < nz; z++)
            for (let y = 0; y < ny; y++)
                for (let x = 0; x < nx; x++, i++) {
                    if (good[i]) continue;
                    const near = [x < nx - 1, x > 0, y < ny - 1, y > 0, z < nz - 1, z > 0];
                    const sum = new Float32Array(width);
                    let n = 0;
                    for (let k = 0; k < 6; k++) {
                        const j = i + steps[k];
                        if (!near[k] || !good[j]) continue;
                        for (let c = 0; c < width; c++) sum[c] += data[j * width + c];
                        n++;
                    }
                    if (n) found.push([i, sum.map((v) => v / n)]);
                }
        if (!found.length) break;
        for (const [i, v] of found) {
            data.set(v, i * width);
            good[i] = 1;
        }
    }
    return good;
}

// Never read a probe inside a wall where there is a better one next to it.
export function sealWalls(walls, [nx, ny, nz], valid) {
    const steps = [1, nx, nx * ny],
        last = [nx, ny, nz];
    for (let i = 0; i < nx * ny * nz; i++) {
        const at = [i % nx, Math.floor(i / nx) % ny, Math.floor(i / nx / ny)];
        for (let k = 0; k < 3; k++) {
            if (at[k] === last[k] - 1) walls[3 * i + k] = 2;
            else if (valid(i) !== valid(i + steps[k])) walls[3 * i + k] = +valid(i);
            else if (!valid(i)) walls[3 * i + k] = 2;
        }
    }
}

// Small sunny spots reach some probes and miss their neighbours. Even that out,
// but never through a wall.
export function smoothProbes(probes, walls, [nx, ny, nz]) {
    const out = probes.slice(),
        steps = [1, nx, nx * ny],
        last = [nx, ny, nz];
    const sum = new Float32Array(7);
    for (let i = 0; i < nx * ny * nz; i++) {
        const at = [i % nx, Math.floor(i / nx) % ny, Math.floor(i / nx / ny)];
        let weight = 1;
        // Directions count by their brightness.
        const add = (j, w) => {
            const o = 8 * j,
                light = w * (0.27 * probes[o] + 0.6 * probes[o + 1] + 0.13 * probes[o + 2] + 1e-5);
            for (let c = 0; c < 4; c++) sum[c] += probes[o + c] * w;
            for (let c = 4; c < 7; c++) sum[c] += probes[o + c] * light;
            return light;
        };
        sum.fill(0);
        let light = add(i, 1);
        for (let k = 0; k < 3; k++) {
            if (at[k] < last[k] - 1 && walls[3 * i + k] > 1) {
                light += add(i + steps[k], 0.5);
                weight += 0.5;
            }
            if (at[k] > 0 && walls[3 * (i - steps[k]) + k] > 1) {
                light += add(i - steps[k], 0.5);
                weight += 0.5;
            }
        }
        for (let c = 0; c < 4; c++) out[8 * i + c] = sum[c] / weight;
        for (let c = 4; c < 7; c++) out[8 * i + c] = sum[c] / light;
    }
    return out;
}

const byte = (x) => clamp(Math.round(x * 255), 0, 255);
function tiles({ size }, across, write) {
    const [nx, ny, nz] = size,
        columns = columnsOf(size);
    const width = across * columns * nx,
        height = Math.ceil(nz / columns) * ny;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let z = 0, i = 0; z < nz; z++) {
        const left = (z % columns) * nx,
            top = Math.floor(z / columns) * ny;
        for (let y = 0; y < ny; y++)
            for (let x = 0; x < nx; x++, i++)
                write(data, 4 * ((top + y) * width + left + x), i, 4 * columns * nx);
    }
    return { data, width, height };
}
// Left: light from all sides and the share of open sky. Middle: direction.
// Right: the walls on the way to the next probe, up to 250. 255 is open.
export function packProbes(grid, probes, walls, least = [0, 0, 0]) {
    return tiles(grid, 3, (data, at, i, right) => {
        for (let k = 0; k < 3; k++) {
            data[at + k] = byte(Math.sqrt((probes[8 * i + k] + least[k]) / 4));
            data[at + right + k] = byte(clamp(probes[8 * i + 4 + k], -2, 2) / 4 + 0.5);
            const wall = walls ? walls[3 * i + k] : 2;
            data[at + 2 * right + k] = wall > 1 ? 255 : Math.round(wall * 250);
        }
        data[at + 3] = byte(probes[8 * i + 3]);
        data[at + right + 3] = data[at + 2 * right + 3] = 255;
    });
}
export function packLamps(grid, seen) {
    return tiles(grid, 1, (data, at, i) => {
        for (let k = 0; k < 4; k++) data[at + k] = byte(seen[4 * i + k]);
    });
}

// Lamps which reach the same spot need their own shadow. Give each of them
// one of the four channels that its neighbours have left. Lamps further apart
// share a channel.
export function lampChannels(lamps) {
    const result = [];
    for (const [i, a] of lamps.entries()) {
        const load = [0, 0, 0, 0];
        for (let j = 0; j < i; j++) {
            const b = lamps[j];
            const reach = a[3] + b[3] - Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
            if (reach > 0) load[result[j]] += reach;
        }
        result.push(load.indexOf(Math.min(...load)));
    }
    return result;
}
// The renderer reads the channel from the thousands of the lamp's power.
export const packLamp = (lamp, channel) => [...lamp.slice(0, 7), 1000 * channel + clamp(lamp[7], 0, 999)];
export const plainLamp = (lamp) => packLamp(lamp, 4);

// The corners of whatever casts a shadow, for `Renderer.location_look`.
export function frameOf(bounds, grid) {
    return [...bounds.low, ...bounds.high, ...grid.origin, ...grid.cell, ...grid.size, columnsOf(grid.size)];
}
// Until the first bake is ready: an open field under the whole sky.
export function openField(bounds, casters, ambient) {
    const grid = { origin: bounds.low, cell: [1000, 1000, 1000], size: [2, 2, 2] };
    const probes = new Float32Array(8 * 8);
    for (let i = 0; i < 8; i++) probes.set([...ambient.map((v) => v * 0.55), 0.45, 0, 0, 0.8, 1], 8 * i);
    return {
        frame: frameOf(casters, grid),
        probes: packProbes(grid, probes),
        lamps: packLamps(grid, new Float32Array(32).fill(1)),
    };
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n;
});
// A canvas can't save these images. It multiplies the colours by alpha first.
export async function png({ data, width, height }) {
    const rows = new Uint8Array(height * (1 + width * 4));
    for (let y = 0; y < height; y++)
        rows.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * (1 + width * 4) + 1);
    const packed = new Uint8Array(
        await new Response(
            new Blob([rows]).stream().pipeThrough(new CompressionStream('deflate'))
        ).arrayBuffer()
    );
    const head = new Uint8Array(13),
        view = new DataView(head.buffer);
    view.setUint32(0, width);
    view.setUint32(4, height);
    head.set([8, 6, 0, 0, 0], 8);
    const chunk = (type, body) => {
        const out = new Uint8Array(12 + body.length),
            dv = new DataView(out.buffer);
        dv.setUint32(0, body.length);
        out.set(new TextEncoder().encode(type), 4);
        out.set(body, 8);
        let crc = -1;
        for (const b of out.subarray(4, 8 + body.length)) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8);
        dv.setUint32(8 + body.length, ~crc);
        return out;
    };
    const parts = [
        Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
        chunk('IHDR', head),
        chunk('IDAT', packed),
        chunk('IEND', new Uint8Array()),
    ];
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
        out.set(p, at);
        at += p.length;
    }
    return out;
}
