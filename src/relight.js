// Keeps the light on screen close to the truth while the map changes. A new
// bake takes a few seconds, so the previous one stays up until it is ready.
import { Baker } from './bake.js';
import { lighting } from './compiler.js';
import { openField, packLamp, packProbes, plainLamp } from './volume.js';

const spot = (lamp) =>
    lamp
        .slice(0, 4)
        .map((x) => x.toFixed(3))
        .join();

export class Relight {
    constructor(report = () => {}) {
        this.report = report;
        this.baker = new Baker();
    }
    forget() {
        this.last = null;
        this.stop();
    }
    stop() {
        clearTimeout(this.timer);
        this.baker.cancel();
        this.report(null);
    }
    // The shadows of lamps which stayed where they were still hold.
    lamps(lights) {
        const known = new Map(this.last?.lights.map((l) => [spot(l), Math.floor(l[7] / 1000)]));
        return lights.map((l) => (known.has(spot(l)) ? packLamp(l, known.get(spot(l))) : plainLamp(l)));
    }
    volume({ bounds, casters, metadata }, env) {
        const { ambient, bake } = lighting(env),
            last = this.last,
            lights = this.lamps(metadata.lights);
        if (!last) return { ...openField(bounds, casters, ambient), lights };
        let { probes } = last;
        if (ambient.some((v, k) => Math.abs(v - last.ambient[k]) > 0.002)) {
            // Another hour of the day: fade the old light to the new strength.
            const scale = ambient.map((v, k) => (v + 0.01) / (last.ambient[k] + 0.01));
            const raw = last.raw.slice();
            for (let i = 0; i < raw.length; i += 8) for (let k = 0; k < 3; k++) raw[i + k] *= scale[k];
            probes = packProbes(last.grid, raw, last.walls, bake.least);
        }
        return {
            frame: [...casters.low, ...casters.high, ...last.frame.slice(6)],
            probes,
            lamps: last.lamps,
            lights,
        };
    }
    // Wait for a pause between two edits before keeping the processor busy.
    request(build, env, done) {
        this.stop();
        this.timer = setTimeout(async () => {
            try {
                if (await this.bake(build, env)) done();
            } catch (error) {
                console.warn('Lighting', error);
                this.report(null, error);
            }
        }, 300);
    }
    // Resolves to undefined if another request came first.
    async bake(build, env, quality = 1, progress = () => {}) {
        const { bake, ambient } = lighting(env);
        this.report(0);
        const result = await this.baker.run(
            { ...build, bake },
            { quality, progress: (done) => (this.report(done), progress(done)) }
        );
        if (!result) return;
        this.report(null);
        this.last = { ...result, ambient };
        return result;
    }
}
