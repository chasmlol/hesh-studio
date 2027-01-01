"""Convert the visible static meshes and lamps in a .blend using the user's local Blender."""
from pathlib import Path
import bpy

original = Path(bpy.data.filepath)
dest = original.with_suffix(".glb")
if dest.exists():
    raise FileExistsError(f"Keep or rename your existing export first: {dest}")
for obj in bpy.context.scene.objects:
    obj.select_set(obj.visible_get() and obj.type in {"MESH","CURVE","FONT","SURFACE","LIGHT"})
if all(obj.type == "LIGHT" for obj in bpy.context.selected_objects):
    raise ValueError("No visible geometry in the active scene.")
bpy.ops.export_scene.gltf(filepath=str(dest),export_format="GLB",use_selection=True,export_apply=True,
                          export_animations=False,export_skins=False,export_yup=True,
                          export_lights=True)
print(f"Import {dest.name} in Hesh Studio.")
