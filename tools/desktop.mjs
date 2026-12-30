import { build } from 'vite';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const out = 'target/desktop';
const help = 'target/desktop-docs';
const runtime = process.env.HESH_STUDIO_RUNTIME || 'target/studio-runtime';
if (!existsSync(join(runtime, 'game/ride.js')))
    throw Error('Provide HESH_STUDIO_RUNTIME or run npm run runtime.');
await build({ mode: 'desktop', build: { outDir: out, emptyOutDir: true, copyPublicDir: false } });
for (const folder of ['game', 'kit']) cpSync(join(runtime, folder), join(out, folder), { recursive: true });
for (const file of ['index.html', 'main.js', 'lobby.js', 'menu.js', 'hesh-gl.krz']) {
    if (existsSync(join(out, 'game', file))) throw Error('Unexpected game file ' + file);
}
rmSync(help, { recursive: true, force: true });
mkdirSync(help, { recursive: true });
for (const file of ['START HERE.txt', 'Blender to GLB.cmd', 'tools/blender_export.py'])
    cpSync(file, join(help, file));
for (const file of ['NOTICES.txt', 'art/Anton-LICENSE.txt'])
    cpSync(join(runtime, 'game', file), join(help, file));
execFileSync('python', ['tools/notices.py'], { stdio: 'inherit' });
