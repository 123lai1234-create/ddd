# mascot_rig.py — 為 mascot-3d.glb（香菇柯基，TRELLIS.2 生成的單一 fused mesh）
# 補上骨架與三段動畫（Idle / Wave / Bow），再以 Draco 6 匯出。
#
# 背景：原始 GLB 是 0 skin / 0 animation 的靜態模型，沒有 .blend 源檔，
# 所以直接匯入 GLB 綁骨。模型是「弧底無腳」的絨毛造型：沒有腿，
# 骨架照實際形狀設計（root/hips/spine/chest/neck/head + 雙臂各 4 骨，共 14 骨）。
# 舉起的那隻手是角色右手（-X 側），揮手就用它。
#
# 蒙皮：不用 bone-heat 自動權重（fused mesh 容易失敗），改用程序化權重——
# 脊椎鏈依高度 smoothstep 分配、手臂依到骨骼線段的距離接管側邊頂點，
# 最後做 3 次鄰居平均平滑、每頂點最多 4 影響。菇帽（CapBrown 材質）全歸 head。
#
# 用法：blender -b --python blender/mascot_rig.py
# 產出：astro/public/models/mascot-3d.glb（覆寫前請先備份），
#       改完記得跑 cd astro && npm run mascot:stats 同步頁面數字。
#
# 注意（睡衣蛙 v21 教訓）：pose bone 預設 rotation_mode 是 QUATERNION，
# 直接寫 rotation_euler 不會生效，必須先切 'XYZ'；
# 匯出前 armature pose_position 必須是 'POSE' 不是 'REST'，
# 否則動畫會凍結在 rest pose。

import bpy, math, os
import numpy as np

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(REPO, "astro/public/models/mascot-3d.glb")
DST = SRC  # 覆寫同一個檔案；要保留舊版請先自行備份

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
mesh_ob = bpy.data.objects['geometry_0']
me = mesh_ob.data
NV = len(me.vertices)
co = np.empty(NV * 3, dtype=np.float64)
me.vertices.foreach_get("co", co)
co = co.reshape(NV, 3)
mat_of_vert = np.zeros(NV, dtype=np.int32)
for p in me.polygons:
    for vi in p.vertices:
        mat_of_vert[vi] = p.material_index

# ---------- armature ----------
B = {
    'root':       ((0,0,-0.50),(0,0,-0.42), None),
    'hips':       ((0,0,-0.42),(0,0,-0.28), 'root'),
    'spine':      ((0,0,-0.28),(0,0,-0.16), 'hips'),
    'chest':      ((0,0,-0.16),(0,0,-0.05), 'spine'),
    'neck':       ((0,0,-0.05),(0,0, 0.03), 'chest'),
    'head':       ((0,0, 0.03),(0,0, 0.22), 'neck'),
    'shoulder.R': ((-0.06,-0.01,-0.06),(-0.16,-0.03,-0.08), 'chest'),
    'upperarm.R': ((-0.16,-0.03,-0.08),(-0.28,-0.08,-0.15), 'shoulder.R'),
    'forearm.R':  ((-0.28,-0.08,-0.15),(-0.26,-0.17,-0.03), 'upperarm.R'),
    'hand.R':     ((-0.26,-0.17,-0.03),(-0.24,-0.23, 0.06), 'forearm.R'),
    'shoulder.L': (( 0.06,-0.01,-0.06),( 0.16,-0.02,-0.09), 'chest'),
    'upperarm.L': (( 0.16,-0.02,-0.09),( 0.27,-0.05,-0.21), 'shoulder.L'),
    'forearm.L':  (( 0.27,-0.05,-0.21),( 0.26,-0.10,-0.30), 'upperarm.L'),
    'hand.L':     (( 0.26,-0.10,-0.30),( 0.25,-0.13,-0.37), 'forearm.L'),
}
arm = bpy.data.armatures.new("MascotRig")
arm_ob = bpy.data.objects.new("MascotRig", arm)
bpy.context.scene.collection.objects.link(arm_ob)
bpy.context.view_layer.objects.active = arm_ob
bpy.ops.object.mode_set(mode='EDIT')
for name, (h, t, parent) in B.items():
    eb = arm.edit_bones.new(name)
    eb.head = h; eb.tail = t
    if parent:
        eb.parent = arm.edit_bones[parent]
        eb.use_connect = (arm.edit_bones[parent].tail[:] == h)
