"""Strip helper geometry (TRELLIS environment icosphere / planes) from gallery GLBs,
keep the character exactly where it is, re-export Draco GLB, and re-render with
corrected framing.

Run:
  blender --background --factory-startup --python clean_models.py -- \
      <models_dir> <out_dir> <roster.json> [only_id1,only_id2,...]
"""
import bpy, json, os, sys, math
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
MODELS_DIR, OUT_DIR, ROSTER_JSON = argv[0], argv[1], argv[2]
ONLY = set(argv[3].split(",")) if len(argv) > 3 and argv[3] else None

CLEAN_DIR = os.path.join(OUT_DIR, "clean")
RENDER_DIR = os.path.join(OUT_DIR, "renders_clean")
os.makedirs(CLEAN_DIR, exist_ok=True)
os.makedirs(RENDER_DIR, exist_ok=True)
HDR_PATH = os.path.join(OUT_DIR, "studio_small_09_1k.hdr")

FOV_DEG = 30.0
FILL = 0.75
PHI_DEG = 82.0

# TRELLIS bakes an environment icosphere (radius ~1, centered at origin) plus
# occasional ground/backdrop planes into every character GLB.
HELPER_RE = ("icosphere", "ground", "backdrop", "environment", "env_sphere")


def is_helper(ob):
    name = ob.name.lower()
    if any(k in name for k in HELPER_RE):
        return True
    if ob.type != "MESH":
        return False
    # a huge, nearly-spherical, origin-centred, low-poly blob is the env sphere
    me = ob.data
    if len(me.vertices) > 400:
        return False
    omn = Vector((1e9,) * 3)
    omx = Vector((-1e9,) * 3)
    for v in me.vertices:
        w = ob.matrix_world @ v.co
        for i in range(3):
            omn[i] = min(omn[i], w[i])
            omx[i] = max(omx[i], w[i])
    size = [omx[i] - omn[i] for i in range(3)]
    center = [(omn[i] + omx[i]) / 2.0 for i in range(3)]
    if min(size) > 1.5 and max(size) < 4.0 and max(abs(c) for c in center) < 0.35:
        return True
    return False


def bbox_of_meshes():
    mn = Vector((1e9, 1e9, 1e9))
    mx = Vector((-1e9, -1e9, -1e9))
    for ob in bpy.context.scene.objects:
        if ob.type != "MESH":
            continue
        for v in ob.data.vertices:
            w = ob.matrix_world @ v.co
            for i in range(3):
                mn[i] = min(mn[i], w[i])
                mx[i] = max(mx[i], w[i])
    return mn, mx


def setup_world():
    world = bpy.data.worlds.new("W")
    bpy.context.scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    if os.path.exists(HDR_PATH):
        tex = nt.nodes.new("ShaderNodeTexEnvironment")
        tex.image = bpy.data.images.load(HDR_PATH, check_existing=True)
        nt.links.new(tex.outputs["Color"], bg.inputs["Color"])
        bg.inputs["Strength"].default_value = 0.85
    else:
        bg.inputs["Color"].default_value = (0.25, 0.27, 0.32, 1.0)
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])


def setup_lights():
    for name, loc, energy, size, color in (
        ("Key", (2.2, -2.6, 3.0), 420.0, 2.0, (1.0, 0.96, 0.9)),
        ("Fill", (-2.6, -1.6, 1.6), 140.0, 3.0, (0.82, 0.88, 1.0)),
        ("Rim", (0.4, 3.0, 2.4), 200.0, 2.0, (1.0, 0.92, 0.85)),
    ):
        data = bpy.data.lights.new(name, type="AREA")
        data.energy = energy
        data.size = size
        data.color = color
        ob = bpy.data.objects.new(name, data)
        bpy.context.scene.collection.objects.link(ob)
        ob.location = loc
        d = Vector((0, 0, 0.9)) - Vector(loc)
        ob.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()


def setup_render(res=(300, 400), samples=24):
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = samples
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.adaptive_threshold = 0.05
    sc.cycles.max_bounces = 4
    sc.cycles.use_denoising = True
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGBA"
    try:
        sc.view_settings.view_transform = "Standard"
    except TypeError:
        pass
    sc.view_settings.look = "None"


