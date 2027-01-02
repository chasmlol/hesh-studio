import { V, axis, rad, clamp, transform, inverse, angles, normalMatrix, product } from './math.js';
import { worldMatrix } from './groups.js';
import { defaults, terrain } from './kit.js';
import { compile, lighting, patchDecal, patchObject, lampPositions } from './compiler.js';
import { facing, tilt, turned, turnOf } from './decals.js';
import { localPoint } from './paths.js';
import { modelOf, loadSource } from './project.js';
import { Relight } from './relight.js';
import { Camera } from './camera.js';
import { Overlay, localBounds, selectionBox } from './overlay.js';

const snap = (v, s) => (s ? Math.round(v / s) * s : v);
const cameraBasis = new V(0, 0, 1);
const screen = (e, canvas) => {
    const rect = canvas.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
};
export class Viewport {
    camera = new Camera();
    grid = { visible: false };
    mode = 'translate';
    snap = 0.25;
    entries = [];
    picked = [];
    selected = [];
    shapes = new Map();
    queue = Promise.resolve();
    revision = 0;
    constructor(canvas, kit, events) {
        this.canvas = canvas;
        this.kit = kit;
        this.events = events;
        this.overlay = new Overlay(canvas, this.camera);
        this.relight = new Relight(events.lighting);
        const size = () => {
            const w = canvas.clientWidth,
                h = canvas.clientHeight;
            if (!w || !h) return;
            this.camera.resize(w, h);
            this.overlay.resize(w, h);
            this.redraw();
        };
        this.observer = new ResizeObserver(size);
        this.observer.observe(canvas);
        size();
        this.input();
    }
    connect(engine) {
        this.engine = engine;
    }
    // Coalesce input changes and serialize texture uploads. Only publish
    // matching scene/vertex ranges, never an older asynchronous result.
    show(entries, env) {
        this.entries = entries.filter((e) => !e.o.hidden && !e.parent?.hidden);
        this.releaseShapes();
        this.patch = false;
        this.env = env;
        const revision = ++this.revision;
        this.build = null;
        this.error = null;
        this.queue = this.queue
            .then(async () => {
                if (revision !== this.revision) return;
                const build = compile({ env }, entries, this.kit, { preview: true });
                await this.engine.stage({ ...build, volume: this.relight.volume(build, env) });
                if (revision !== this.revision) return;
                this.build = build;
                this.light(this.env);
            })
            .catch((error) => {
                if (revision === this.revision) {
                    this.error = error;
                    this.events.error(error);
                }
            });
        this.redraw();
    }
    async flush() {
        let current;
        do {
            current = this.queue;
            await current;
        } while (this.queue !== current);
        if (this.error) throw this.error;
        return this.build;
    }
    light(env) {
        this.env = env;
        this.refreshLight();
        if (this.build) this.relight.request(this.build, env, () => this.refreshLight());
    }
    // Upload one light volume at a time. Only the newest of those waiting counts.
    async refreshLight() {
        this.lightDirty = true;
        if (this.lighting) return this.lighting;
        this.lighting = (async () => {
            while (this.lightDirty && this.build) {
                this.lightDirty = false;
                const { build, env } = this;
                const volume = this.relight.volume(build, env);
                await this.queue;
                if (build !== this.build) continue;
                await this.engine.light({ sky: lighting(env).sky, volume });
                this.redraw();
            }
        })()
            .catch((error) => this.events.error(error))
            .finally(() => (this.lighting = null));
        return this.lighting;
    }
    // The light for an exported map, with more rays than the preview.
    async finalLight(build, env, progress) {
        for (;;) {
            clearTimeout(this.relight.timer);
            const result = await this.relight.bake(build, env, 2, progress);
            if (result) return result;
        }
    }
    draw() {
        if (!this.build || this.paused) return;
        if (this.patch) {
            const moving = new Set(this.selected.map((e) => e.o));
            for (const entry of this.entries) {
                const { o, parent } = entry;
                if (!moving.has(o) && !moving.has(parent)) continue;
                if (o.decal) patchDecal(this.build, entry, this.entries, this.engine.patch);
                else patchObject(this.build, o, this.engine.patch, parent);
            }
            if (this.selected.some(({ model }) => model.lights.length))
                this.engine.lamps(this.relight.lamps(lampPositions(this.entries)));
            this.patch = false;
        }
        this.engine.view(this.camera.pose());
    }
    redraw(scene = true) {
        this.dirty ||= scene;
        if (this.queued) return;
        this.queued = requestAnimationFrame((now) => {
            this.queued = 0;
            if (this.paused) return;
            try {
                if (this.flight) this.moveFlight(now);
                if (this.dirty) this.draw();
                this.dirty = false;
                this.overlay.draw(this);
            } catch (e) {
                this.events.error(e);
            }
        });
    }
    async card() {
        await this.flush();
        this.draw();
        return this.engine.card();
    }
    select(keys) {
        this.picked = this.entries.filter(({ o }) => keys.has(o.key));
        this.selected = this.picked.filter(
            ({ o, parent }) => !o.locked && !parent?.locked && o.type !== 'ground'
        );
        this.hover = undefined;
        this.canvas.style.cursor = '';
        this.redraw(false);
    }
    setSnap(value) {
        this.snap = value;
    }
    setMode(mode) {
        this.mode = mode;
        this.redraw(false);
    }
    home(center, range) {
        this.camera.home(center, range);
        this.redraw();
    }
    view(dir) {
        this.camera.look(dir);
        this.redraw();
    }
    focus() {
        if (!this.picked.length) return;
        this.camera.fit(selectionBox(this.picked));
        this.redraw();
    }
    pan(key, boost) {
        const cam = this.camera;
        const dir = key === 'a' || key === 'd' ? cam.right.clone() : cameraBasis.cross(cam.right);
        if (key === 's' || key === 'a') dir.scale(-1);
        cam.move(dir.scale(cam.distance * (boost ? 0.16 : 0.035)));
        this.redraw();
    }
    shape(model) {
        if (!this.shapes.has(model)) {
            const shape = new this.engine.StudioShape();
            for (const { g } of model.parts) shape.append(g.attributes.position.array, g.index?.array || []);
            this.shapes.set(model, shape);
        }
        return this.shapes.get(model);
    }
    pick(x, y, placement = false) {
        const cam = this.camera,
            d = cam.ray(x, y);
        let nearest = Infinity,
            picked,
            face;
        for (const { o, model, parent } of this.entries) {
            if (!model.parts.length) continue;
            const helper = o.type === 'start' || o.type === 'light' || o.type === 'edge' || o.capture;
            if ((helper || o.decal) && placement) continue;
            const local = inverse(worldMatrix(o, parent)),
                origin = cam.eye.clone().apply(local),
                ray = d.clone().apply(local, 0);
            const box = localBounds(model);
            const lo = box.min,
                hi = box.max;
            let first = 0,
                last = nearest;
            for (const k of ['x', 'y', 'z']) {
                const a = (lo[k] - origin[k] - 0.0001) / ray[k],
                    b = (hi[k] - origin[k] + 0.0001) / ray[k];
                first = Math.max(first, Math.min(a, b));
                last = Math.min(last, Math.max(a, b));
            }
            if (last < first) continue;
            const line = [...origin.toArray(), ...ray.toArray()],
                shape = this.shape(model),
                dist = shape.hit(line, nearest);
            // A decal lies on its wall. Let it win.
            if (dist > 0 && dist < nearest + (o.decal ? 0.004 : 0)) {
                nearest = Math.max(0.001, dist - (o.decal ? 0.008 : 0));
                picked = o;
                if (placement) face = { shape, line, matrix: worldMatrix(o, parent) };
            }
        }
        const floor = -cam.eye.z / d.z;
        const point = picked
            ? cam.eye.clone().addScaledVector(d, nearest)
            : floor > 0 && Number.isFinite(floor)
              ? cam.eye.clone().addScaledVector(d, floor)
              : cam.target.clone();
        let normal = new V(0, 0, 1);
        if (face) {
            const n = face.shape.normal(face.line);
            if (n.length) normal = new V(...n).apply(normalMatrix(face.matrix)).normalize();
            // Walls of a single sheet show both sides.
            if (normal.dot(d) > 0) normal.scale(-1);
        }
        return { o: picked, point, normal };
    }
    // Where a decal lands under the mouse, standing upright on a wall.
    stamp(x, y, spin = 0) {
        const { o, point, normal } = this.pick(x, y, true);
        return { o, point, matrix: facing(normal, this.camera.forward, spin) };
    }
    point(e) {
        const { point } = this.pick(...screen(e, this.canvas), true);
        point.x = snap(point.x, this.snap);
        point.y = snap(point.y, this.snap);
        return point;
    }
    beginDrag(handle, x, y) {
        this.drag = {
            handle,
            x,
            y,
            mode: this.mode,
            originals: this.selected.map(({ o }) => ({ p: [...o.p], r: [...o.r], s: [...o.s] })),
        };
        this.events.begin();
    }
    // Slide a decal over the walls and floors under the mouse.
    slide(x, y) {
        const [entry] = this.selected,
            hit = this.pick(x, y, true);
        if (!hit.o) return;
        entry.o.p = hit.point.toArray();
        entry.o.r = angles(tilt(transform({ r: this.drag.originals[0].r }), hit.normal));
    }
    movePoint(x, y) {
        const { o, i } = this.drag.point,
            spot = this.events.snapPoint(o.rider, this.pick(x, y, true).point);
        o.points[i].splice(0, 3, ...localPoint(o, spot.point));
        if (spot.action && o.points[i][3] === 0) o.points[i][3] = spot.action;
        this.events.moving();
        this.redraw(false);
    }
    // Turn a decal on its surface with the ring around it.
    turnDecal(x, y) {
        const { handle: h, originals, x: startX, y: startY } = this.drag,
            [{ o }] = this.selected,
            cam = this.camera,
            toPivot = h.pivot.clone().sub(cam.eye);
        const angle = (x, y) => {
            const ray = cam.ray(x, y);
            const p = ray.scale(toPivot.dot(h.direction) / ray.dot(h.direction)).sub(toPivot);
            return Math.atan2(p.dot(h.ring[1]), p.dot(h.ring[0]));
        };
        const u = h.b.x - h.a.x,
            v = h.b.y - h.a.y;
        const edgeOn = Math.abs(toPivot.clone().normalize().dot(h.direction)) < 0.12;
        const delta = edgeOn
            ? ((x - startX) * u + (y - startY) * v) / Math.hypot(u, v) / 66
            : angle(x, y) - angle(startX, startY);
        const { r } = originals[0];
        o.r = turned(r, snap(turnOf(r) - delta / rad, this.snap ? 15 : 0));
        this.patch = true;
        this.events.moving();
        this.redraw();
    }
    moveDrag(x, y) {
        if (this.drag.point) return this.movePoint(x, y);
        if (this.drag.handle.ring) return this.turnDecal(x, y);
        if (
            this.selected.length === 1 &&
            this.selected[0].o.decal &&
            this.mode === 'translate' &&
            this.drag.handle.i === 3
        ) {
            this.slide(x, y);
            this.patch = true;
            this.events.moving();
            this.redraw();
            return;
        }
        const { handle: h, originals, mode, x: startX, y: startY } = this.drag;
        const dx = x - startX,
            dy = y - startY;
        const { i, pivot, center, a, b } = h,
            cam = this.camera;
        const u = b.x - a.x,
            v = b.y - a.y;
        const along = (dx * u + dy * v) / (u * u + v * v || 1);
        let motion =
            i === 3
                ? cam.right
                      .clone()
                      .scale(dx)
                      .addScaledVector(cam.up, -dy)
                      .scale(center.depth / cam.focal)
                : h.direction.clone().scale(along * (h.size || 0));
        if (h.plane) {
            const relative = pivot.clone().sub(cam.eye);
            const intersect = (x, y) => {
                const ray = cam.ray(x, y),
                    dot = ray.dot(h.direction);
                const t = relative.dot(h.direction) / dot;
                return Number.isFinite(t) && t > 0 ? ray.scale(t) : null;
            };
            const start = intersect(startX, startY),
                end = intersect(x, y);
            if (!start || !end) return;
            motion = end.sub(start);
        }
        let rot;
        if (mode === 'rotate') {
            const angle = (x, y) => {
                const d = cam.ray(x, y);
                const length = pivot.clone().sub(cam.eye).dot(h.direction) / d.dot(h.direction);
                const p = cam.eye.clone().addScaledVector(d, length).sub(pivot);
                return Math.atan2(p.dot(axis((i + 2) % 3)), p.dot(axis((i + 1) % 3)));
            };
            const face = pivot.clone().sub(cam.eye).normalize().dot(h.direction);
            const delta =
                Math.abs(face) < 0.12
                    ? (dx * u + dy * v) / Math.hypot(u, v) / 66
                    : angle(x, y) - angle(startX, startY);
            rot = transform({
                r: axis(i)
                    .scale(snap(delta / rad, this.snap ? 15 : 0))
                    .toArray(),
            });
        }
        const amount = i === 3 ? (dx - dy) / 90 : along;
        const factor = Math.max(0.01, snap(1 + amount, this.snap ? 0.1 : 0));
        this.selected.forEach(({ o, parent }, j) => {
            const initial = originals[j],
                pos = new V(...initial.p);
            if (parent) pos.apply(transform(parent));
            if (mode === 'translate') {
                const delta = motion
                    .toArray()
                    .map((z, k) =>
                        (h.plane ? k !== i - 4 : i === 3 || k === i)
                            ? snap(pivot.toArray()[k] + z, this.snap) - pivot.toArray()[k]
                            : 0
                    );
                pos.add(new V(...delta));
            } else if (mode === 'rotate') {
                pos.sub(pivot).apply(rot).add(pivot);
                const basis = transform({ r: parent?.r });
                const localRotation = parent ? product(inverse(basis), product(rot, basis)) : rot;
                o.r = angles(product(localRotation, transform({ r: initial.r })));
            } else if (mode === 'scale') {
                o.s = initial.s.map((z, k) => z * (i === 3 || k === i ? factor : 1));
                if (originals.length > 1) {
                    pos.sub(pivot);
                    if (i === 3) pos.scale(factor);
                    else pos.addScaledVector(h.direction, (factor - 1) * pos.dot(h.direction));
                    pos.add(pivot);
                }
            }
            if (parent) pos.apply(inverse(transform(parent)));
            o.p = pos.toArray();
        });
        this.patch = true;
        this.events.moving();
        this.redraw();
    }
    flySpeed = 8;
    flyKeys = new Set();
    startFlight(e) {
        const c = this.canvas;
        this.flight = { id: e.pointerId, last: performance.now(), boost: e.shiftKey };
        this.hover = undefined;
        c.style.cursor = 'none';
        c.parentElement.classList.add('flying');
        this.showSpeed();
        this.redraw(false);
        // Pointer capture still permits dragging in a WebView that denies lock.
        // With lock, looking around continues past the edges of the screen.
        try {
            c.requestPointerLock?.()?.catch(() => {});
        } catch {}
    }
    showSpeed() {
        const speed = this.flySpeed * (this.flight.boost ? 3 : 1);
        document.getElementById('flySpeed').textContent = Number(speed.toFixed(1)) + ' m/s';
    }
    stopFlight() {
        if (!this.flight) return;
        const c = this.canvas,
            { id } = this.flight;
        this.flight = null;
        c.parentElement.classList.remove('flying');
        c.style.cursor = '';
        if (document.pointerLockElement === c) document.exitPointerLock();
        if (c.hasPointerCapture(id)) c.releasePointerCapture(id);
        this.redraw(false);
    }
    flightKey(e) {
        // A key can still be repeating after RMB goes up. Don't let it
        // select a tool, pan, or toggle snapping until the next press.
        if (!this.flight) return e.repeat && this.flyKeys.has(e.code);
        e.preventDefault();
        if (e.key === 'Escape') this.stopFlight();
        else {
            this.flight.boost = e.shiftKey;
            this.showSpeed();
            if (/^Key[WASDQE]$/.test(e.code)) {
                if (!this.flyKeys.size) this.flight.last = performance.now();
                this.flyKeys.add(e.code);
                this.redraw(false);
            }
        }
        return true;
    }
    moveFlight(now) {
        const flight = this.flight;
        const held = (key) => Number(this.flyKeys.has('Key' + key));
        const forward = held('W') - held('S'),
            right = held('D') - held('A'),
            up = held('E') - held('Q');
        if (!forward && !right && !up) return;
        const dt = clamp((now - flight.last) / 1000, 0, 0.05);
        flight.last = now;
        this.camera.fly(forward, right, up, dt * this.flySpeed * (flight.boost ? 3 : 1));
        this.dirty = true;
        this.redraw(false);
    }
    input() {
        const c = this.canvas;
        window.addEventListener('keyup', (e) => {
            this.flyKeys.delete(e.code);
            if (this.flight) {
                this.flight.boost = e.shiftKey;
                this.showSpeed();
                this.redraw(false);
            }
        });
        const cancel = () => {
            this.stopFlight();
            this.flyKeys.clear();
        };
        window.addEventListener('blur', cancel);
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) cancel();
        });
        document.addEventListener('pointerlockchange', () => {
            if (document.pointerLockElement === c) {
                if (this.flight) this.flight.locked = true;
                else document.exitPointerLock();
            } else if (this.flight?.locked) this.stopFlight();
        });
        window.addEventListener('mouseup', (e) => {
            if (e.button === 2) this.stopFlight();
        });
        c.oncontextmenu = (e) => e.preventDefault();
        c.onpointerdown = (e) => {
            if (this.down || this.flight || this.paused) return;
            c.setPointerCapture(e.pointerId);
            c.focus({ preventScroll: true });
            if (e.button === 2) return this.startFlight(e);
            const [x, y] = screen(e, c);
            this.down = { x, y, sx: x, sy: y, button: e.button, id: e.pointerId };
            const h = e.button === 0 && this.overlay.hit(x, y);
            if (h) return this.beginDrag(h, x, y);
            const point = e.button === 0 && !this.events.placing() && this.overlay.pathPoint(this, x, y);
            if (point && this.selected.some((s) => s.o === point.o)) {
                this.events.begin();
                this.drag = { point };
            }
        };
        c.onpointermove = (e) => {
            if (this.flight) {
                if (this.flight.id !== e.pointerId) return;
                if (!(e.buttons & 2)) return this.stopFlight();
                this.camera.turn(e.movementX, e.movementY);
                this.redraw();
                return;
            }
            const [x, y] = screen(e, c),
                d = this.down;
            if (!d) {
                if (this.events.placing()) this.events.hover(x, y);
                const hover = this.overlay.hit(x, y)?.i;
                if (hover !== this.hover) {
                    this.hover = hover;
                    c.style.cursor = hover == null ? '' : 'grab';
                    this.redraw(false);
                }
                return;
            }
            if (d.id !== e.pointerId) return;
            if (!d.moved && Math.hypot(x - d.sx, y - d.sy) < 3) return;
            d.moved = true;
            if (this.drag) this.moveDrag(x, y);
            else if (d.button || e.shiftKey) this.camera.pan(x - d.x, y - d.y);
            else this.camera.orbit(x - d.x, y - d.y);
            d.x = x;
            d.y = y;
            this.redraw();
        };
        const release = (e) => {
            if (this.flight?.id === e.pointerId) {
                if (e.type !== 'lostpointercapture' || document.pointerLockElement !== c) this.stopFlight();
                return;
            }
            if (!this.down || this.down.id !== e.pointerId) return;
            const d = this.down;
            this.down = null;
            if (this.drag) {
                const { point } = this.drag;
                this.drag = null;
                if (point && !d.moved) this.events.point(point);
                // A drag that returns exactly to the starting transform does
                // not create a history entry. Flush its last change on redraw.
                this.events.finish();
                this.redraw();
            } else if (!d.moved && d.button === 0 && e.type === 'pointerup') {
                const at = screen(e, c),
                    placing = this.events.placing();
                const path =
                    !placing && (this.overlay.pathPoint(this, ...at) ?? this.overlay.pathLine(this, ...at));
                if (path) {
                    this.events.pick(path.o, !!(e.shiftKey || e.ctrlKey));
                    if (path.i !== undefined) this.events.point(path);
                    return;
                }
                const { o, point, normal } = this.pick(...at, placing);
                this.events.pick(o, !!(e.shiftKey || e.ctrlKey), point, normal, at);
            }
        };
        c.onpointerup = c.onpointercancel = c.onlostpointercapture = release;
        c.ondblclick = () => (this.events.placing() ? this.events.enter() : this.focus());
        c.addEventListener(
            'wheel',
            (e) => {
                e.preventDefault();
                if (this.drag) return;
                // Some browsers turn Shift + wheel into sideways scrolling.
                if (!this.flight && e.shiftKey && this.events.turn(Math.sign(e.deltaY || e.deltaX))) return;
                const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? c.clientHeight : 1);
                if (this.flight) {
                    this.flySpeed = clamp(
                        this.flySpeed * Math.exp(-clamp(delta, -400, 400) * 0.0025),
                        0.5,
                        80
                    );
                    this.showSpeed();
                    return;
                }
                const hit = delta < 0 ? this.pick(...screen(e, c), true) : null;
                this.camera.zoom(clamp(delta, -400, 400), hit?.o ? hit.point : null);
                this.redraw();
            },
            { passive: false }
        );
    }
    recycle() {
        for (const [id] of this.kit.loaded) {
            if (/^(prop|clip|decal)_/.test(id) || this.events.keep(id)) continue;
            this.kit.loaded.delete(id);
        }
        this.releaseShapes();
    }
    // Flat pictures and the path tools have no mesh to draw.
    async card2d(def) {
        const canvas = document.createElement('canvas');
        canvas.width = 260;
        canvas.height = 162;
        const ctx = canvas.getContext('2d');
        if (def.size) {
            let image;
            if (def.id.startsWith('decal_')) {
                image = new Image();
                image.src = './kit/decals/' + def.id + '.webp';
                await image.decode();
            } else {
                await loadSource(this.kit, def.id);
                image = await createImageBitmap(this.kit.loaded.get(def.id).color);
            }
            ctx.fillStyle = '#8f8b84';
            ctx.fillRect(0, 0, 260, 162);
            const scale = Math.min(236 / image.width, 138 / image.height);
            const [w, h] = [image.width * scale, image.height * scale];
            ctx.drawImage(image, (260 - w) / 2, (162 - h) / 2, w, h);
            return canvas.toDataURL();
        }
        const ped = def.id === 'path_ped',
            line = ped
                ? [
                      [40, 126],
                      [40, 50],
                      [120, 50],
                      [120, 106],
                      [214, 106],
                      [214, 40],
                  ]
                : [
                      [30, 120],
                      [92, 44],
                      [168, 118],
                      [226, 46],
                  ];
        ctx.strokeStyle = ctx.fillStyle = ped ? '#ffd45c' : '#4fd8ff';
        ctx.lineWidth = 5;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        for (const [x, y] of line) ctx.lineTo(x, y);
        ctx.stroke();
        for (const [x, y] of line) {
            ctx.beginPath();
            ctx.arc(x, y, 9, 0, 2 * Math.PI);
            ctx.fill();
        }
        return canvas.toDataURL();
    }
    releaseShapes() {
        const used = new Set(this.entries.map((e) => e.model));
        for (const [model, shape] of this.shapes) {
            if (!used.has(model)) {
                shape.free();
                this.shapes.delete(model);
            }
        }
    }
    async thumbnail(def) {
        if (def.size || def.id.startsWith('path')) return this.card2d(def);
        if (def.id.startsWith('prop_') || def.id.startsWith('clip_')) await loadSource(this.kit, def.id);
        const o = defaults(def),
            model = def.id === 'ground' ? terrain(o, []) : modelOf(this.kit, o);
        const count = model.parts.reduce((n, p) => n + p.g.attributes.position.count, 0);
        const colors = new Float32Array(count * 3);
        let offset = 0;
        for (const { g, mat, style } of model.parts) {
            const tint =
                mat?.tint?.toArray() ??
                (o.type === 'start'
                    ? [0.2, 1, 0.6]
                    : o.type === 'edge'
                      ? [1, 0.36, 0.07]
                      : style === 'slab'
                        ? [0.69, 0.64, 0.59]
                        : [0.95, 0.81, 0.64]);
            const n = g.attributes.position.count * 3;
            const c = g.attributes.color?.array;
            for (let j = 0; j < n; j++) colors[offset++] = (c?.[j] ?? 1) * tint[j % 3];
        }
        const pixels = this.shape(model).icon(colors);
        const canvas = document.createElement('canvas');
        canvas.width = 260;
        canvas.height = 162;
        canvas
            .getContext('2d')
            .putImageData(
                new ImageData(new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.length), 260),
                0,
                0
            );
        this.releaseShapes();
        return canvas.toDataURL();
    }
}