bpy.ops.object.mode_set(mode='OBJECT')

# ---------- procedural weights ----------
def seg_dist(P, A, Bv):
    AB = Bv - A
    t = np.clip(((P - A) @ AB) / (AB @ AB), 0.0, 1.0)
    Q = A + t[:, None] * AB[None, :]
    return np.linalg.norm(P - Q, axis=1)

def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)

z = co[:, 2]
W = {name: np.zeros(NV) for name in B}
levels = [('root', -0.50, -0.42), ('hips', -0.42, -0.28), ('spine', -0.28, -0.16),
          ('chest', -0.16, -0.05), ('neck', -0.05, 0.03), ('head', 0.03, 0.50)]
blend = 0.055
for name, lo, hi in levels:
    w = smoothstep(lo - blend, lo + blend, z) * (1.0 - smoothstep(hi - blend, hi + blend, z))
    if name == 'root':
        w = 1.0 - smoothstep(lo + 0.02, hi + blend, z)
        w = np.where(z < -0.40, 1.0, w)
    if name == 'head':
        w = smoothstep(lo - blend, lo + blend, z)
    W[name] = np.maximum(W[name], w)
cap = mat_of_vert == 2
W['head'][cap] = 1.0
for n in ('neck', 'chest', 'spine'):
    W[n][cap] = 0.0
chain_names = ['root', 'hips', 'spine', 'chest', 'neck', 'head']
cs = sum(W[n] for n in chain_names); cs[cs == 0] = 1.0
for n in chain_names:
    W[n] /= cs
for side in ('R', 'L'):
    names = [f'shoulder.{side}', f'upperarm.{side}', f'forearm.{side}', f'hand.{side}']
    per = {n: seg_dist(co, np.array(B[n][0]), np.array(B[n][1])) for n in names}
    dmin = np.minimum.reduce(list(per.values()))
    a = 1.0 - smoothstep(0.045, 0.16, dmin)
    a *= (1.0 - smoothstep(-0.10, -0.02, co[:, 0])) if side == 'R' else smoothstep(0.02, 0.10, co[:, 0])
    a *= 1.0 - smoothstep(0.02, 0.08, z)
    inv = {n: 1.0 / (per[n] + 0.02) ** 2 for n in names}
    tot = sum(inv.values())
    for n in names:
        W[n] = a * inv[n] / tot
    for n in chain_names:
        W[n] *= (1.0 - a)
names_all = list(B.keys())
M = np.stack([W[n] for n in names_all], axis=1)
M /= M.sum(axis=1, keepdims=True)
edges = np.empty(len(me.edges) * 2, dtype=np.int32)
me.edges.foreach_get("vertices", edges)
edges = edges.reshape(-1, 2)
src_i = np.concatenate([edges[:, 0], edges[:, 1]])
dst_i = np.concatenate([edges[:, 1], edges[:, 0]])
for _ in range(3):
    acc = M.copy(); cnt = np.ones(NV)
    np.add.at(acc, dst_i, M[src_i] * 0.5)
    np.add.at(cnt, dst_i, 0.5)
    M = acc / cnt[:, None]
    M /= M.sum(axis=1, keepdims=True)
order = np.argsort(-M, axis=1)
mask = np.zeros_like(M); rows = np.arange(NV)
for k in range(4):
    mask[rows, order[:, k]] = 1.0
M *= mask; M[M < 0.01] = 0.0
M /= M.sum(axis=1, keepdims=True)
for i, n in enumerate(names_all):
    vg = mesh_ob.vertex_groups.new(name=n)
    w = M[:, i]
    idx = np.where(w > 0.001)[0]
    q = np.round(w[idx], 2)
    for val in np.unique(q):
        vg.add(idx[q == val].tolist(), float(val), 'REPLACE')
mod = mesh_ob.modifiers.new("Armature", 'ARMATURE')
mod.object = arm_ob
mesh_ob.parent = arm_ob

# ---------- animations (24 fps) ----------
sc = bpy.context.scene
sc.render.fps = 24
D = math.radians
for pb in arm_ob.pose.bones:
    pb.rotation_mode = 'XYZ'

