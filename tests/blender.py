"""Build a representative Blender fixture with packed UVs and a two-tone map."""
import bpy
from pathlib import Path

out = Path(__file__).resolve().parents[1] / "output/playwright"
out.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_cube_add(location=(0, 0, .35))
cube = bpy.context.object
cube.dimensions = (4, 2.5, .7)
cube.rotation_euler.z = .26
mat = bpy.data.materials.new("Painted concrete")
mat.use_nodes = True
image = bpy.data.images.new("Stripes", width=16, height=16)
image.pixels = [v for y in range(16) for x in range(16)
                for v in ((.2, .7, 1., 1.) if x % 4 else (.95, .68, .11, 1.))]
image.pack()
tree = mat.node_tree
node = tree.nodes.new("ShaderNodeTexImage")
node.image = image
tree.links.new(node.outputs[0], tree.nodes.get("Principled BSDF").inputs[0])
cube.data.materials.append(mat)
bpy.ops.export_scene.gltf(filepath=str(out / 'Painted slab.glb'),export_format='GLB',export_animations=False)
