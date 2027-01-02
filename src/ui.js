import {
    createElement,
    ChevronDown,
    Undo2,
    Redo2,
    Import,
    Download,
    CircleHelp,
    Settings,
    Volume2,
    VolumeX,
    ChevronLeft,
    Play,
    Boxes,
    Layers3,
    Search,
    ListFilter,
    Star,
    Plus,
    MousePointer2,
    Move,
    Rotate3d,
    Scaling,
    Scan,
    Route,
    Flag,
    Box,
    Grid3x3,
    Magnet,
    Maximize2,
    SlidersHorizontal,
    Sun,
    Mouse,
    Keyboard,
    X,
    Square,
    RotateCcw,
    CloudCheck,
    FolderOpen,
    FilePlus2,
    FileDown,
    PackageOpen,
    ArrowUpFromLine,
    Lock,
    LockOpen,
    Eye,
    EyeOff,
    Trash2,
    Copy,
    Sunrise,
    Sunset,
    Moon,
    Lightbulb,
    CloudFog,
    Mountain,
    ChevronRight,
    Pencil,
    Clock3,
    Check,
    Focus,
    MapPin,
    ArrowDownToLine,
    TriangleAlert,
    PanelTop,
    Folder,
    CloudOff,
    BoxSelect,
    Palette,
    Save,
    Cuboid,
    Move3d,
    CloudSun,
    Waypoints,
    Sticker,
    Layers,
} from 'lucide';
const icons = {
    ChevronDown,
    Undo2,
    Redo2,
    Import,
    Download,
    CircleHelp,
    Settings,
    Volume2,
    VolumeX,
    ChevronLeft,
    Play,
    Boxes,
    Layers3,
    Search,
    ListFilter,
    Star,
    Plus,
    MousePointer2,
    Move,
    Rotate3d,
    Scaling,
    Scan,
    Route,
    Flag,
    Box,
    Grid3x3,
    Magnet,
    Maximize2,
    SlidersHorizontal,
    Sun,
    Mouse,
    Keyboard,
    X,
    Square,
    RotateCcw,
    CloudCheck,
    FolderOpen,
    FilePlus2,
    FileDown,
    PackageOpen,
    ArrowUpFromLine,
    Lock,
    LockOpen,
    Eye,
    EyeOff,
    Trash2,
    Copy,
    Sunrise,
    Sunset,
    Moon,
    Lightbulb,
    CloudFog,
    Mountain,
    ChevronRight,
    Pencil,
    Clock3,
    Check,
    Focus,
    MapPin,
    ArrowDownToLine,
    TriangleAlert,
    PanelTop,
    Folder,
    CloudOff,
    BoxSelect,
    Palette,
    Save,
    Cuboid,
    Move3d,
    CloudSun,
    Waypoints,
    Sticker,
    Layers,
};
export const $ = (id) => document.getElementById(id);
export const icon = (name) => createElement(icons[name], { 'aria-hidden': 'true' }).outerHTML;
export const esc = (s) =>
    String(s)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
export const button = (id, name, hint) =>
    `<button id="${id}" class="icon" title="${hint}">${icon(name)}</button>`;
export const option = (key, label, selected = false) =>
    `<option value="${esc(key)}" ${selected ? 'selected' : ''}>${esc(label)}</option>`;
export const action = (id, img, title, description) =>
    `<button class="actionRow" id="${id}">${icon(img)}<span><strong>${esc(title)}</strong><small>${esc(description)}</small></span>${icon('ChevronRight')}</button>`;
export const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
export const round = (n) => Number(n.toFixed(3));
export const clock = (h) =>
    [Math.floor(h) % 24, Math.round(h * 60) % 60].map((n) => String(n).padStart(2, '0')).join(':');
export const waitFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
export function modal(title, html) {
    $('modal').querySelector('h2').textContent = title;
    $('content').innerHTML = html;
    $('modal').showModal();
}
export function dismiss() {
    $('modal').close();
}
let toastTimer;
export function toast(msg) {
    $('toast').textContent = msg;
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ($('toast').hidden = true), 3600);
}
export function showError(e) {
    console.error(e);
    modal('Couldn’t finish that action', '<p>' + esc(e.message ?? String(e)) + '</p>');
}
export function mount() {
    for (const node of document.querySelectorAll('[data-icon]')) node.outerHTML = icon(node.dataset.icon);
    for (const btn of document.querySelectorAll('button[title]')) btn.ariaLabel = btn.title;
    $('close').onclick = dismiss;
    $('modal').addEventListener('click', (e) => {
        if (e.target === $('modal')) dismiss();
    });
    $('help').onclick = $('shortcuts').onclick = () =>
        modal(
            'Controls & workflow',
            `
        <p>Drag an asset onto a surface or click its thumbnail to add it at the centre of the view. Pick it to change its dimensions, material and collision.</p>
        <dl>${[
            ['Fly / look around', 'Hold RMB + WASD / mouse'],
            ['Fly down / up', 'RMB + Q / E'],
            ['Boost / change fly speed', 'RMB + Shift / wheel'],
            ['Orbit / pan / zoom', 'Drag / middle drag / wheel'],
            ['Pan camera', 'Shift + drag or arrow keys'],
            ['Select several', 'Shift + click'],
            ['Select / move / rotate / scale', 'Q W E R'],
            ['Frame selection / reset', 'F / Home'],
            ['Grind line / start / skater path', 'G / X / N'],
            ['Rotate decal', ', . or Shift + scroll'],
            ['Decal size while placing', '[ ]'],
            ['Duplicate / delete', 'Ctrl D / Del'],
            ['Undo / redo', 'Ctrl Z / Ctrl Shift Z'],
            ['Search / hide panels', '/ or Tab'],
            ['Save project file', 'Ctrl S'],
            ['Play / return', 'P / Esc'],
        ]
            .map(([a, b]) => '<dt>' + a + '</dt><dd>' + b + '</dd>')
            .join('')}</dl>
        <p>Expand a GLB in Scene or pick a mesh in the viewport. Edit its collision, material transparency and grind lines in Inspector. Shift-click meshes to switch collision on or off together.</p>
        <p>Ollie onto a rail or ledge to grind automatically. A selected mesh shows detected lines in mint. For a custom path, turn its grind lines off, press G and click both ends of the top surface.</p>
        <p>Decals: pick one in Assets and click walls or floors. Drag the orange ring to rotate it and the white handle to slide it over surfaces. Drop your own PNG on the window to add it.</p>
        <p>Paths: press N and click a line for a skater. Points on rails become grinds. Pedestrian paths are under Tools. They come alive in Play.</p>
        <p>Studio autosaves locally on this device. Export a project file to back up your work or send it to another mapper.</p>`
        );
}
