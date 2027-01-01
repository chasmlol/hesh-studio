import { Bounds, V, product, transform } from './math.js';
import { bounds } from './geometry.js';
import { defaults, empty } from './kit.js';
import { meshGrinds } from './grinds.js';

export const worldMatrix = (o, parent) => (parent ? product(transform(parent), transform(o)) : transform(o));
export const sceneObjects = (doc) => doc.items.flatMap((o) => [o, ...(o.children ?? [])]);
export const ownerOf = (doc, child) =>
    child.mesh ? doc.items.find((o) => o.children?.includes(child)) : null;
export const lockedObject = (doc, child) => !!(child.locked || ownerOf(doc, child)?.locked);

function childObject(root, id, model) {
    return { ...defaults({ id: root.type, name: model.name }), mesh: id, p: [...model.origin] };
}

// The file and its decoded geometry are shared. Only placement and overrides
// go in the project. Old one-object imports acquire editable children on load.
export function setChildren(root, model, previous) {
    if (!model.meshes) {
        delete root.children;
        return;
    }
    const old = root.children ?? [];
    if (!previous?.meshes || !root.children) {
        root.children = Array.from(model.meshes, ([id, m]) => childObject(root, id, m));
        return;
    }
    const children = [];
    for (const child of old) {
        const before = previous.meshes.get(child.mesh);
        const after = model.meshes.get(child.mesh);
        if (!after || !before) continue;
        child.type = root.type;
        child.p = child.p.map((v, i) => v + after.origin[i] - before.origin[i]);
        children.push(child);
    }
    // A deleted mesh stays deleted. Brand new Blender nodes join all copies.
    for (const [id, m] of model.meshes) if (!previous.meshes.has(id)) children.push(childObject(root, id, m));
    root.children = children;
}

export function groupEntries(root, model, entries) {
    if (!root.children) setChildren(root, model);
    const group = { ...empty(), bounds: new Bounds() };
    const bright = root.lamps ?? 1;
    if (bright > 0) group.lights = model.lights.map((l) => [...l.slice(0, 7), l[7] * bright]);
    entries.push({ o: root, model: group });
    let hasVisible = false;
    for (const child of root.children) {
        const part = model.meshes.get(child.mesh);
        if (!part) throw Error('Missing mesh ' + child.name + ' in ' + root.name);
        const edges = meshGrinds(part, child.grinds);
        const collisionOnly = root.collisionOnly || child.collisionOnly;
        const solid = !!(root.solid && child.solid);
        const hidden = !!(root.hidden || child.hidden);
        const effective = {
            ...child,
            hidden,
            solid,
            collisionOnly,
            surface: child.surface < 0 ? root.surface : child.surface,
            material: child.material || root.material,
            rough: (root.rough ?? 1) * (child.rough ?? 1),
            bump: (root.bump ?? 1) * (child.bump ?? 1),
            flip: !!root.flip !== !!child.flip,
            glow: (root.glow ?? 1) * (child.glow ?? 1),
        };
        entries.push({ o: child, parent: root, model: part, edges, effective });
        if (!hidden) {
            hasVisible = true;
            part.bounds ??= part.parts.reduce((b, p) => b.union(bounds(p.g)), new Bounds());
            const m = transform(child);
            for (const corner of part.bounds.corners()) group.bounds.include(corner.apply(m));
        }
    }
    if (!hasVisible) group.bounds.include(new V());
}
