"""Delete named pieces from a rigged gallery GLB and re-export it.

Used for the models whose head carries stray parts that float in front of the
face card (qing: four HairShade slabs and three Fringe panels; chemist: the
mismatched 3D goggles).  The rig, the skin and the animation are kept as they
are, only the listed objects are dropped.

usage:
  blender --background --factory-startup --python gallery_prune.py -- \
      <in.glb> <out.glb> Name1,Name2,Name3
"""
import bpy, os, sys

argv = sys.argv[sys.argv.index("--") + 1:]
SRC, DST = argv[0], argv[1]
NAMES = [n for n in argv[2].split(",") if n]

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
print("imported", SRC, "objects:", len(bpy.data.objects))

removed = []
for name in NAMES:
    ob = bpy.data.objects.get(name)
    if ob is None:
        print("NOT FOUND:", name)
        continue
    data = ob.data
    bpy.data.objects.remove(ob, do_unlink=True)
    if data is not None and data.users == 0:
        try:
            bpy.data.meshes.remove(data)
        except Exception:
            pass
    removed.append(name)
print("removed", removed)

bpy.ops.object.select_all(action="DESELECT")
for ob in bpy.context.scene.objects:
    if ob.type in {"MESH", "ARMATURE"}:
        ob.select_set(True)
bpy.context.view_layer.objects.active = next(
    (o for o in bpy.context.scene.objects if o.type == "MESH"), None)
bpy.ops.export_scene.gltf(filepath=DST, export_format="GLB", use_selection=True,
                          export_apply=True, export_yup=True, export_animations=True,
                          export_draco_mesh_compression_enable=True,
                          export_draco_mesh_compression_level=6)
print("exported", DST, os.path.getsize(DST))
