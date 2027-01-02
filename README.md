# Hesh Studio

Build a skate spot, press **P** to ride it with Hesh's skater and physics, and press **Esc** to resume editing. The Windows desktop app runs locally in its own window. Install it on a WebGPU-capable Windows x64 PC. Setup can download WebView2 if needed. No account, separate browser or server is required.

[Download the Windows release](https://github.com/chasmlol/hesh-studio/releases/latest) · [Map maker's quick start](START%20HERE.txt)

![Detailing a room with decals in Hesh Studio](docs/studio.png)

## Settings

Open the gear in the editor or during Play. The Sound tab controls overall game volume and echo. Mute remembers the previous volume while Studio is running. Graphics, Display, Camera, Skating and Feel use Hesh’s own controls and presets. Settings pause Play and save locally, independently of the map. The game’s online, NPC and replay tools are outside the playtest.

## Updates

Install the latest Windows setup once if you are using 0.3.0 or the older browser launcher. From 0.4.0 onward, a small Update button appears in the editor when a newer release is available. **Settings → Updates** lets you check manually or turn off the startup check. The check requests a version file from GitHub. Your projects stay on your PC.

Choose **Install and restart** when you are ready. Studio saves the open project and verifies the download with its built-in public key before starting the installer. Keep portable .hesh backups as well. The update signature is separate from Windows publisher signing, so Windows may warn about an unknown publisher when you run the setup manually.

## Make a map

1. Install Hesh Studio and launch it from Start. The default Switchyard map is editable.
2. Use the project name at the top to make a map, rename a project or open a saved one. Start with the editable Switchyard example, an empty lot or one of Hesh's six locations. Drag to orbit, middle-drag or Shift-drag to pan, and scroll to zoom. Hold the **right mouse button** to look around and fly with **WASD**. **Q/E** move down and up, **Shift** triples speed and the wheel changes fly speed. Release the button to return to editing. **F** frames your selection. **Home** resets the camera. **Tab** hides the panels.
3. Drag assets onto a surface, or click a tile to place it at the view target. Search by name or group, star favorites and use **Scene** to find, lock and hide objects. Hidden objects are omitted from play and exports.
4. Shift-click to select several objects. Use **Q W E R** for selection, movement, rotation and scale. Inspector accepts exact values in metres and degrees. Most kit pieces also have shape controls for their actual geometry. Drag a colored arrow for one axis or a square for two axes. The blue square moves a selection horizontally at its current height. Snap applies to movement, rotation in 15° steps, and scaling by tenths. Use **Ctrl D** to duplicate, **Delete** to remove and **Ctrl Z** or **Ctrl Shift Z** for history.
5. Use **World** to edit the clock, sun strength, direction, ambient light and fog. Add point lights, then adjust their power, radius and color. Studio bakes the light shortly after each change: daylight through windows and doors, light bouncing off painted walls, glowing surfaces and lamp shadows. Hesh shades with up to twelve nearby lamps around the editor’s camera target or the skater. A relit district will differ from its original baked lighting.
6. **X** places a start. Select a start to make it the default and rotate the arrow around Z. **P** activates the skater on the map already in the viewport. Startup loads the skater and motion bank once. Push with **W**, steer with **A/D**, ollie with **Space** and step off with **F**. Land on a rail or ledge to grind automatically. Restart with **Home**, switch starts with the menu or return with **Esc**.

![Testing Switchyard using the included Hesh engine](docs/skate.png)

### Hesh parts and locations

The library includes almost 200 pieces from the Hesh park kit, 28 scenery prefabs, 128 decals and the Studio tools. Hesh's ramp, bowl, rail and prop generators run locally in WebAssembly. They produce both their visible shape and the original contact surfaces, coping and grind chains. Recessed bowls at zero height cut the editable ground plane. Place them clear of existing buildings and imported floors.

Foundry Underpass, Parkade B3, Westside Plaza, Midnight Special, The Lido and SunJay Warehouse 1 have fixed base geometry and editable starts. Use **World → Capture map asset** to reuse parts of these maps. Move and scale the capture box, give it a name and save it to the **Captured** category. Its lower centre is the placement pivot. Only triangles and grind segments fully inside the box are included. Any lights inside are copied too. Capture boxes never appear in play. Captured assets reference their source map in the Studio build. Use the same release when sharing projects.

### Decals

Open **Decals** in the library for graffiti, posters, stickers, signs, road paint, dirt, leaks, damage and puddles. Click a tile, then click any surface. The decal wraps over whatever is behind it, including corners and imported models. Keep clicking to place more. **[** and **]** change the size, **Shift + scroll** or **,** and **.** rotate it, and **Esc** stops. Select a placed decal and drag the orange ring to rotate it, or the white handle to slide it from a wall to the floor. Inspector has rotation, opacity, tint, roughness, bump strength and mirroring. Decals never affect skating.

Drop your own PNG, JPG or WebP files on the viewport to use them as decals. Transparent PNGs work best. Files that share a name are joined into one decal, for example **tag.png**, **tag_normal.png** and **tag_roughness.png**.

### Skaters and pedestrians

Press **N** and click points to draw a **Skater path**. **Pedestrian path** is in the library beside it. **Enter** ends a path, a click on the first point closes a loop and **Backspace** removes the last point. Click a rail or ledge with a point at each end and the skater grinds it. Leave at least 4.5 metres before the first point for the approach. Inspector sets what happens at each point, the speed and the number of people. Drag points to move them, then press **P** to watch. A map can have up to four skaters and eight pedestrians. A map without paths is empty.

### Blender workflow

Use metres and apply modifiers. Export a static scene with **File → Export → glTF 2.0**, GLB, +Y Up, UVs, embedded textures and no animation, skinning or Draco compression. On Windows you can drop a trusted .blend on **Blender to GLB.cmd** with Blender installed. It exports the visible geometry and lamps beside the file and refuses to overwrite an existing GLB. OBJ imports geometry only.

Drop the output on Studio. Expand the GLB in **Scene** to see its mesh nodes by name. Select the file to move everything, or pick a child in Scene or directly in the viewport to move, rename, duplicate, hide or delete that mesh. Child positions are relative to the file’s bottom-centre pivot. Shift-click meshes to toggle their collision together. Existing GLB projects gain the tree when opened. Save a backup before editing an older project.

Studio reads the whole Principled BSDF: base colour, normal, roughness, metallic, ambient occlusion and emission, plus vertex colours and point or spot lamps. A short report after each import lists the maps it found, and Inspector keeps it under **Found in the file**. If a map says none, Blender didn't export it. Plug each image straight into the Principled BSDF. Roughness goes into **Roughness** with its colour space on Non-Color, and a normal map goes through a **Normal Map** node. Procedural nodes, colour ramps and mixes need baking to images first. Inspector can strengthen or soften roughness, bumps and glow per mesh. **Flip bumps** fixes a DirectX normal map that looks inside out.

Close the walls and roof of a room so that daylight only enters through its openings. Give lamp fittings an emissive material to make them light the room, or add Blender lamps. **Transparency → From GLB** respects opaque, alpha mask with cutoff, and blend modes, including material and vertex alpha. If Blender exported the material as opaque, choose **Alpha cutout** for foliage or decals, or **Alpha blend** for glass. These controls use the mesh’s original materials. Cameras, sun lamps and animated objects are outside the importer. Images are converted to WebP up to 4096 pixels per side.

To revise a model in Blender, export it again. Select a copy in Studio, choose **Update all copies** in Inspector and pick the replacement file. This replaces every instance in the current project while keeping individual transforms and collision settings. Keep node names stable so Studio can match your mesh edits. Repeated names are matched in file order. Keep the new model's bounds consistent so the bottom-centre pivot stays put. The project menu can remove unused imports. Both operations support undo.

Mesh collision follows imports by default. Choose the skating surface in Inspector. For dense scenery, switch off collision and build a simpler **Collision only** proxy with a second mesh or primitive. These proxies appear translucent blue in the editor. On kit pieces, **Use visible mesh for collision** replaces the authored contact faces. Select an imported GLB mesh to see its detected grind lines in mint. Automatic detection fits straight narrow rails and finds ledges where top and side faces meet. In **Inspector → Skating**, choose a rail, ledge or coping explicitly if needed. Check the preview before skating. For curves, joined structures or a missed edge, set **Grind lines → Off** to avoid duplicate lines. Press **G**, then click two points on the contact line. Adjust rail, ledge or coping, radius, direction and surface in Inspector. Grind lines are separate objects, so Shift-select them when moving their model.

Large models can go straight into Studio. Version 0.5.2 removes the 256 MB import and 512 MB Explorer cutoffs, scene and mesh counts, geometry budgets and the 2 km boundary. Studio reads GLB data as needed, processes OBJ text in chunks and transfers desktop projects in chunks. The status bar shows actual face counts. Hover for vertex and grind counts.

Available memory, GPU buffers, storage and the sizes supported by the file formats and WebAssembly still matter. Reuse textures and disable collision on decoration to improve performance. Keep a skater start above a rideable surface.

## Save and share

Studio autosaves on this device. Press **Ctrl S** to save a separate .hesh project including imported models. Double-click it in Explorer, drop it into Studio, or use the project menu to open a new local copy. Share a .hesh with another mapper on the same release. For older browser projects, use Ctrl S in that browser and open the file in the desktop app. Always keep separate backups.

**Export → Finished map** makes the level for Hesh itself: geometry, collision, all materials, baked light, decals, paths, radar and menu art. Whoever builds the game adds the ZIP with one command. It cannot be opened in Studio again, so always send the **.hesh** file too. Maps exported before 0.6 need a new export to get their materials and light.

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
