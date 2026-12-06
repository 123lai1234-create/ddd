"""Targeted material fixes for gallery models.

jobs:
  lens      <id> <alpha>            raise the near-transparent goggle lens alpha
  grade     <id> <factor> <prefix>   multiply the base colour of matching materials
                                    (prefix '*' = every material except the face one)

Each job exports the result and renders a front view next to the untouched
original so the change can be judged.
"""
import bpy, math, os, sys
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
MODELS_DIR, OUT_DIR, ROSTER_JSON, JOB = argv[0], argv[1], argv[2], argv[3]
HDR = os.path.join(OUT_DIR, "studio_small_09_1k.hdr")
VAR = os.path.join(OUT_DIR, "variants")
REP = os.path.join(OUT_DIR, "repaired")
os.makedirs(VAR, exist_ok=True)
os.makedirs(REP, exist_ok=True)


def setup_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    world = bpy.data.worlds.new("W")
    bpy.context.scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    if os.path.exists(HDR):
        tex = nt.nodes.new("ShaderNodeTexEnvironment")
        tex.image = bpy.data.images.load(HDR, check_existing=True)
        nt.links.new(tex.outputs["Color"], bg.inputs["Color"])
        bg.inputs["Strength"].default_value = 0.85
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])
    for name, loc, energy in (("Key", (2.2, -2.6, 3.0), 300.0), ("Rim", (0.4, 3.0, 2.4), 150.0)):
        data = bpy.data.lights.new(name, type="AREA")
        data.energy = energy
        data.size = 2.0
        ob = bpy.data.objects.new(name, data)
        bpy.context.scene.collection.objects.link(ob)
        ob.location = loc
        ob.rotation_euler = (Vector((0, 0, 0.9)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = 24
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.adaptive_threshold = 0.05
    sc.cycles.use_denoising = True
    sc.render.resolution_x, sc.render.resolution_y = 300, 400
    sc.render.image_settings.file_format = "PNG"
    try:
        sc.view_settings.view_transform = "Standard"
    except TypeError:
        pass


def render_front(tag, dist, target):
    cam_data = bpy.data.cameras.new("Cam")
    tan_half = math.tan(math.radians(30) / 2)
    cam_data.sensor_width = 36.0
    cam_data.lens = 36.0 / (2 * tan_half)
    cam = bpy.data.objects.new("Cam", cam_data)
    bpy.context.scene.collection.objects.link(cam)
    bpy.context.scene.camera = cam
    cam.location = Vector(target) + Vector((0.0, -dist, 0.12 * dist))
    cam.rotation_euler = (Vector(target) - cam.location).to_track_quat("-Z", "Y").to_euler()
    bpy.context.scene.render.filepath = os.path.join(VAR, "%s.png" % tag)
    bpy.ops.render.render(write_still=True)


def export_glb(path):
    bpy.ops.object.select_all(action="DESELECT")
    for ob in bpy.context.scene.objects:
        if ob.type in {"MESH", "ARMATURE"}:
            ob.select_set(True)
    bpy.context.view_layer.objects.active = next(
        (o for o in bpy.context.scene.objects if o.type == "MESH"), None)
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True,
                              export_apply=True, export_yup=True, export_animations=True,
                              export_draco_mesh_compression_enable=True,
                              export_draco_mesh_compression_level=6)


def head_target():
    for ob in bpy.context.scene.objects:
        if ob.type == "MESH" and ob.name.lower().startswith("head"):
            omn = Vector((1e9,) * 3)
            omx = Vector((-1e9,) * 3)
            for v in ob.data.vertices:
                w = ob.matrix_world @ v.co
                for i in range(3):
                    omn[i] = min(omn[i], w[i])
                    omx[i] = max(omx[i], w[i])
            return (0.0, 0.0, (omn.z + omx.z) / 2)
    return (0.0, 0.0, 1.0)


def principled(mat):
    if not mat.use_nodes:
        return None
    for n in mat.node_tree.nodes:
        if n.type == "BSDF_PRINCIPLED":
            return n
    return None


def main():
    if JOB == "lens":
        mid, alpha = argv[4], float(argv[5])
        setup_scene()
        bpy.ops.import_scene.gltf(filepath=os.path.join(MODELS_DIR, mid + ".glb"))
        touched = []
        for mat in bpy.data.materials:
            if "glass" in mat.name.lower() or "lens" in mat.name.lower():
                b = principled(mat)
                if b and "Alpha" in b.inputs:
                    old = b.inputs["Alpha"].default_value
                    b.inputs["Alpha"].default_value = alpha
                    mat.blend_method = "BLEND"
                    touched.append("%s alpha %.2f->%.2f" % (mat.name, old, alpha))
        print("lens fixes:", touched)
        render_front("%s_lens" % mid, 4.0, head_target())
        export_glb(os.path.join(REP, mid + ".glb"))
        print("exported", os.path.join(REP, mid + ".glb"))
        return

    if JOB == "grade":
        mid, factor, prefix = argv[4], float(argv[5]), argv[6]
        setup_scene()
        bpy.ops.import_scene.gltf(filepath=os.path.join(MODELS_DIR, mid + ".glb"))
        touched = []
        for mat in bpy.data.materials:
            if prefix != "*" and not mat.name.lower().startswith(prefix.lower()):
                continue
            if "face" in mat.name.lower() or "cardproj" in mat.name.lower():
                continue
            b = principled(mat)
            if not b or "Base Color" not in b.inputs:
                continue
            v = b.inputs["Base Color"].default_value
            old = tuple(round(float(x), 3) for x in v[:3])
            v[0] = min(1.0, v[0] * factor)
            v[1] = min(1.0, v[1] * factor)
            v[2] = min(1.0, v[2] * factor)
            touched.append("%s %s->%s" % (mat.name, old,
                                           tuple(round(float(x), 3) for x in v[:3])))
        print("graded:", touched)
        render_front("%s_grade%0.2f" % (mid, factor), 4.0, head_target())
        if len(argv) > 7 and argv[7] == "export":
            export_glb(os.path.join(REP, mid + ".glb"))
            print("exported", os.path.join(REP, mid + ".glb"))
        return


main()
