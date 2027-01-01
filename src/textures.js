// Textures of an imported model. Studio keeps the original image when it can.
// The renderer wants occlusion, roughness and metal in one image, as
// red, green and blue, and the colour of glowing parts in another.
const options = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' };
const linear = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const encoded = (x) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);

// Every pixel costs over five bytes of graphics memory. A handful of large
// images is fine, but dozens of them do not fit on a normal graphics card.
export const sizeLimit = (count) => (count <= 6 ? 4096 : count <= 48 ? 2048 : 1024);

async function pixels(data, width, height) {
    const image = data instanceof ImageBitmap ? data : await createImageBitmap(data, options);
    const canvas = new OffscreenCanvas(width ?? image.width, height ?? image.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    return { canvas, ctx, image: ctx.getImageData(0, 0, canvas.width, canvas.height) };
}
const png = (canvas) => canvas.convertToBlob({ type: 'image/png' });

export class Images {
    constructor(count, read) {
        this.limit = sizeLimit(count);
        this.read = read;
        this.results = new Map();
        this.sources = new Map();
        // Decode a few at a time. Each one takes 64 MB at 4096 pixels.
        this.slots = Array.from({ length: 3 }, () => Promise.resolve());
        this.turn = 0;
    }
    once(key, work) {
        if (!this.results.has(key)) {
            const slot = this.turn++ % this.slots.length;
            const result = this.slots[slot].then(work);
            this.slots[slot] = result.catch(() => {});
            this.results.set(key, result);
        }
        return this.results.get(key);
    }
    // The file's own bytes, or a smaller copy.
    async fitted(id) {
        if (!this.sources.has(id))
            this.sources.set(
                id,
                (async () => {
                    const blob = await this.read(id),
                        image = await createImageBitmap(blob, options);
                    const { width, height } = image,
                        scale = Math.min(1, this.limit / Math.max(width, height));
                    if (scale === 1) {
                        image.close();
                        return { blob, width, height };
                    }
                    this.reduced = true;
                    const w = Math.max(1, Math.round(width * scale)),
                        h = Math.max(1, Math.round(height * scale));
                    const small = await createImageBitmap(image, {
                        resizeWidth: w,
                        resizeHeight: h,
                        resizeQuality: 'high',
                        ...options,
                    });
                    image.close();
                    const canvas = new OffscreenCanvas(w, h);
                    canvas.getContext('2d').drawImage(small, 0, 0);
                    small.close();
                    return { blob: await png(canvas), width: w, height: h };
                })()
            );
        return this.sources.get(id);
    }
    plain(id) {
        return this.once('plain' + id, async () => (await this.fitted(id)).blob);
    }
    surface(finish, ao, strength) {
        return this.once(JSON.stringify(['surface', finish, ao, strength]), async () => {
            const a = finish === null ? null : await this.fitted(finish),
                b = ao === null ? null : ao === finish ? a : await this.fitted(ao);
            if (a && a === b && strength === 1) return a.blob;
            const width = Math.max(a?.width ?? 1, b?.width ?? 1),
                height = Math.max(a?.height ?? 1, b?.height ?? 1);
            const base = await pixels((a ?? b).blob, width, height);
            const { data } = base.image;
            const shade = !b ? null : a && a !== b ? (await pixels(b.blob, width, height)).image.data : data;
            let same = !!a;
            for (let i = 0; i < data.length; i += 4) {
                const open = shade ? Math.round(255 + strength * (shade[i] - 255)) : 255;
                same &&= data[i] === open;
                data[i] = open;
                if (!a) data[i + 1] = data[i + 2] = 255;
                data[i + 3] = 255;
            }
            // Blender already leaves the unused channel white.
            if (same) return a.blob;
            base.ctx.putImageData(base.image, 0, 0);
            return png(base.canvas);
        });
    }
    glow(id, tint) {
        return this.once(JSON.stringify(['glow', id, tint]), async () => {
            if (id !== null && tint.every((x) => x > 0.999)) return (await this.fitted(id)).blob;
            if (id === null) {
                if (tint.every((x) => x > 0.999)) return null;
                const canvas = new OffscreenCanvas(4, 4),
                    ctx = canvas.getContext('2d');
                ctx.fillStyle = 'rgb(' + tint.map((x) => Math.round(255 * encoded(x))).join(',') + ')';
                ctx.fillRect(0, 0, 4, 4);
                return png(canvas);
            }
            const base = await pixels((await this.fitted(id)).blob);
            const table = tint.map((t) =>
                Uint8Array.from({ length: 256 }, (_, i) => Math.round(255 * encoded(linear(i / 255) * t)))
            );
            const { data } = base.image;
            for (let i = 0; i < data.length; i += 4)
                for (let k = 0; k < 3; k++) data[i + k] = table[k][data[i + k]];
            base.ctx.putImageData(base.image, 0, 0);
            return png(base.canvas);
        });
    }
}
