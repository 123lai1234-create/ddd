"""3D gallery model audit: import each GLB, collect geometry stats, render gallery-matched views.

Run:
  blender --background --factory-startup --python grade_models.py -- \
      <models_dir> <out_dir> <roster.json> [only_id1,only_id2,...]

Produces:
  <out_dir>/stats.json          per-model metrics
  <out_dir>/renders/<id>_f.png  front  (model-viewer theta=0 equivalent)
  <out_dir>/renders/<id>_q.png  three-quarter (theta=45)
"""
import bpy, json, os, sys, math
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
MODELS_DIR, OUT_DIR, ROSTER_JSON = argv[0], argv[1], argv[2]
ONLY = set(argv[3].split(",")) if len(argv) > 3 and argv[3] else None

RENDER_DIR = os.path.join(OUT_DIR, "renders")
os.makedirs(RENDER_DIR, exist_ok=True)
HDR_URL = "https://donttalk.pages.dev/3d-gallery/env/studio_small_09_1k.hdr"
HDR_PATH = os.path.join(OUT_DIR, "studio_small_09_1k.hdr")

FOV_DEG = 30.0
FILL = 0.75
PHI_DEG = 82.0


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def setup_world(hdr):
    world = bpy.data.worlds.new("W")
    bpy.context.scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    strength = bg.inputs["Strength"]
    if hdr and os.path.exists(hdr):
        tex = nt.nodes.new("ShaderNodeTexEnvironment")
        tex.image = bpy.data.images.load(hdr, check_existing=True)
        nt.links.new(tex.outputs["Color"], bg.inputs["Color"])
        strength.default_value = 0.85
    else:
        bg.inputs["Color"].default_value = (0.25, 0.27, 0.32, 1.0)
        strength.default_value = 1.0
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


def model_stats():
    """Collect metrics for every mesh in the scene (world space)."""
    deps = bpy.context.evaluated_depsgraph_get()
    verts = tris = 0
    mats = set()
    mn = Vector((1e9, 1e9, 1e9))
    mx = Vector((-1e9, -1e9, -1e9))
    mesh_objs = 0
    objects = []
    for ob in bpy.context.scene.objects:
        if ob.type != "MESH":
            continue
        mesh_objs += 1
        me = ob.data
        verts += len(me.vertices)
        me.calc_loop_triangles()
        tris += len(me.loop_triangles)
        for m in me.materials:
            if m:
                mats.add(m.name)
        omn = Vector((1e9, 1e9, 1e9))
        omx = Vector((-1e9, -1e9, -1e9))
        for v in me.vertices:
            w = ob.matrix_world @ v.co
            for i in range(3):
                if w[i] < mn[i]:
                    mn[i] = w[i]
                if w[i] > mx[i]:
                    mx[i] = w[i]
                if w[i] < omn[i]:
                    omn[i] = w[i]
                if w[i] > omx[i]:
                    omx[i] = w[i]
        size = [omx[i] - omn[i] for i in range(3)]
        matinfo = []
        for m in me.materials:
            if not m:
                continue
            bc = alpha = None
            if m.use_nodes:
                bsdf = None
                for n in m.node_tree.nodes:
                    if n.type == "BSDF_PRINCIPLED":
                        bsdf = n
                        break
                if bsdf:
                    for key in ("Base Color", "Alpha"):
                        if key in bsdf.inputs:
                            val = bsdf.inputs[key].default_value
                            if key == "Base Color":
                                bc = [round(float(v), 3) for v in val[:3]]
                            else:
                                alpha = round(float(val), 3)
            matinfo.append({"mat": m.name, "base": bc, "alpha": alpha,
                            "blend": getattr(m, "blend_method", "")})
        objects.append({
            "name": ob.name,
            "tris": len(me.loop_triangles),
            "size": [round(s, 3) for s in size],
            "center": [round((omn[i] + omx[i]) / 2.0, 3) for i in range(3)],
            "mats": matinfo,
        })
    objects.sort(key=lambda o: -(o["size"][0] * o["size"][1] * o["size"][2]))
    imgs = [i for i in bpy.data.images if i.source == "FILE"]
    anims = [a for a in bpy.data.actions]
    return {
        "verts": verts,
        "tris": tris,
        "materials": len(mats),
        "textures": len(imgs),
        "animations": len(anims),
        "mesh_objects": mesh_objs,
        "dims": [round(mx[i] - mn[i], 4) for i in range(3)],
        "min": [round(mn[i], 4) for i in range(3)],
        "max": [round(mx[i], 4) for i in range(3)],
        "objects": objects[:10],
        "empty": verts == 0,
    }


