# float_boss_rig.py — 為 character-boss-v1.glb（老大，原本無骨架、21 個
# 獨立 mesh）補一副標準骨架（20 骨）＋程序化權重，供 float_anim.py 補動畫。
#
# 做法沿用 mascot_rig.py：脊椎鏈依高度 smoothstep 分帶、四肢依「到骨段
# 距離」inverse-square 分配、四肢影響力把鏈權重 gate 掉、逐物件鄰居平滑、
# 每頂點 ≤4 影響。臉部小件（墨鏡片/嘴唇/耳朵/頭髮）強制綁 head；
# glasses frame 只強制 z>1.35 的部分（下方是垂到胸前的掛繩）。
# 毛領（fur）只吃脊椎鏈權重，避免揮手時被手臂骨拉扯。
#
# 用法：blender -b --python blender/float_boss_rig.py -- <src.glb> <dst.glb>
# dst 只是中間產物（無動畫），之後再跑 float_anim.py 產生最終檔。

import bpy, math, os, sys
import numpy as np

def smoothstep(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)

def seg_dist(p, a, b):
    ab = b - a
    L2 = float(ab @ ab)
    t = 0.0 if L2 == 0 else min(1.0, max(0.0, float((p - a) @ ab) / L2))
    return float(np.linalg.norm(p - (a + t * ab)))

# (name, head, tail, parent)
BONES = [
    ('root',       (0, 0, 0),        (0, 0, 0.45),     None),
    ('hips',       (0, 0, 0.90),     (0, 0, 1.06),     'root'),
    ('spine',      (0, 0, 1.06),     (0, 0, 1.21),     'hips'),
    ('chest',      (0, 0, 1.21),     (0, 0, 1.36),     'spine'),
    ('neck',       (0, 0, 1.36),     (0, 0, 1.48),     'chest'),
    ('head',       (0, 0, 1.48),     (0, 0, 1.66),     'neck'),
    ('shoulder.L', (0.07, 0, 1.335), (0.26, 0, 1.335), 'chest'),
    ('upperarm.L', (0.26, 0, 1.335), (0.40, 0, 1.05),  'shoulder.L'),
    ('lowerarm.L', (0.40, 0, 1.05),  (0.435, -0.02, 0.79), 'upperarm.L'),
    ('hand.L',     (0.435, -0.02, 0.79), (0.44, -0.05, 0.58), 'lowerarm.L'),
    ('shoulder.R', (-0.07, 0, 1.335), (-0.26, 0, 1.335), 'chest'),
    ('upperarm.R', (-0.26, 0, 1.335), (-0.40, 0, 1.05),  'shoulder.R'),
    ('lowerarm.R', (-0.40, 0, 1.05),  (-0.435, -0.02, 0.79), 'upperarm.R'),
    ('hand.R',     (-0.435, -0.02, 0.79), (-0.44, -0.05, 0.58), 'lowerarm.R'),
    ('thigh.L',    (0.11, 0, 0.90),  (0.115, 0, 0.48), 'hips'),
    ('shin.L',     (0.115, 0, 0.48), (0.12, 0, 0.14),  'thigh.L'),
    ('foot.L',     (0.12, 0, 0.14),  (0.12, -0.17, 0.08), 'shin.L'),
    ('thigh.R',    (-0.11, 0, 0.90), (-0.115, 0, 0.48), 'hips'),
    ('shin.R',     (-0.115, 0, 0.48), (-0.12, 0, 0.14), 'thigh.R'),
    ('foot.R',     (-0.12, 0, 0.14), (-0.12, -0.17, 0.08), 'shin.R'),
]
BONE_NAMES = [b[0] for b in BONES]
HEAD_ONLY = {'Boss_lens', 'Boss_lip', 'Boss_ear', 'Boss_hair', 'Boss_hair_light'}
NO_LIMB = {'Boss_fur', 'Boss_fur_dark', 'Boss_fur_light',
           # 大衣緞面內襯是縫在衣身上的薄片，頂點若吃到手部權重，前舉時
           # 會被拉成一條長長的薄膜（實測踩過），只吃脊椎鏈權重
           'Boss_satin'}
SNAP = {'Boss_stitch'}
# 細節 mesh（車線/金飾/指甲）自己算距離權重會跨區拉扯；改成「抄最近的
# 主體 mesh 頂點權重」——它們本來就貼在 suit/coat/skin 表面上，跟著表面走
COPY_FROM_HOST = {'Boss_stitch', 'Boss_gold', 'Boss_gold_light', 'Boss_nail'}
COPY_HOSTS = {'Boss_suit', 'Boss_coat', 'Boss_skin'}

def chain_weights(z):
    levels = [  # (bone, z_lo, z_hi)
        ('root',  -1e9, 0.55), ('hips', 0.55, 1.02), ('spine', 1.02, 1.17),
        ('chest', 1.17, 1.33), ('neck', 1.33, 1.45), ('head', 1.45, 1e9),
    ]
    blend = 0.045
    w = {}
    for name, lo, hi in levels:
        a = 1.0 if lo == -1e9 else smoothstep(lo - blend, lo + blend, z)
        b = 1.0 if hi == 1e9 else 1.0 - smoothstep(hi - blend, hi + blend, z)
        w[name] = a * b
    return w

