import { invoke } from '@tauri-apps/api/core';

export const desktop = import.meta.env?.MODE === 'desktop';

// Keep IPC messages small even for multi-GB projects. Never hand the host
// a destination path. Its native Save As dialog owns that decision.
const chunkSize = 4 * 1024 * 1024;
let saving = false;
export async function saveCopy(name, blob) {
    if (saving) throw Error('Another save is in progress.');
    const title = name.replace(/\.[^.]+$/, '').replace(/[^a-z0-9 ._()-]/gi, '_');
    const headers = { 'x-studio-name': title, 'x-studio-size': String(blob.size) };
    const chunk = (offset) => blob.slice(offset, offset + chunkSize).arrayBuffer();
    saving = true;
    try {
        if (!(await invoke('save_export', await chunk(0), { headers }))) return false;
        try {
            for (let offset = chunkSize; offset < blob.size; offset += chunkSize)
                await invoke('export_chunk', await chunk(offset));
            await invoke('end_export', { complete: true });
            return true;
        } catch (error) {
            await invoke('end_export', { complete: false }).catch(() => {});
            throw error;
        }
    } finally {
        saving = false;
    }
}

async function nextProject() {
    const size = await invoke('take_project');
    if (size === null) return null;
    const chunks = [];
    for (let offset = 0; offset < size;) {
        const bytes = await invoke('project_chunk');
        if (!bytes.byteLength || bytes.byteLength > size - offset) throw Error('Incomplete project.');
        chunks.push(new Blob([bytes]));
        offset += bytes.byteLength;
    }
    return new File(chunks, 'project.hesh');
}

export function watchProjects(app, onError) {
    // A second launch may arrive during warmup, a drag or a scene rebuild.
    // Take one file at a time and let the existing importer validate it.
    let pending = Promise.resolve();
    const drain = () => {
        pending = pending
            .then(async () => {
                while (true) {
                    const file = await nextProject();
                    if (!file) break;
                    while (app.busy || app.view.drag || document.querySelector('#preferences').open)
                        await new Promise((resolve) => setTimeout(resolve, 60));
                    if (app.riding) app.stop();
                    await app.receive([file]);
                }
            })
            .catch(onError);
    };
    window.addEventListener('hesh-open', drain);
    drain();
}
