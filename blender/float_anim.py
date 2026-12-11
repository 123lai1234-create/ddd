# float_anim.py — 為已有標準骨架（root/hips/spine/chest/neck/head +
# shoulder/upperarm/lowerarm/hand + thigh/shin/foot，左右 .L/.R）的 GLB
# 補上三段骨架動畫（Idle / Wave / Bow），Draco 6 匯出。
#
# 用於全站浮動人偶：黑貓、綠機器人、哲學家、水晶怪、小豬（原本就有 skin
# 但零動畫），以及老大（先跑 float_boss_rig.py 補骨架後再跑本支）。
#
# 旋轉方法：不用 pose bone 的 euler（匯入骨架的 local 軸向不可預測），
# 改用四元數共軛：想在 armature 空間對某骨施加旋轉 A（繞該骨頭部），
# basis = R_rel^-1 · R_parent_final^-1 · A · R_parent_final · R_rel，
# 其中 R_rel 是該骨相對父骨的 rest 方向。軸向定義（armature 空間，
# 模型正面 = -Y、+Z 向上）：X+ = 向前彎（鞠躬）、Y+ = 把 -X 側的手臂
# 由下往上舉、Z+ = 臉轉向 +X。
#
# 已知源檔綁定修正（fixups，依角色在 config 裡指定）：
#   rebind: [{object, from, to}] 把某物件的 vertex group 改名
#           （例：小豬的腳蹄被誤綁到 head、哲學家的筆綁 head 應跟舉起的手）
#   bind:   [{object, bone}]   未蒙皮的小物件（貓嘴、水晶嘴）全綁單一骨
#
# 用法：blender -b --python blender/float_anim.py -- <src.glb> <dst.glb> <config.json>
# config 例：
#   {"wave_mode": "raise", "raise_deg": 140, "bow_scale": 1.0,
#    "wave_side": "R", "fixups": {"rebind": [...], "bind": [...]}}
# wave_mode: "raise"（手臂舉起揮手）或 "shoulder"（已舉起的手用肩骨小幅擺動，
#           哲學家專用：右手本來就舉著筆）。

import bpy, math, os, sys, json
from mathutils import Quaternion, Vector

D = math.radians
X = Vector((1, 0, 0)); Y = Vector((0, 1, 0)); Z = Vector((0, 0, 1))

def q(axis, deg):
    return Quaternion(axis, D(deg))

# ---------- fixups ----------
def apply_fixups(arm_ob, fixups):
    for r in fixups.get('rebind', []):
        ob = bpy.data.objects.get(r['object'])
        if not ob or ob.type != 'MESH':
            print('FIXUP MISS rebind', r); continue
        vg = ob.vertex_groups.get(r['from'])
        if vg:
            vg.name = r['to']
            print('FIXUP rebind', r['object'], r['from'], '->', r['to'])
    for mg in fixups.get('merge', []):
        # 把 from 群組的權重整併進 to 群組（源 rig 權重外溢到不該動的零件時用，
        # 例：機器人的軀幹/腰帶/肩甲被誤綁 upperarm，舉手會整片掀起來）
        ob = bpy.data.objects.get(mg['object'])
        if not ob or ob.type != 'MESH':
            print('FIXUP MISS merge', mg); continue
        vg_from = ob.vertex_groups.get(mg['from'])
        if not vg_from:
            print('FIXUP merge no-from', mg); continue
        vg_to = ob.vertex_groups.get(mg['to']) or ob.vertex_groups.new(name=mg['to'])
        moved = []
        for v in ob.data.vertices:
            w_from = w_to = 0.0
            for g in v.groups:
                if g.group == vg_from.index: w_from = g.weight
                elif g.group == vg_to.index: w_to = g.weight
            if w_from > 0:
                vg_to.add([v.index], min(1.0, w_to + w_from), 'REPLACE')
                moved.append(v.index)
        if moved:
            vg_from.remove(moved)
        print('FIXUP merge', mg['object'], mg['from'], '->', mg['to'], 'verts', len(moved))
    for b in fixups.get('bind', []):
        ob = bpy.data.objects.get(b['object'])
        if not ob or ob.type != 'MESH':
            print('FIXUP MISS bind', b); continue
        vg = ob.vertex_groups.get(b['bone']) or ob.vertex_groups.new(name=b['bone'])
        idx = [v.index for v in ob.data.vertices]
        vg.add(idx, 1.0, 'REPLACE')
        if not any(m.type == 'ARMATURE' and m.object == arm_ob for m in ob.modifiers):
            mod = ob.modifiers.new('Armature', 'ARMATURE')
            mod.object = arm_ob
        if ob.parent != arm_ob:
            mw = ob.matrix_world.copy()
            ob.parent = arm_ob
            ob.matrix_world = mw
        print('FIXUP bind', b['object'], '->', b['bone'])