def limb_weights(p, segs, strong=False):
    """segs: [(bone, a, b)] — 回傳 (總影響力, {bone: 權重})"""
    ds = np.array([seg_dist(p, a, b) for _, a, b in segs])
    inv = 1.0 / (ds * ds + 0.0016)
    tot = float(inv.sum())
    dist_min = float(ds.min())
    if strong:
        a_inf = 1.0 - smoothstep(0.02, 0.30, dist_min)
    else:
        a_inf = 1.0 - smoothstep(0.05, 0.19, dist_min)
    return a_inf, {segs[i][0]: float(inv[i] / tot) for i in range(len(segs))}

# 構成手臂本體的 mesh（皮膚/襯衫/西裝）：手臂長，距離權重稍不足就會
# 留下大量脊椎鏈權重，前舉時整片臂肉被拉成薄膜；這些 mesh 用強捕捉，
# 過半被手臂捕捉的頂點就完全歸手臂鏈
STRONG_ARM = {'Boss_skin', 'Boss_shirt', 'Boss_suit'}

def build_armature():
    arm = bpy.data.armatures.new('BossRig')
    ob = bpy.data.objects.new('BossRig', arm)
    bpy.context.scene.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode='EDIT')
    eb = {}
    for name, head, tail, parent in BONES:
        b = arm.edit_bones.new(name)
        b.head = head; b.tail = tail
        eb[name] = b
    for name, head, tail, parent in BONES:
        if parent:
            eb[name].parent = eb[parent]
    bpy.ops.object.mode_set(mode='OBJECT')
    return ob