def normalize_and_frame(stats):
    """Centre model on X/Y, put feet on Z=0, build a camera matching model-viewer."""
    mn = Vector(stats["min"])
    mx = Vector(stats["max"])
    off = Vector((-(mn.x + mx.x) / 2.0, -(mn.y + mx.y) / 2.0, -mn.z))
    for ob in bpy.context.scene.objects:
        ob.location = ob.location + off
    # Blender-space bbox after shift. Height = Z (Blender), width = X, depth = Y.
    mn2 = mn + off
    mx2 = mx + off
    width = mx2.x - mn2.x
    height = mx2.z - mn2.z
    depth = mx2.y - mn2.y
    target = Vector((0.0, 0.0, (mn2.z + mx2.z) / 2.0))
    aspect = 300.0 / 400.0
    tan_half = math.tan(math.radians(FOV_DEG) / 2.0)
    d = max(height / (2 * FILL * tan_half), width / (2 * FILL * tan_half * aspect))
    d = min(max(d, 1.0), 12.0)

    cam_data = bpy.data.cameras.new("Cam")
    cam_data.sensor_width = 36.0
    cam_data.lens = 36.0 / (2.0 * tan_half)
    cam = bpy.data.objects.new("Cam", cam_data)
    bpy.context.scene.collection.objects.link(cam)
    bpy.context.scene.camera = cam
    return cam, target, d


def place_camera(cam, target, d, theta_deg):
    phi = math.radians(PHI_DEG)
    th = math.radians(theta_deg)
    # model-viewer offset in glTF (Y-up) space
    off = Vector((math.sin(phi) * math.sin(th), math.cos(phi), math.sin(phi) * math.cos(th))) * d
    # glTF -> Blender: (x, y, z) -> (x, -z, y)
    off_bl = Vector((off.x, -off.z, off.y))
    cam.location = target + off_bl
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()


def setup_render(res=(300, 400), samples=24):
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = samples
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.adaptive_threshold = 0.05
    sc.cycles.max_bounces = 4
    sc.cycles.transmission_bounces = 2
    sc.cycles.use_denoising = True
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = False
    sc.render.image_settings.file_format = "PNG"
    # Standard（忠實呈現貼圖色彩，方便判斷貼圖糊掉／溢色）
    try:
        sc.view_settings.view_transform = "Standard"
    except TypeError:
        pass
    sc.view_settings.look = "None"
    sc.view_settings.exposure = 0.0
    sc.render.image_settings.color_mode = "RGBA"


def main():
    roster = json.load(open(ROSTER_JSON, encoding="utf-8"))
    if not os.path.exists(HDR_PATH):
        try:
            import urllib.request
            urllib.request.urlretrieve(HDR_URL, HDR_PATH)
        except Exception as e:
            print("HDR download failed:", e)

    stats_path = os.path.join(OUT_DIR, "stats.json")
    all_stats = {}
    if os.path.exists(stats_path):
        all_stats = json.load(open(stats_path, encoding="utf-8"))

    for entry in roster:
        mid = entry["id"]
        if ONLY and mid not in ONLY:
            continue
        glb = os.path.join(MODELS_DIR, mid + ".glb")
        if not os.path.exists(glb):
            all_stats[mid] = {"id": mid, "name": entry["name"], "error": "missing file"}
            continue
        clear_scene()
        setup_world(HDR_PATH)
        setup_lights()
        try:
            bpy.ops.import_scene.gltf(filepath=glb)
        except Exception as e:
            all_stats[mid] = {"id": mid, "name": entry["name"], "error": "import failed: %s" % e}
            json.dump(all_stats, open(stats_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
            print("IMPORT FAIL", mid, e)
            continue
        st = model_stats()
        st["id"] = mid
        st["name"] = entry["name"]
        st["num"] = entry.get("num")
        st["rarity"] = entry.get("r")
        st["kind"] = entry.get("kind")
        st["glb_kb"] = round(os.path.getsize(glb) / 1024.0, 1)
        st["source"] = entry.get("mv")
        if not st["empty"]:
            cam, target, d = normalize_and_frame(st)
            setup_render()
            for tag, theta in (("f", 0.0), ("q", 45.0)):
                place_camera(cam, target, d, theta)
                sc = bpy.context.scene
                sc.render.filepath = os.path.join(RENDER_DIR, "%s_%s.png" % (mid, tag))
                bpy.ops.render.render(write_still=True)
            st["cam_distance"] = round(d, 3)
            st["target_z"] = round(target.z, 3)
        all_stats[mid] = st
        json.dump(all_stats, open(stats_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        print("OK %-12s tris=%-7d mats=%-3d tex=%-3d anim=%-2d dims=%s"
              % (mid, st.get("tris", -1), st.get("materials", -1), st.get("textures", -1),
                 st.get("animations", -1), st.get("dims")))


main()