def reset_pose():
    for pb in arm_ob.pose.bones:
        pb.rotation_euler = (0, 0, 0)
        pb.location = (0, 0, 0)

def key(frame, pose):
    reset_pose()
    for bone, rot in pose.items():
        arm_ob.pose.bones[bone].rotation_euler = rot
    for bone in pose:
        arm_ob.pose.bones[bone].keyframe_insert(data_path="rotation_euler", frame=frame)

def make_action(name):
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    arm_ob.animation_data_create()
    arm_ob.animation_data.action = act
    return act

make_action("Idle")  # frames 1..97 = 4.0 s seamless loop
for f in range(1, 98, 8):
    t = (f - 1) / 96.0
    br = math.sin(2 * math.pi * 2 * t)
    sw = math.sin(2 * math.pi * t)
    lk = math.sin(2 * math.pi * t + 1.2)
    key(f, {
        'chest':     (D(1.1) * br, 0, 0),
        'spine':     (D(0.5) * math.sin(2 * math.pi * 2 * t - 0.4), 0, 0),
        'head':      (D(0.6) * br, D(3.5) * lk, D(2.2) * sw),
        'neck':      (0, D(1.5) * lk, D(0.8) * sw),
        'forearm.R': (0, 0, D(2.0) * math.sin(2 * math.pi * t + 0.7)),
        'forearm.L': (0, 0, D(1.2) * math.sin(2 * math.pi * t + 2.1)),
        'upperarm.L': (D(0.8) * br, 0, 0),
        'upperarm.R': (D(0.8) * br, 0, 0),
    })

make_action("Wave")  # frames 1..60 = 2.46 s, rest at both ends
def wave_pose(env, osc):
    return {
        'upperarm.R': (0, 0, D(-8) * env),
        'forearm.R':  (D(8) * env, 0, D(18) * env + D(13) * osc * env),
        'hand.R':     (0, 0, D(10) * osc * env),
        'head':       (0, D(-6) * env, D(-3) * env),
        'neck':       (0, D(-2) * env, 0),
        'chest':      (0, D(-3) * env, 0),
    }
key(1, wave_pose(0, 0))
key(8, wave_pose(1, 0))
for i, f in enumerate(range(14, 45, 6)):
    key(f, wave_pose(1, 1 if i % 2 == 0 else -1))
key(50, wave_pose(1, 0))
key(60, wave_pose(0, 0))

make_action("Bow")  # frames 1..72 = 2.96 s, rest at both ends
# 幅度已收斂（2026-12-11 修「變形」）：原本合計 31° 前傾，菇帽是 0.8 寬的扁圓盤又
# 100% 綁 head，整頂帽跟著翻向前 → 正面投影高度從 0.36 膨脹到 0.57，變成一顆
# 大圓球壓住臉（使用者截圖實證）。合計改為約 14°，臉保持可見、帽子不再翻球。
def bow_pose(k, extra=0.0):
    return {
        'spine':     (D(3.5) * k, 0, 0),
        'chest':     (D(5) * k, 0, 0),
        'neck':      (D(2.5) * k, 0, 0),
        'head':      (D(3 + extra) * k, 0, 0),
        'upperarm.R': (D(-3) * k, 0, 0),
        'upperarm.L': (D(-3) * k, 0, 0),
        'forearm.R': (D(-2) * k, 0, 0),
        'forearm.L': (D(-2) * k, 0, 0),
    }
key(1, bow_pose(0))
key(24, bow_pose(1))
key(46, bow_pose(1, 0.5))
key(72, bow_pose(0))

for act in bpy.data.actions:
    for fc in act.fcurves:
        for kp in fc.keyframe_points:
            kp.interpolation = 'LINEAR'

reset_pose()
arm_ob.data.pose_position = 'POSE'
bpy.ops.export_scene.gltf(
    filepath=DST,
    export_format='GLB',
    export_draco_mesh_compression_enable=True,
    export_draco_mesh_compression_level=6,
    export_animations=True,
    export_animation_mode='ACTIONS',
    export_image_format='AUTO',
)
print("EXPORTED", DST, os.path.getsize(DST))
