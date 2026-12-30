import { invoke } from '@tauri-apps/api/core';

export const desktop = import.meta.env?.MODE === 'desktop';

export async function saveCopy(name, blob) {
    const title = name.replace(/\.[^.]+$/, '').replace(/[^a-z0-9 ._()-]/gi, '_');
    return invoke('save_export', await blob.arrayBuffer(), { headers: { 'x-studio-name': title } });
}

export function watchProjects(app, onError) {
    // A second launch may arrive during warmup, a drag or a scene rebuild.
    // Take one file at a time and let the existing importer validate it.
    let pending = Promise.resolve();
    const drain = () => {
        pending = pending
            .then(async () => {
                while (true) {
                    const bytes = await invoke('take_project');
                    if (!bytes.byteLength) break;
                    while (app.busy || app.view.drag || document.querySelector('#preferences').open)
                        await new Promise((resolve) => setTimeout(resolve, 60));
                    if (app.riding) app.stop();
                    await app.receive([new File([bytes], 'project.hesh')]);
                }
            })
            .catch(onError);
    };
    window.addEventListener('hesh-open', drain);
    drain();
}