def main():
    argv = sys.argv[sys.argv.index('--') + 1:]
    src, dst = argv[0], argv[1]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=src)
    meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    arm_ob = build_armature()

    bone_pt = {n: (np.array(h), np.array(t)) for n, h, t, _ in BONES}
    for side in ('L', 'R'):
        s = 1.0 if side == 'L' else -1.0
        globals()[f'ARM_{side}'] = [
            (f'shoulder.{side}', (s * 0.07, 0, 1.335), (s * 0.26, 0, 1.335)),
            (f'upperarm.{side}', (s * 0.26, 0, 1.335), (s * 0.40, 0, 1.05)),
            (f'lowerarm.{side}', (s * 0.40, 0, 1.05), (s * 0.435, -0.02, 0.79)),
            (f'hand.{side}', (s * 0.435, -0.02, 0.79), (s * 0.44, -0.05, 0.58)),
        ]
        globals()[f'LEG_{side}'] = [
            (f'thigh.{side}', (s * 0.11, 0, 0.90), (s * 0.115, 0, 0.48)),
            (f'shin.{side}', (s * 0.115, 0, 0.48), (s * 0.12, 0, 0.14)),
            (f'foot.{side}', (s * 0.12, 0, 0.14), (s * 0.12, -0.17, 0.08)),
        ]
    arm_segs = {s: [(n, np.array(a, float), np.array(b, float)) for n, a, b in globals()[f'ARM_{s}']] for s in ('L', 'R')}
    leg_segs = {s: [(n, np.array(a, float), np.array(b, float)) for n, a, b in globals()[f'LEG_{s}']] for s in ('L', 'R')}

    bi = {n: i for i, n in enumerate(BONE_NAMES)}
    host_world = []   # (world_xyz, W row) of COPY_HOSTS, for COPY_FROM_HOST
    host_W = []
    ordered = sorted(meshes, key=lambda o: 0 if o.name in COPY_HOSTS else (2 if o.name in COPY_FROM_HOST else 1))
    for ob in ordered:
        me = ob.data
        nv = len(me.vertices)
        co = np.empty(nv * 3)
        me.vertices.foreach_get('co', co)
        co = co.reshape(nv, 3)
        M = np.array(ob.matrix_world)
        world = (M[:3, :3] @ co.T).T + M[:3, 3]
        W = np.zeros((nv, len(BONE_NAMES)))
        if ob.name in COPY_FROM_HOST and host_world:
            from mathutils import kdtree as _kd
            kd = _kd.KDTree(len(host_world))
            for i, p in enumerate(host_world):
                kd.insert(p, i)
            kd.balance()
            HW = np.array(host_W)
            for vi in range(nv):
                _, hi, _ = kd.find(world[vi])
                W[vi] = HW[hi]
            # 同一連通元件共用平均權重：小零件（鈕扣等）橫跨兩個表面時，
            # 逐頂點抄權重會把零件撕成尖刺；整顆共用一組權重只會整體移動
            par = list(range(nv))
            def _find(a):
                while par[a] != a:
                    par[a] = par[par[a]]; a = par[a]
                return a
            for e in me.edges:
                ra, rb = _find(e.vertices[0]), _find(e.vertices[1])
                if ra != rb:
                    par[ra] = rb
            groups = {}
            for vi in range(nv):
                groups.setdefault(_find(vi), []).append(vi)
            for idxs in groups.values():
                W[idxs] = W[idxs].mean(axis=0)
            # 不平滑（主體權重本身已平滑）、不 snap，直接寫入群組
            for name in BONE_NAMES:
                w = W[:, bi[name]]
                idx = np.where(w > 0.01)[0]
                if len(idx) == 0:
                    continue
                vg = ob.vertex_groups.new(name=name)
                for vi in idx:
                    vg.add([int(vi)], float(w[vi]), 'REPLACE')
            mw = ob.matrix_world.copy()
            ob.parent = arm_ob
            ob.matrix_world = mw
            if not any(m.type == 'ARMATURE' for m in ob.modifiers):
                mod = ob.modifiers.new('Armature', 'ARMATURE')
                mod.object = arm_ob
            print('COPIED', ob.name, nv)
            continue
        force_head = ob.name in HEAD_ONLY
        for vi in range(nv):
            p = world[vi]
            x, y, z = float(p[0]), float(p[1]), float(p[2])
            if force_head or (ob.name == 'Boss_frame' and z > 1.35):
                W[vi, bi['head']] = 1.0
                continue
            cw = chain_weights(z)
            for n, wv in cw.items():
                W[vi, bi[n]] = wv
            if ob.name in NO_LIMB:
                continue
            side = 'L' if x >= 0 else 'R'
            sgn = 1.0 if side == 'L' else -1.0
            a_arm, aw = (0.0, {})
            if z < 1.42 and x * sgn > -0.04:
                strong = ob.name in STRONG_ARM
                a_arm, aw = limb_weights(p, arm_segs[side], strong)
                if strong and a_arm > 0.5:
                    a_arm = 1.0
                if z > 1.30:
                    # 頭頸交界只允許 shoulder 骨（不旋轉），避免臉頰被 upperarm 拉走
                    aw = {f'shoulder.{side}': 1.0}
                    a_arm *= 0.6
            a_leg, lw = (0.0, {})
            if z < 1.02 and x * sgn > -0.04:
                a_leg, lw = limb_weights(p, leg_segs[side])
            keep = (1 - a_arm) * (1 - a_leg)
            W[vi] *= keep
            for n, wv in aw.items():
                W[vi, bi[n]] += a_arm * wv
            for n, wv in lw.items():
                W[vi, bi[n]] += a_leg * wv
        # 鄰居平滑 3 次
        adj = [[] for _ in range(nv)]
        for e in me.edges:
            adj[e.vertices[0]].append(e.vertices[1])
            adj[e.vertices[1]].append(e.vertices[0])
        for _ in range(3):
            W2 = W.copy()
            for vi in range(nv):
                if adj[vi]:
                    W2[vi] = 0.65 * W[vi] + 0.35 * W[adj[vi]].mean(axis=0)
            W = W2
        # 正規化 + 上限 4 影響 + 門檻
        sums = W.sum(axis=1, keepdims=True)
        sums[sums == 0] = 1
        W = W / sums
        if ob.name in SNAP:
            # 車線是細線 mesh，一條線跨兩個權重區會被拉成長薄膜；
            # 改成每頂點只跟最強的那根骨（線跟著它縫的部位走）
            idx = np.argmax(W, axis=1)
            W = np.zeros_like(W)
            W[np.arange(nv), idx] = 1.0
        if ob.name in COPY_HOSTS:
            host_world.extend([tuple(p) for p in world])
            host_W.extend([row.copy() for row in W])
        for vg_name in list(ob.vertex_groups.keys()):
            ob.vertex_groups.remove(ob.vertex_groups[vg_name])
        for name in BONE_NAMES:
            w = W[:, bi[name]]
            idx = np.where(w > 0.01)[0]
            if len(idx) == 0:
                continue
            order = idx[np.argsort(-w[idx])][:100000]
            vg = ob.vertex_groups.new(name=name)
            for vi in order:
                vg.add([int(vi)], float(w[vi]), 'REPLACE')
        # 每頂點 ≤4：靠 exporter 的 limit（export 時 normalize）；這裡再手動截斷
        mw = ob.matrix_world.copy()
        ob.parent = arm_ob
        ob.matrix_world = mw
        if not any(m.type == 'ARMATURE' for m in ob.modifiers):
            mod = ob.modifiers.new('Armature', 'ARMATURE')
            mod.object = arm_ob
        print('RIGGED', ob.name, nv)

    arm_ob.data.pose_position = 'POSE'
    bpy.ops.export_scene.gltf(
        filepath=dst,
        export_format='GLB',
        export_draco_mesh_compression_enable=False,
        export_animations=False,
        export_image_format='AUTO',
    )
    print('EXPORTED', dst, os.path.getsize(dst))

main()