# ---------- quaternion basis solver ----------
class Pose:
    def __init__(self, arm_ob):
        self.arm = arm_ob
        self.bones = {b.name: b for b in arm_ob.data.bones}
        self.order = sorted(arm_ob.data.bones, key=lambda b: len(self._chain(b)))
        self.rel = {}
        for b in arm_ob.data.bones:
            ql = b.matrix_local.to_quaternion()
            if b.parent:
                qp = b.parent.matrix_local.to_quaternion()
                self.rel[b.name] = qp.inverted() @ ql
            else:
                self.rel[b.name] = ql
        for pb in arm_ob.pose.bones:
            pb.rotation_mode = 'QUATERNION'

    @staticmethod
    def _chain(b):
        out = []
        while b:
            out.append(b.name); b = b.parent
        return out

    def apply(self, rot_map):
        """rot_map: {bone_name: Quaternion armature-space rotation}"""
        final = {}
        for b in self.order:
            qp = final[b.parent.name] if b.parent else Quaternion()
            qA = rot_map.get(b.name, Quaternion())
            qf = qA @ qp @ self.rel[b.name]
            final[b.name] = qf
            basis = self.rel[b.name].inverted() @ qp.inverted() @ qA @ qp @ self.rel[b.name]
            pb = self.arm.pose.bones[b.name]
            pb.rotation_quaternion = basis

    def key(self, frame, rot_map, bones=None):
        self.apply(rot_map)
        for name in (bones or rot_map.keys()):
            self.arm.pose.bones[name].keyframe_insert(data_path='rotation_quaternion', frame=frame)

    def reset(self):
        for pb in self.arm.pose.bones:
            pb.rotation_quaternion = (1, 0, 0, 0)

