# Hesh Studio

Build a skate spot, press **P** to ride it with Hesh's skater and physics, and press **Esc** to resume editing. The Windows desktop app runs locally in its own window. Install it on a WebGPU-capable Windows x64 PC. Setup can download WebView2 if needed. No account, separate browser or server is required.

[Download the Windows release](https://github.com/chasmlol/hesh-studio/releases/latest) · [Map maker's quick start](START%20HERE.txt)

![Editing Switchyard in Hesh Studio](docs/studio.png)

## Settings

Open the gear in the editor or during Play. The Sound tab controls overall game volume and echo. Mute remembers the previous volume while Studio is running. Graphics, Display, Camera, Skating and Feel use Hesh’s own controls and presets. Settings pause Play and save locally, independently of the map. The game’s online, NPC and replay tools are outside the playtest.

## Updates

Install the latest Windows setup once if you are using 0.3.0 or the older browser launcher. From 0.4.0 onward, a small Update button appears in the editor when a newer release is available. **Settings → Updates** lets you check manually or turn off the startup check. The check requests a version file from GitHub. Your projects stay on your PC.

Choose **Install and restart** when you are ready. Studio saves the open project and verifies the download with its built-in public key before starting the installer. Keep portable .hesh backups as well. The update signature is separate from Windows publisher signing, so Windows may warn about an unknown publisher when you run the setup manually.

## Make a map

1. Install Hesh Studio and launch it from Start. The default Switchyard map is editable.
2. Use the project name at the top to make a map, rename a project or open a saved one. Start with the editable Switchyard example, an empty lot or one of Hesh's four locations. Drag to orbit, right drag to pan, scroll to zoom. **F** frames your selection. **Home** resets the camera. **Tab** hides the panels.
3. Drag assets onto a surface, or click a tile to place it at the view target. Search by name or group, star favorites and use **Scene** to find, lock and hide objects. Hidden objects are omitted from play and exports.
4. Shift-click to select several objects. Use **Q W E R** for selection, movement, rotation and scale. Inspector accepts exact values in metres and degrees. Most kit pieces also have shape controls for their actual geometry. Drag a colored arrow for one axis or a square for two axes. The blue square moves a selection horizontally at its current height. Snap applies to movement, rotation in 15° steps, and scaling by tenths. Use **Ctrl D** to duplicate, **Delete** to remove and **Ctrl Z** or **Ctrl Shift Z** for history.
5. Use **World** to edit the clock, sun strength, direction, ambient light and fog. Add point lights, then adjust their power, radius and color. Hesh shades with up to twelve nearby lamps around the editor’s camera target or the skater. Studio uses dynamic light and an ambient probe, so a relit district will differ from its original baked lighting.
6. **X** places a start. Select a start to make it the default and rotate the arrow around Z. **P** activates the skater on the map already in the viewport. Startup loads the skater and motion bank once. Use **W**, **A/D**, **Space**, **C** and **F** or a gamepad. Restart with **Home**, switch starts with the menu or return with **Esc**.

![Testing Switchyard using the included Hesh engine](docs/skate.png)

### Hesh parts and locations

The library includes 196 pieces from the Hesh park kit, 28 scenery prefabs and six Studio tools. Hesh's ramp, bowl, rail and prop generators run locally in WebAssembly. They produce both their visible shape and the original contact surfaces, coping and grind chains. Recessed bowls at zero height cut the editable ground plane. Place them clear of existing buildings and imported floors.

Foundry Underpass, Parkade B3, Westside Plaza and Midnight Special have fixed base geometry and editable starts. Use **World → Capture map asset** to reuse parts of these maps. Move and scale the capture box, give it a name and save it to the **Captured** category. Its lower centre is the placement pivot. Only triangles and grind segments fully inside the box are included. Any lights inside are copied too. Capture boxes never appear in play. Captured assets reference their source map in the Studio build. Use the same release when sharing projects.

### Blender workflow

Use metres and apply modifiers. Export a static scene with **File → Export → glTF 2.0**, GLB, +Y Up, UVs, embedded textures and no animation, skinning or Draco compression. On Windows you can drop a trusted .blend on **Blender to GLB.cmd** with Blender installed. It exports the visible geometry beside the file and refuses to overwrite an existing GLB. OBJ imports geometry only.

Drop the output on Studio. Each file becomes one reusable object. Export separate GLBs for independently adjustable parts. The pivot is centred on the bottom of the combined bounds. Studio retains static mesh transforms, vertex colors, UVs, basic base color and normal maps. Custom Blender nodes, cameras, animated objects and Blender lighting are outside the importer. Bake unusual materials to textures. Images are converted to WebP up to 4096 pixels per side.

To revise a model in Blender, export it again. Select a copy in Studio, choose **Update all copies** in Inspector and pick the replacement file. This replaces every instance in the current project while keeping individual transforms and collision settings. Keep the new model's bounds consistent so the bottom-centre pivot stays put. The project menu can remove unused imports. Both operations support undo.

Mesh collision follows imports by default. Choose the skating surface in Inspector. For dense scenery, switch off collision and build a simpler **Collision only** proxy with a second mesh or primitive. These proxies appear translucent blue in the editor. On kit pieces, **Use visible mesh for collision** replaces the authored contact faces. For custom grinds press **G**, then click two points on the contact line. Adjust rail, ledge or coping, radius, direction and surface in Inspector. Grind lines are separate objects, so Shift-select them when moving their model.

Hesh accepts two million render vertices, two million render triangles, 150,000 contact triangles, 25,000 grind segments, 1,024 lamps and 64 texture pairs, including any base map. Hover the status bar counts for usage. Leave some approach and landing room. Check your start is above a rideable surface.

## Save and share

Studio autosaves on this device. Press **Ctrl S** to save a separate .hesh project including imported models. Double-click it in Explorer, drop it into Studio, or use the project menu to open a new local copy. Share a .hesh with another mapper on the same release. For older browser projects, use Ctrl S in that browser and open the file in the desktop app. Always keep separate backups.

**Export → Game map data** packages geometry, collision, environment, imported textures, radar and menu art. The ZIP requires the separate 0.2 browser kit for standalone play. Extract the ZIP into **site/game** in a copy of that kit, start its launcher and open /game/studio.html. One exported level fits each copy. The desktop app only needs a .hesh file to play a map.

## Rendering

The editor and Play share one Hesh Rust/wgpu renderer, WebGPU surface, texture set and map. The orbit camera uses the same light, shadows, fog, colour grading and bloom as Play. Its straight lens keeps tools aligned with the map. The chase camera adds rider framing, lens effects, film grain and movement effects. Different camera angles and distances can still change how much haze is visible.

Rust handles mesh picking and asset thumbnail rasterization. The browser draws handles, markers, collision guides and the grid on a transparent overlay. Dragging updates the selected vertex ranges. Releasing the pointer rebuilds bounds and any ground cutouts. Play sends the current collision, grind lines and spawns to the simulation. The map stays on the GPU. Press **Esc** to restore your selection and camera.

## Editor source

This repository contains the editor interface, map tools, import and export code, and Windows app shell. The editor code is available under the [MIT license](LICENSE). The Hesh name, artwork, application icons, screenshots, compiled playtest engine and game assets are outside that license. The installer includes proprietary components and third-party materials with their own terms. See the Help folder alongside the installed application for notices.

For a working editor with Play, use the [Windows installer](https://github.com/chasmlol/hesh-studio/releases/latest). The installer contains the ready-to-run runtime. A source checkout alone cannot render or play maps.

## Development

Use Node.js 22.12 or later and run `npm ci` followed by `npm run build` to compile the frontend. To run the full editor from source, you need the separately prepared Hesh Studio runtime for this release. Its game and kit directories contain the WebGPU playtest and map resources. The game source is not required.

For the Windows shell, install the MSVC build tools, Python 3, Rust and the Tauri 2 CLI. Set `HESH_STUDIO_RUNTIME` to the directory containing game and kit and run `npm run desktop`. The installer is produced in `src-tauri/target/release/bundle/nsis`. Close other instances before running `npm run test:desktop`.

If you maintain a fork, change the application identifier, update endpoint and signing public key before distributing your builds.
