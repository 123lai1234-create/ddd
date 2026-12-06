"""Detect each character's facing direction from the rig (left/right bone positions).

Blender convention used here: camera at -Y looking toward +Y = "front view"
(matches the repo's model-viewer camera formula). Viewer-right = +X.
  character faces -Y  =>  its LEFT hand is on the viewer's right => LeftHand.x > RightHand.x
  character faces +Y  =>  LEFT hand at -X => LeftHand.x < RightHand.x
Output also the equivalent model-viewer theta (0 = front, 180 = back).
"""
import bpy, json, os, sys, re

argv = sys.argv[sys.argv.index("--") + 1:]
MODELS_DIR, OUT_DIR, ROSTER_JSON = argv[0], argv[1], argv[2]
os.makedirs(OUT_DIR, exist_ok=True)

LEFT_RE = re.compile(r"(^|[.:_])(left|l)([.:_]|$)", re.I)
RIGHT_RE = re.compile(r"(^|[.:_])(right|r)([.:_]|$)", re.I)


def find_lr_bones():
    pairs = []
    for arm in bpy.context.scene.objects:
        if arm.type != "ARMATURE":
            continue
        for b in arm.data.bones:
            names = [b.name] + [pb.name for pb in b.children]
            lx = [arm.matrix_world @ b.head for b in arm.data.bones if LEFT_RE.search(b.name)]
            rx = [arm.matrix_world @ b.head for b in arm.data.bones if RIGHT_RE.search(b.name)]
            if lx and rx:
                lx.sort(key=lambda v: v.x)
                rx.sort(key=lambda v: v.x)
                pairs.append({
                    "armature": arm.name,
                    "left_x": round(sum(v.x for v in lx) / len(lx), 4),
                    "right_x": round(sum(v.x for v in rx) / len(rx), 4),
                    "left_names": [b.name for b in arm.data.bones if LEFT_RE.search(b.name)][:4],
                    "right_names": [b.name for b in arm.data.bones if RIGHT_RE.search(b.name)][:4],
                })
    return pairs


def mesh_named_head():
    for ob in bpy.context.scene.objects:
        if ob.type == "MESH" and re.search(r"head|face", ob.name, re.I):
            omn = [1e9] * 3
            omx = [-1e9] * 3
            for v in ob.data.vertices:
                w = ob.matrix_world @ v.co
                for i in range(3):
                    omn[i] = min(omn[i], w[i])
                    omx[i] = max(omx[i], w[i])
            return {"name": ob.name, "min": [round(x, 3) for x in omn], "max": [round(x, 3) for x in omx]}
    return None


roster = json.load(open(ROSTER_JSON, encoding="utf-8"))
report = {}
for entry in roster:
    mid = entry["id"]
    glb = os.path.join(MODELS_DIR, mid + ".glb")
    if not os.path.exists(glb):
        continue
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=glb)
    pairs = find_lr_bones()
    head = mesh_named_head()
    info = {"id": mid, "name": entry["name"], "arms": pairs, "head": head}
    if pairs:
        p = pairs[0]
        faces_neg_y = p["left_x"] > p["right_x"]
        info["faces_blender_neg_y"] = faces_neg_y
        info["model_viewer_theta0"] = "front" if faces_neg_y else "back"
        info["fix_rotate_y_deg"] = 0 if faces_neg_y else 180
    report[mid] = info
    json.dump(report, open(os.path.join(OUT_DIR, "facing.json"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)
    print("%-12s %s" % (mid, info.get("model_viewer_theta0", "?")))