def frame_and_render(tag):
    mn, mx = bbox_of_meshes()
    if mn.x > 1e8:
        return None
    width = mx.x - mn.x
    height = mx.z - mn.z
    target = Vector((0.0, 0.0, (mn.z + mx.z) / 2.0))
    # keep the model's original world position; only centre X/Y for framing
    cam_data = bpy.data.cameras.new("Cam")
    tan_half = math.tan(math.radians(FOV_DEG) / 2.0)
    cam_data.sensor_width = 36.0
    cam_data.lens = 36.0 / (2.0 * tan_half)
    cam = bpy.data.objects.new("Cam", cam_data)
    bpy.context.scene.collection.objects.link(cam)
    bpy.context.scene.camera = cam
    aspect = 300.0 / 400.0
    d = max(height / (2 * FILL * tan_half), width / (2 * FILL * tan_half * aspect))
    d = min(max(d, 0.6), 12.0)
    for th_tag, theta in (("f", 0.0), ("q", 45.0)):
        phi = math.radians(PHI_DEG)
        th = math.radians(theta)
        off = Vector((math.sin(phi) * math.sin(th), math.cos(phi),
                      math.sin(phi) * math.cos(th))) * d
        off_bl = Vector((off.x, -off.z, off.y))
        cam.location = target + off_bl
        cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
        bpy.context.scene.render.filepath = os.path.join(RENDER_DIR, "%s_%s.png" % (tag, th_tag))
        bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(cam, do_unlink=True)
    return {"dims": [round(mx[i] - mn[i], 4) for i in range(3)],
            "min": [round(mn[i], 4) for i in range(3)],
            "max": [round(mx[i], 4) for i in range(3)],
            "cam_distance": round(d, 3)}


def main():
    roster = json.load(open(ROSTER_JSON, encoding="utf-8"))
    report_path = os.path.join(OUT_DIR, "clean_report.json")
    report = {}
    if os.path.exists(report_path):
        report = json.load(open(report_path, encoding="utf-8"))
    for entry in roster:
        mid = entry["id"]
        if ONLY and mid not in ONLY:
            continue
        src = os.path.join(MODELS_DIR, mid + ".glb")
        if not os.path.exists(src):
            continue
        bpy.ops.wm.read_factory_settings(use_empty=True)
        setup_world()
        setup_lights()
        bpy.ops.import_scene.gltf(filepath=src)
        removed = []
        for ob in list(bpy.context.scene.objects):
            if is_helper(ob):
                removed.append({"name": ob.name, "tris": len(ob.data.vertices) if ob.type == "MESH" else 0})
                bpy.data.objects.remove(ob, do_unlink=True)
        setup_render()
        info = frame_and_render(mid) or {}
        out_glb = os.path.join(CLEAN_DIR, mid + ".glb")
        bpy.ops.object.select_all(action="DESELECT")
        for ob in bpy.context.scene.objects:
            if ob.type in {"MESH", "ARMATURE"}:
                ob.select_set(True)
        bpy.context.view_layer.objects.active = next(
            (o for o in bpy.context.scene.objects if o.type == "MESH"), None)
        bpy.ops.export_scene.gltf(
            filepath=out_glb, export_format="GLB", use_selection=True, export_apply=True,
            export_yup=True, export_animations=True,
            export_draco_mesh_compression_enable=True,
            export_draco_mesh_compression_level=6)
        report[mid] = {
            "id": mid, "name": entry["name"], "removed": removed,
            "src_kb": round(os.path.getsize(src) / 1024.0, 1),
            "out_kb": round(os.path.getsize(out_glb) / 1024.0, 1),
            **info,
        }
        json.dump(report, open(report_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        print("CLEAN %-12s removed=%-28s dims=%s  %sKB -> %sKB"
              % (mid, ",".join(r["name"] for r in removed) or "-",
                 info.get("dims"), report[mid]["src_kb"], report[mid]["out_kb"]))


main()
