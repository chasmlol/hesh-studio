import { V, rad, clamp } from './math.js';

const slope = Math.tan((47 * rad) / 2);
const z = new V(0, 0, 1);
export class Camera {
    target = new V();
    eye = new V(-15, -21, 13.5);
    resize(width, height) {
        this.width = width;
        this.height = height;
        this.focal = height / (2 * slope);
        this.update();
    }
    update() {
        this.forward = this.target.clone().sub(this.eye);
        this.distance = this.forward.length();
        this.forward.normalize();
        this.right = this.forward.cross(z).normalize();
        this.up = this.right.cross(this.forward);
    }
    pose() {
        return [...this.eye.toArray(), ...this.target.toArray()];
    }
    project(p) {
        const d = p.clone().sub(this.eye),
            depth = d.dot(this.forward);
        if (depth < 0.034) return null;
        return {
            x: this.width / 2 + (d.dot(this.right) * this.focal) / depth,
            y: this.height / 2 - (d.dot(this.up) * this.focal) / depth,
            depth,
        };
    }
    ray(x, y) {
        return this.forward
            .clone()
            .addScaledVector(this.right, (x - this.width / 2) / this.focal)
            .addScaledVector(this.up, (this.height / 2 - y) / this.focal)
            .normalize();
    }
    pan(dx, dy) {
        const v = this.right
            .clone()
            .scale(-dx)
            .addScaledVector(this.up, dy)
            .scale(this.distance / this.focal);
        this.move(v);
    }
    move(v) {
        this.eye.add(v);
        this.target.add(v);
        this.update();
    }
    turn(dx, dy) {
        const yaw = Math.atan2(this.forward.y, this.forward.x) - dx * 0.0028;
        const pitch = clamp(Math.asin(clamp(this.forward.z, -1, 1)) - dy * 0.0028, -1.565, 1.565);
        const horizontal = Math.cos(pitch);
        this.target = this.eye
            .clone()
            .addScaledVector(
                new V(horizontal * Math.cos(yaw), horizontal * Math.sin(yaw), Math.sin(pitch)),
                this.distance
            );
        this.update();
    }
    fly(forward, right, vertical, metres) {
        const direction = this.forward
            .clone()
            .scale(forward)
            .addScaledVector(this.right, right)
            .addScaledVector(z, vertical);
        this.move(direction.normalize().scale(metres));
    }
    orbit(dx, dy) {
        const d = this.eye.clone().sub(this.target);
        const yaw = Math.atan2(d.y, d.x) - (dx * 2 * Math.PI) / this.height;
        // Avoid the game camera's alternate up vector at the poles.
        const pitch = clamp(Math.asin(d.z / this.distance) + (dy * Math.PI) / this.height, -1.565, 1.565);
        const h = Math.cos(pitch) * this.distance;
        this.eye = this.target
            .clone()
            .add(new V(h * Math.cos(yaw), h * Math.sin(yaw), this.distance * Math.sin(pitch)));
        this.update();
    }
    zoom(delta, anchor) {
        const distance = clamp(this.distance * Math.exp(delta * 0.0012), 0.25, 1500);
        if (anchor && distance < this.distance) this.target.lerp(anchor, 1 - distance / this.distance);
        this.eye = this.target.clone().addScaledVector(this.forward, -distance);
        this.update();
    }
    home(center = [0, 0, 0.5], range = 1) {
        this.target = new V(...center);
        this.eye = this.target.clone().addScaledVector(new V(-15, -21, 13), range);
        this.update();
    }
    look(axis) {
        const dir = new V(...axis);
        if (Math.hypot(dir.x, dir.y) < 0.006) dir.y = -0.006;
        this.eye = this.target.clone().addScaledVector(dir.normalize(), this.distance);
        this.update();
    }
    fit(box) {
        this.target = box.center();
        this.eye = this.target
            .clone()
            .addScaledVector(
                this.forward,
                -Math.max(2, box.size().length()) * 1.3 * Math.max(1, this.height / this.width)
            );
        this.update();
    }
}