# ---------- animation definitions ----------
def build_actions(arm_ob, cfg):
    pose = Pose(arm_ob)
    sc = bpy.context.scene
    sc.render.fps = 24
    side = cfg.get('wave_side', 'R')
    oside = 'L' if side == 'R' else 'R'
    raise_deg = cfg.get('raise_deg', 140)
    bow_k = cfg.get('bow_scale', 1.0)
    mode = cfg.get('wave_mode', 'raise')
    idle_arm = cfg.get('idle_arm_deg', 1.0)

    def action(name):
        act = bpy.data.actions.new(name)
        act.use_fake_user = True
        arm_ob.animation_data_create()
        arm_ob.animation_data.action = act
        pose.reset()
        return act

    # Idle: frames 1..97 (4.0 s seamless loop), keys every 8 frames
    action('Idle')
    idle_bones = ['chest', 'spine', 'head', 'neck',
                  f'upperarm.{side}', f'upperarm.{oside}',
                  f'lowerarm.{side}', f'lowerarm.{oside}']
    if mode == 'shoulder':
        idle_bones.append(f'shoulder.{side}')
    for f in range(1, 98, 8):
        t = (f - 1) / 96.0
        br = math.sin(2 * math.pi * 2 * t)
        lk = math.sin(2 * math.pi * t + 1.2)
        sw = math.sin(2 * math.pi * t)
        m = {
            'chest': q(X, 1.1 * br),
            'spine': q(X, 0.5 * math.sin(2 * math.pi * 2 * t - 0.4)),
            'head':  q(X, 0.6 * br) @ q(Z, 3.2 * lk) @ q(Y, 2.0 * sw),
            'neck':  q(Z, 1.4 * lk),
            f'upperarm.{side}':  q(X, idle_arm * br),
            f'upperarm.{oside}': q(X, idle_arm * math.sin(2 * math.pi * 2 * t + 2.1)),
            f'lowerarm.{side}':  q(Y, 1.5 * math.sin(2 * math.pi * t + 0.7)),
            f'lowerarm.{oside}': q(Y, 1.2 * math.sin(2 * math.pi * t + 2.4)),
        }
        if mode == 'shoulder':
            m[f'shoulder.{side}'] = q(Y, 2.0 * sw)
        pose.key(f, m, idle_bones)

    # Wave: frames 1..60 (2.46 s), rest at both ends
    action('Wave')
    def wave_pose(env, osc):
        if mode == 'headwave':
            # 無可用手臂（身體是單一 blob、舉臂會拉出鰭片）：改頭部搖擺＋
            # 身體輕晃＋前爪小幅點動（黑貓、小豬）。
            sgn = 1 if side == 'R' else -1
            return {
                f'upperarm.{side}': q(Y, sgn * 18 * env) @ q(X, 6 * osc * env),
                f'lowerarm.{side}': q(Y, sgn * 10 * osc * env),
                'head':  q(Z, 9 * osc * env) @ q(Y, -5 * env),
                'neck':  q(Z, 4 * osc * env),
                'chest': q(Z, -3 * osc * env),
                'hips':  q(Z, 2 * osc * env),
            }
        if mode == 'stub':
            # 短臂擺動（水晶怪專用：手臂是獨立的晶片島、與身體只靠接觸面
            # 相連，大角度旋轉整片飛出去；改小幅舉起＋上下擺動）
            sgn = 1 if side == 'R' else -1
            return {
                f'upperarm.{side}': q(Y, sgn * (32 + 16 * osc) * env) @ q(X, -5 * env),
                f'lowerarm.{side}': q(Y, sgn * 8 * osc * env),
                'head':  q(Y, -5 * env) @ q(Z, -4 * env),
                'neck':  q(Z, -2 * env),
                'chest': q(Y, -2 * env),
            }
        if mode == 'forward':
            # 前舉揮手（老大專用：長大衣側邊垂布會擋側舉，前舉從大衣開口
            # 伸出、不穿插，順便像招手/示意的手勢）
            return {
                f'upperarm.{side}': q(X, -78 * env),
                f'lowerarm.{side}': q(X, (-18 + 14 * osc) * env),
                f'hand.{side}':     q(X, 10 * osc * env),
                'head':  q(X, 4 * env) @ q(Z, -3 * env),
                'neck':  q(X, 2 * env),
                'chest': q(Y, -3 * env),
            }
        if mode == 'shoulder':
            return {
                f'shoulder.{side}': q(X, 11 * osc * env) @ q(Y, 7 * math.sin(osc * 2.1) * env),
                f'upperarm.{side}': q(Y, 5 * osc * env),
                'head':  q(Z, -3 * env) @ q(X, 3 * env),
                'neck':  q(Z, -1.5 * env),
                'chest': q(Y, -2 * env),
            }
        sgn = 1 if side == 'R' else -1
        return {
            f'upperarm.{side}': q(Y, sgn * raise_deg * env) @ q(X, -12 * env),
            f'lowerarm.{side}': q(Y, sgn * 15 * osc * env),
            f'hand.{side}':     q(Y, sgn * 10 * osc * env),
            'head':  q(Y, -5 * env) @ q(Z, -4 * env),
            'neck':  q(Z, -2 * env),
            'chest': q(Y, -2 * env),
        }
    wave_bones = list(wave_pose(0, 0).keys())
    pose.key(1, wave_pose(0, 0), wave_bones)
    pose.key(8, wave_pose(1, 0), wave_bones)
    for i, f in enumerate(range(14, 45, 6)):
        pose.key(f, wave_pose(1, 1 if i % 2 == 0 else -1), wave_bones)
    pose.key(50, wave_pose(1, 0), wave_bones)
    pose.key(60, wave_pose(0, 0), wave_bones)

    # Bow: frames 1..72 (2.96 s), rest at both ends
    action('Bow')
    def bow_pose(k, extra=0.0):
        m = {
            'spine': q(X, 7 * k * bow_k),
            'chest': q(X, 11 * k * bow_k),
            'neck':  q(X, 6 * k * bow_k),
            'head':  q(X, (6 + extra) * k * bow_k),
            f'upperarm.{side}':  q(X, -5 * k * bow_k),
            f'upperarm.{oside}': q(X, -5 * k * bow_k),
            f'lowerarm.{side}':  q(X, -3 * k * bow_k),
            f'lowerarm.{oside}': q(X, -3 * k * bow_k),
        }
        if cfg.get('bow_hips'):
            m['hips'] = q(X, cfg['bow_hips'] * k * bow_k)
        return m
    bow_bones = list(bow_pose(0).keys())
    pose.key(1, bow_pose(0), bow_bones)
    pose.key(24, bow_pose(1), bow_bones)
    pose.key(46, bow_pose(1, 1.5), bow_bones)
    pose.key(72, bow_pose(0), bow_bones)

    for act in bpy.data.actions:
        for fc in act.fcurves:
            for kp in fc.keyframe_points:
                kp.interpolation = 'LINEAR'
    pose.reset()

def main():
    argv = sys.argv[sys.argv.index('--') + 1:]
    src, dst, cfg_path = argv[0], argv[1], argv[2]
    cfg = json.load(open(cfg_path))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=src)
    arm_ob = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    apply_fixups(arm_ob, cfg.get('fixups', {}))
    build_actions(arm_ob, cfg)
    arm_ob.data.pose_position = 'POSE'
    bpy.ops.export_scene.gltf(
        filepath=dst,
        export_format='GLB',
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
        export_animations=True,
        export_animation_mode='ACTIONS',
        export_image_format='AUTO',
    )
    print('EXPORTED', dst, os.path.getsize(dst))

main()
