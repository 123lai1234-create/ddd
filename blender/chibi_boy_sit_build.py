"""Sitting chibi boy (托腮坐姿) rebuilt from astro/public/img/chibi-styles/style-01.webp.

Units: the figure is 2.0 tall, feet on z = 0, front is -Y, +X is the boy's left
(image right).  Every number below was measured, not eyeballed:

    blender/measure_boy_sit_v2.py   hair silhouette, eye/brow/mouth blobs,
                                    skin + shirt runs per row
    blender/crop_boy_ref.py         5x zoomed crops with a pixel grid

    px_per_unit = 161.5, centre x = 147, feet y = 385

    hair top 1.99, widest half 0.52 at z 1.58, hairline 1.66 at the front
    eyes   x +-0.195 z 1.47, opening 0.21 x 0.16, iris r 0.068 shifted UP
    brows  inner end x 0.09 z 1.64 -> outer end x 0.37 z 1.56 (inner end raised)
    mouth  x +0.02 z 1.24 (small pucker)     nose z 1.32
    hands  x +-0.26 z 0.87..1.16 (cupping the jaw), fingertips x +-0.32 z 1.16
    elbow x +-0.17 z 0.47 (tucked in, resting on the thigh)
    knee  x +-0.57 z 0.40, feet x -0.04 / +0.11 z 0.08 (the shins CONVERGE,
          they do not cross)

Nothing is textured: one flat Principled material per part, so colours cannot
drift.

    blender -b --factory-startup --python blender/chibi_boy_sit_build.py
"""

import math
import os
import sys

import bpy
import bmesh
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import chibi_lib as L

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")
TAU = math.pi * 2.0

# ============================================================ reference layout
# ------------------------------------------------------------------ the skull
# (z, half_x, half_y) - a wide rounded box, widest at the cheek.
HEAD_SEC = [
    (0.960, 0.092, 0.100),
    (0.985, 0.196, 0.196),
    (1.030, 0.288, 0.268),
    (1.090, 0.348, 0.312),
    (1.160, 0.386, 0.338),
    (1.240, 0.400, 0.348),
    (1.330, 0.404, 0.350),
    (1.420, 0.398, 0.346),
    (1.510, 0.382, 0.334),
    (1.600, 0.355, 0.312),
    (1.690, 0.315, 0.280),
    (1.770, 0.252, 0.230),
    (1.835, 0.176, 0.164),
    (1.880, 0.093, 0.088),
    (1.900, 0.030, 0.030),
]
HEAD_POWER = 2.5

EAR_X = 0.440
EAR_Z = 1.215
EAR_R = (0.050, 0.042, 0.095)

# The reference eye is an almond with a big round iris sitting high in it, so
# the white shows BELOW - that is the whole "looking up, unimpressed" read.
EYE_X = 0.195
EYE_Z = 1.468
EYE_RX = 0.102
EYE_RZ = 0.078
EYE_BULGE = 0.018
IRIS_RX = 0.094
IRIS_RZ = 0.076
IRIS_DX = 0.012        # both eyes look up and a touch to the boy's left
IRIS_DZ = 0.016
IRIS_LIFT = 0.0030

BROW_IN = (0.092, 1.612)
BROW_OUT = (0.358, 1.548)
BROW_MID = (0.222, 1.660)
NOSE_Z = 1.320
MOUTH_Z = 1.240

# ------------------------------------------------------------------- the body
POLO = [
    (0.330, 0.270, 0.200),
    (0.380, 0.290, 0.210),
    (0.460, 0.305, 0.215),
    (0.560, 0.310, 0.215),
    (0.660, 0.310, 0.210),
    (0.760, 0.305, 0.205),
    (0.830, 0.290, 0.195),
    (0.880, 0.250, 0.180),
    (0.915, 0.180, 0.150),
    (0.940, 0.120, 0.125),
]
POLO_POWER = 2.5

BUTTON_Z = (0.690, 0.600)
PLACKET_TOP = 0.750
PLACKET_BOT = 0.560

# arms: the elbow is tucked IN against the body and rests on the thigh, the
# forearm comes back up in front of the chest, the hand cups the jaw.
SHOULDER = (0.315, 0.000, 0.868)
ELBOW = (0.172, -0.235, 0.470)
WRIST = (0.188, -0.290, 0.875)
PALM = (0.248, -0.292, 1.005)
FINGER_TIP = (0.312, -0.280, 1.148)
THUMB_TIP = (0.172, -0.300, 1.050)

# legs: hip -> knee (wide and high) -> shin converging on the centre.  The two
# shins do NOT cross: each foot stays on its own side.
HIP = (0.170, 0.000, 0.330)
KNEE = (0.570, -0.180, 0.400)
ANKLE_L = (-0.045, -0.455, 0.105)
ANKLE_R = (0.115, -0.440, 0.110)

THIGH_R = (0.132, 0.118)
SHIN_R = (0.098, 0.078)
KNEE_R = (0.122, 0.120, 0.118)
ARM_RADII = [0.088, 0.084, 0.078, 0.074, 0.070, 0.064]

# ================================================================== the colours
SKIN = (0.860, 0.545, 0.390)
HAIR = (0.030, 0.030, 0.038)
HAIR_HI = (0.150, 0.160, 0.190)
POLO_BLUE = (0.110, 0.250, 0.480)
COLLAR_WHITE = (0.880, 0.875, 0.855)
SHORTS_NAVY = (0.040, 0.055, 0.100)
SCLERA = (0.950, 0.940, 0.920)
IRIS = (0.050, 0.030, 0.026)
PUPIL = (0.015, 0.010, 0.010)
GLINT = (1.0, 1.0, 1.0)
BLUSH = (0.920, 0.500, 0.420)
LID = (0.030, 0.026, 0.028)
MOUTH = (0.700, 0.400, 0.340)
MOUTH_IN = (0.300, 0.120, 0.100)
NOSE = (0.820, 0.500, 0.380)
BUTTON = (0.930, 0.925, 0.900)


def build_materials():
    m = {}
    m["skin"] = L.make_material("MAT-skin_soft", SKIN, roughness=0.52,
                                subsurface=0.35,
                                sss_radius=(0.12, 0.050, 0.028), sss_ior=1.4)
    m["hair"] = L.make_material("MAT-hair_dark", HAIR, roughness=0.46,
                                specular=0.42)
    m["hair_hi"] = L.make_material("MAT-hair_highlight", HAIR_HI, roughness=0.40,
                                   specular=0.45)
    m["polo"] = L.make_material("MAT-shirt_polo", POLO_BLUE, roughness=0.68,
                                sheen=0.30, specular=0.30)
    m["collar"] = L.make_material("MAT-collar_white", COLLAR_WHITE,
                                  roughness=0.60, sheen=0.25, specular=0.30)
    m["shorts"] = L.make_material("MAT-shorts_navy", SHORTS_NAVY,
                                  roughness=0.64, sheen=0.25, specular=0.30)
    m["sclera"] = L.make_material("MAT-eye_sclera", SCLERA, roughness=0.28)
    m["iris"] = L.make_material("MAT-eye_iris", IRIS, roughness=0.18, coat=0.2)
    m["pupil"] = L.make_material("MAT-eye_pupil", PUPIL, roughness=0.18, coat=0.2)
    m["glint"] = L.make_material("MAT-eye_glint", GLINT, roughness=0.05)
    m["blush"] = L.make_material("MAT-cheek_blush", BLUSH, roughness=0.58)
    m["lid"] = L.make_material("MAT-eye_lid", LID, roughness=0.45)
    m["mouth"] = L.make_material("MAT-lip_mouth", MOUTH, roughness=0.45)
    m["mouth_in"] = L.make_material("MAT-lip_mouth_inner", MOUTH_IN, roughness=0.5)
    m["nose"] = L.make_material("MAT-nose_skin", NOSE, roughness=0.50)
    m["button"] = L.make_material("MAT-button_white", BUTTON, roughness=0.26)
    return m


# =================================================================== utilities
def linspace(a, b, n):
    if n == 1:
        return [a]
    return [a + (b - a) * i / (n - 1.0) for i in range(n)]


def _smoothstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def _lerp_table(table, z):
    """Piecewise-linear lookup in a table of (z, v) sorted by descending z."""
    if z >= table[0][0]:
        return table[0][1]
    for i in range(len(table) - 1):
        z0, v0 = table[i]
        z1, v1 = table[i + 1]
        if z1 <= z <= z0:
            t = (z0 - z) / (z0 - z1)
            return v0 + (v1 - v0) * t
    return table[-1][1]


def head_dims(z):
    if z <= HEAD_SEC[0][0]:
        return HEAD_SEC[0][1], HEAD_SEC[0][2]
    if z >= HEAD_SEC[-1][0]:
        return HEAD_SEC[-1][1], HEAD_SEC[-1][2]
    for i in range(len(HEAD_SEC) - 1):
        z0, a0, b0 = HEAD_SEC[i]
        z1, a1, b1 = HEAD_SEC[i + 1]
        if z0 <= z <= z1:
            t = (z - z0) / (z1 - z0)
            return a0 + (a1 - a0) * t, b0 + (b1 - b0) * t
    return HEAD_SEC[-1][1], HEAD_SEC[-1][2]


def face_point(x, z, out=0.0):
    """A point on the front of the skull, so features sit on the surface."""
    a, b = head_dims(z)
    q = max(0.0, 1.0 - (abs(x) / max(a, 1e-6)) ** HEAD_POWER)
    y = -b * (q ** (1.0 / HEAD_POWER))
    return Vector((x, y - out, z))


def polo_dims(z):
    for i in range(len(POLO) - 1):
        z0, a0, b0 = POLO[i][:3]
        z1, a1, b1 = POLO[i + 1][:3]
        if z0 <= z <= z1:
            t = (z - z0) / (z1 - z0)
            return a0 + (a1 - a0) * t, b0 + (b1 - b0) * t
    return POLO[-1][1], POLO[-1][2]


def shirt_front_y(x, z):
    a, b = polo_dims(z)
    q = max(0.0, 1.0 - (abs(x) / max(a, 1e-6)) ** POLO_POWER)
    return -b * (q ** (1.0 / POLO_POWER))


def tube_z(sections, sides=32, power=2.4, cap_start=True, cap_end=True):
    rings = []
    for sec in sections:
        z, a, b = sec[0], sec[1], sec[2]
        cx = sec[3] if len(sec) > 3 else 0.0
        cy = sec[4] if len(sec) > 4 else 0.0
        ring = []
        for j in range(sides):
            t = TAU * j / sides
            x, y = L.superellipse(t, a, b, power)
            ring.append((x + cx, y + cy, z))
        rings.append(ring)
    return L.loft(rings, cap_start=cap_start, cap_end=cap_end)


def sweep(name, pts, radii, mat=None, sides=18, flat=1.0, up=(0, 0, 1),
          cap_start=True, cap_end=True, power=2.0, tip=False):
    pts = [Vector(p) for p in pts]
    n = len(pts)
    tangents = []
    for i in range(n):
        a = pts[max(i - 1, 0)]
        b = pts[min(i + 1, n - 1)]
        d = b - a
        tangents.append(d.normalized() if d.length > 1e-9 else Vector((0, 0, 1)))

    ref = Vector(up)
    if abs(tangents[0].dot(ref)) > 0.95:
        ref = Vector((1, 0, 0))
    nrm = (ref - tangents[0] * ref.dot(tangents[0])).normalized()

    rings = []
    for i in range(n):
        t = tangents[i]
        nrm = (nrm - t * nrm.dot(t))
        if nrm.length < 1e-6:
            nrm = Vector((0, 0, 1))
        nrm.normalize()
        bn = t.cross(nrm)
        r = radii[i]
        ring = []
        for j in range(sides):
            ang = TAU * j / sides
            ct, st = math.cos(ang), math.sin(ang)
            if power != 2.0:
                ct = math.copysign(abs(ct) ** (2.0 / power), ct)
                st = math.copysign(abs(st) ** (2.0 / power), st)
            p = (pts[i] + nrm * (ct * r) + bn * (st * r * flat))
            ring.append(tuple(p))
        rings.append(ring)

    if tip:
        rings[-1] = [tuple(pts[-1])] * sides
        cap_end = False

    v, f = L.loft(rings, cap_start=cap_start, cap_end=cap_end)
    ob = L.make_obj(name, v, f, mat)
    if tip:
        weld(ob, 0.0008)
    return ob


def bezier_path(p0, p1, p2, steps):
    p0, p1, p2 = Vector(p0), Vector(p1), Vector(p2)
    out = []
    for i in range(steps + 1):
        t = i / float(steps)
        mt = 1.0 - t
        out.append(p0 * (mt * mt) + p1 * (2.0 * mt * t) + p2 * (t * t))
    return out


def weld(ob, threshold=0.0008):
    me = ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=threshold)
    bm.to_mesh(me)
    bm.free()
    me.update()
    return ob


def face_bar(name, xs_zs, mat, r0, r1, depth=0.75, out=0.003, bulge=0.0,
             sides=12):
    path = [face_point(x, z, out=out) for (x, z) in xs_zs]
    n = len(path)
    radii = []
    for i in range(n):
        t = i / (n - 1.0)
        radii.append((r0 + (r1 - r0) * t) * (1.0 + bulge * math.sin(math.pi * t)))
    return sweep(name, path, radii, mat, sides=sides, flat=depth, up=(0, 0, 1))


def ellipsoid(name, centre, radii, mat, segments=28, rings=18, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=rings,
                                         radius=1.0, location=tuple(centre))
    ob = bpy.context.object
    ob.name = name
    ob.scale = tuple(radii)
    ob.rotation_euler = rot
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    L.shade_smooth(ob)
    if mat:
        L.assign(ob, mat)
    return ob


def _bulge(rr, amp):
    return amp * (max(0.0, 1.0 - rr * rr) ** 0.7)


def eye_patch(name, cx, cz, rx, rz, mat, amp, on=None, extra=0.0,
              rings=7, seg=40):
    """A patch of the face surface, bulged forward (sclera / iris / pupil)."""
    verts = []
    faces = []
    for ir in range(rings):
        rr = (ir + 1) / float(rings)
        for ia in range(seg):
            ang = TAU * ia / seg
            x = cx + rx * rr * math.cos(ang)
            z = cz + rz * rr * math.sin(ang)
            b = _bulge(rr, amp)
            if on is not None:
                ox, oz, orx, orz, oamp = on
                rs = math.sqrt(((x - ox) / orx) ** 2 + ((z - oz) / orz) ** 2)
                b += _bulge(rs, oamp)
            y = face_point(x, z).y - b - extra
            verts.append((x, y, z))

    ci = len(verts)
    verts.append((cx, face_point(cx, cz).y - amp - extra, cz))

    for ir in range(rings - 1):
        a = ir * seg
        b = (ir + 1) * seg
        for j in range(seg):
            k = (j + 1) % seg
            faces.append([a + j, b + j, b + k, a + k])
    for j in range(seg):
        k = (j + 1) % seg
        faces.append([ci, k, j])

    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.validate()
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    L.shade_smooth(ob)
    if mat:
        L.assign(ob, mat)
    return ob


def eye_disc(name, cx, cz, rx, rz, clip, mat, on=None, extra=0.0,
             rings=6, seg=44):
    """An elliptical disc clipped to the eye opening.

    The reference iris is wider than the opening is tall, so its top hides
    under the upper lid - clipping keeps it from poking out above the lash.
    The disc rides the sclera's dome instead of having one of its own, so it
    can never sink into the white.
    """
    ex, ez, erx, erz = clip
    verts = []
    faces = []

    def dome(x, z):
        if on is None:
            return 0.0
        ox, oz, orx, orz, oamp = on
        rs = math.sqrt(((x - ox) / orx) ** 2 + ((z - oz) / orz) ** 2)
        return _bulge(min(1.0, rs), oamp)

    for ir in range(rings):
        rr = (ir + 1) / float(rings)
        for ia in range(seg):
            ang = TAU * ia / seg
            x = cx + rx * rr * math.cos(ang)
            z = cz + rz * rr * math.sin(ang)
            dx, dz = x - ex, z - ez
            q = math.sqrt((dx / erx) ** 2 + (dz / erz) ** 2)
            if q > 0.97:
                k = 0.97 / q
                x, z = ex + dx * k, ez + dz * k
            verts.append((x, face_point(x, z).y - dome(x, z) - extra, z))

    ci = len(verts)
    verts.append((cx, face_point(cx, cz).y - dome(cx, cz) - extra, cz))

    for ir in range(rings - 1):
        a = ir * seg
        b = (ir + 1) * seg
        for j in range(seg):
            k = (j + 1) % seg
            faces.append([a + j, b + j, b + k, a + k])
    for j in range(seg):
        k = (j + 1) % seg
        faces.append([ci, k, j])

    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.validate()
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    L.shade_smooth(ob)
    if mat:
        L.assign(ob, mat)
    return ob


def eye_dome_y(x, z, cx, cz, rx, rz, amp, on=None, extra=0.0):
    rr = math.sqrt(((x - cx) / rx) ** 2 + ((z - cz) / rz) ** 2)
    b = _bulge(min(1.0, rr), amp)
    if on is not None:
        ox, oz, orx, orz, oamp = on
        rs = math.sqrt(((x - ox) / orx) ** 2 + ((z - oz) / orz) ** 2)
        b += _bulge(min(1.0, rs), oamp)
    return face_point(x, z).y - b - extra


# ====================================================================== the head
def build_head(m):
    v, f = tube_z(HEAD_SEC, sides=64, power=HEAD_POWER)
    return L.make_obj("Head", v, f, m["skin"])


def build_ears(m):
    parts = []
    for s in (-1, 1):
        tag = "L" if s < 0 else "R"
        ob = ellipsoid(f"Ear_{tag}", (s * EAR_X, 0.010, EAR_Z), EAR_R, m["skin"])
        ob.rotation_euler = (0.0, s * math.radians(-8.0), s * math.radians(10.0))
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
        parts.append(ob)
        parts.append(ellipsoid(f"EarInner_{tag}",
                               (s * (EAR_X + 0.012), -0.030, EAR_Z - 0.004),
                               (0.027, 0.010, 0.056), m["blush"], 20, 14))
    return parts


def build_face(m):
    parts = []
    for s in (-1, 1):
        tag = "L" if s < 0 else "R"
        ecx, ecz = s * EYE_X, EYE_Z
        icx = ecx + IRIS_DX
        icz = ecz + IRIS_DZ

        sclera_on = (ecx, ecz, EYE_RX, EYE_RZ, EYE_BULGE)
        parts.append(eye_patch(f"EyeWhite_{tag}", ecx, ecz,
                               EYE_RX, EYE_RZ, m["sclera"], EYE_BULGE))

        clip = (ecx, ecz, EYE_RX, EYE_RZ)
        parts.append(eye_disc(f"Iris_{tag}", icx, icz, IRIS_RX, IRIS_RZ, clip,
                              m["iris"], on=sclera_on, extra=IRIS_LIFT))
        parts.append(eye_disc(f"Pupil_{tag}", icx + 0.004, icz - 0.004,
                              IRIS_RX * 0.55, IRIS_RZ * 0.55, clip, m["pupil"],
                              on=sclera_on, extra=IRIS_LIFT * 2.0))

        def dome_y(x, z, icx=icx, icz=icz, sclera_on=sclera_on):
            return eye_dome_y(x, z, icx, icz, IRIS_RX, IRIS_RZ, EYE_BULGE,
                              on=sclera_on, extra=IRIS_LIFT)

        # upper lid: a thick dark arc riding the top of the opening, with a
        # small wing past the outer corner.  It is the darkest thing on the
        # face, so it carries the expression.
        lash_pts = []
        lash_rad = []
        for u in linspace(-1.02, 1.10, 15):
            x = ecx + u * EYE_RX
            zz = EYE_Z + EYE_RZ * math.sqrt(max(0.0, 1.0 - (u * 0.96) ** 2))
            zz += 0.006 - 0.004 * u * s
            lash_pts.append((x, eye_dome_y(x, zz, ecx, ecz, EYE_RX, EYE_RZ,
                                           EYE_BULGE, extra=0.004), zz))
            k = 1.0 - abs(u - 0.05) / 1.25
            lash_rad.append(0.0055 + 0.0105 * max(0.0, k) ** 0.7)
        parts.append(sweep(f"Lash_{tag}", lash_pts, lash_rad, m["lid"],
                           sides=10, flat=0.75, up=(0, 0, 1)))

        # lower lid: a hair-thin line, only along the outer half
        low_pts = []
        for u in linspace(0.05, 1.0, 9):
            x = ecx + s * u * EYE_RX
            zz = EYE_Z - EYE_RZ * math.sqrt(max(0.0, 1.0 - (u * 0.96) ** 2))
            low_pts.append((x, eye_dome_y(x, zz, ecx, ecz, EYE_RX, EYE_RZ,
                                          EYE_BULGE, extra=0.003), zz))
        parts.append(sweep(f"LowerLid_{tag}", low_pts, [0.0042] * len(low_pts),
                           m["nose"], sides=8, flat=0.7, up=(0, 0, 1)))

        # highlights: a big one up-left of the iris, a small one low-right
        gx, gz = icx - 0.026, icz + 0.030
        parts.append(ellipsoid(f"Glint_{tag}", (gx, dome_y(gx, gz) - 0.003, gz),
                               (0.027, 0.006, 0.021), m["glint"], 20, 14))
        gx2, gz2 = icx + 0.030, icz - 0.026
        parts.append(ellipsoid(f"GlintSmall_{tag}",
                               (gx2, dome_y(gx2, gz2) - 0.003, gz2),
                               (0.012, 0.005, 0.010), m["glint"], 16, 12))

        # brow: inner end raised, outer end drooping - the helpless tilt
        brow_pts = []
        for t in linspace(0.0, 1.0, 11):
            x = s * (BROW_IN[0] + (BROW_OUT[0] - BROW_IN[0]) * t)
            z = (1 - t) ** 2 * BROW_IN[1] + 2 * (1 - t) * t * BROW_MID[1] \
                + t * t * BROW_OUT[1]
            brow_pts.append((x, z))
        parts.append(face_bar(f"Brow_{tag}", brow_pts, m["lid"], 0.0145, 0.0060,
                              depth=0.60, out=0.003, bulge=0.35))

        # blush: big and obvious in the reference, sitting under the eye
        parts.append(eye_patch(f"Blush_{tag}", s * 0.305, 1.300, 0.078, 0.046,
                               m["blush"], 0.004, rings=4, seg=28))

    parts.append(eye_patch("Nose", 0.0, NOSE_Z, 0.024, 0.016, m["nose"],
                           0.008, rings=5, seg=24))

    # pursed little mouth: a small lip ring with a dark centre
    parts.append(eye_patch("Mouth", 0.012, MOUTH_Z, 0.042, 0.034, m["mouth"],
                           0.010, rings=5, seg=28))
    parts.append(eye_patch("MouthIn", 0.012, MOUTH_Z + 0.002, 0.028, 0.020,
                           m["mouth_in"], 0.010,
                           on=(0.012, MOUTH_Z, 0.042, 0.034, 0.010),
                           extra=0.003, rings=4, seg=20))
    return parts


# ====================================================================== the hair
# Measured silhouette of the hair mass (z, half width).
HAIR_RX = [
    (1.995, 0.130), (1.950, 0.230), (1.913, 0.276), (1.876, 0.337),
    (1.839, 0.396), (1.802, 0.409), (1.765, 0.449), (1.728, 0.471),
    (1.690, 0.480), (1.653, 0.495), (1.616, 0.511), (1.579, 0.520),
    (1.542, 0.514), (1.505, 0.520), (1.467, 0.517), (1.430, 0.498),
    (1.393, 0.480), (1.356, 0.455), (1.320, 0.430),
]

# Lower edge of the hair as a function of the azimuth from the front
# (0 = straight ahead, pi = back of the head).
HAIR_EDGE = [
    (0.00, 1.730), (0.30, 1.715), (0.60, 1.670), (0.90, 1.565),
    (1.20, 1.465), (1.55, 1.395), (2.10, 1.340), (2.60, 1.250),
    (3.15, 1.180),
]

HAIR_CLEAR = 0.040
HAIR_GROOVE = 0.007


def _lerp_azimuth(table, a):
    """Piecewise-linear lookup in a table of (azimuth, value) sorted by azimuth."""
    if a <= table[0][0]:
        return table[0][1]
    for i in range(len(table) - 1):
        a0, v0 = table[i]
        a1, v1 = table[i + 1]
        if a0 <= a <= a1:
            t = (a - a0) / (a1 - a0)
            return v0 + (v1 - v0) * t
    return table[-1][1]


def _hair_edge(t):
    a = abs(((t + math.pi) % TAU) - math.pi)
    return _lerp_azimuth(HAIR_EDGE, a)


def hair_dims(t, z):
    ax, by = head_dims(z)
    front = max(0.0, math.cos(t))
    back = max(0.0, -math.cos(t))
    rx = max(_lerp_table(HAIR_RX, z), ax + HAIR_CLEAR)
    ry = by + HAIR_CLEAR + 0.022 * front + 0.030 * back
    up = z - _hair_edge(t)
    w = _smoothstep(-0.010, 0.100, up)
    rx = rx * w + (ax + HAIR_CLEAR) * (1.0 - w)
    ry = ry * w + (by + 0.034) * (1.0 - w)
    return rx, ry


def hair_surface(t, z, proud=0.0):
    rx, ry = hair_dims(t, z)
    d = Vector((math.sin(t), -math.cos(t), 0.0))
    return Vector((d.x * (rx + proud), d.y * (ry + proud), z))


def shell_normal(t, z):
    e = 0.004
    p0 = hair_surface(t, z)
    pt = hair_surface(t + e, z)
    pz = hair_surface(t, z + e)
    n = (pt - p0).cross(pz - p0)
    if n.length < 1e-9:
        return Vector((math.sin(t), -math.cos(t), 0.0))
    n.normalize()
    out = Vector((math.sin(t), -math.cos(t), 0.0))
    return -n if n.dot(out) < 0 else n


def build_hair_shell(m):
    nz = 30
    nt = 120
    verts = []
    faces = []
    for i in range(nz):
        s = i / (nz - 1.0)
        for j in range(nt):
            t = TAU * j / nt
            d = Vector((math.sin(t), -math.cos(t), 0.0))
            z_edge = _hair_edge(t)
            peak = 0.5 + 0.5 * math.cos(3.0 * t + 0.9)
            z_top = min(1.970 + 0.012 * (peak ** 1.4), 1.982)
            z = z_top - (z_top - z_edge) * (s ** 0.92)
            rx, ry = hair_dims(t, z)
            verts.append((d.x * rx, d.y * ry, z))

    for i in range(nz - 1):
        for j in range(nt):
            k = (j + 1) % nt
            a = i * nt
            b = (i + 1) * nt
            faces.append([a + j, b + j, b + k, a + k])

    apex = len(verts)
    verts.append((0.0, 0.010, 1.986))
    for j in range(nt):
        k = (j + 1) % nt
        faces.append([apex, j, k])

    me = bpy.data.meshes.new("HairShell")
    me.from_pydata(verts, [], faces)
    me.validate()
    me.update()
    ob = bpy.data.objects.new("HairShell", me)
    bpy.context.collection.objects.link(ob)

    # shallow strand grooves, faded at the crown and at the edge
    for vtx in me.vertices:
        n = Vector((vtx.co.x, vtx.co.y, 0.0))
        if n.length < 1e-6:
            continue
        n.normalize()
        t = math.atan2(n.x, -n.y)
        phase = 17.0 * t + 7.0 * (vtx.co.z - 1.50)
        groove = 0.5 + 0.5 * math.cos(phase)
        fade = (max(0.0, min(1.0, (1.96 - vtx.co.z) / 0.10))
                * max(0.0, min(1.0, (vtx.co.z - 1.25) / 0.10)))
        vtx.co -= n * (HAIR_GROOVE * groove * fade)
    me.update()

    L.shade_smooth(ob)
    L.assign(ob, m["hair"])
    return ob


def lock(name, pts, widths, mat, normals=None, radial=14, flatten=0.55):
    """A hair lock: a ribbon swept along `pts` that lies ON the head.

    The wide axis is perpendicular to both the path and the local outward
    normal, so the lock shows its full width to the viewer instead of turning
    edge-on (which is what turned the old fringe into spikes).
    """
    pts = [Vector(p) for p in pts]
    n = len(pts)
    tangents = []
    for i in range(n):
        a = pts[max(i - 1, 0)]
        b = pts[min(i + 1, n - 1)]
        d = b - a
        tangents.append(d.normalized() if d.length > 1e-9 else Vector((0, 0, 1)))

    rings = []
    for i in range(n):
        t = tangents[i]
        ref = Vector(normals[i]).normalized() if normals else Vector((0, -1, 0))
        wide = t.cross(ref)
        if wide.length < 1e-5:
            wide = t.cross(Vector((1, 0, 0)))
        wide.normalize()
        thin = wide.cross(t)
        if thin.length < 1e-5:
            thin = ref
        thin.normalize()
        w = float(widths[i])
        ring = []
        for j in range(radial):
            ang = TAU * j / radial
            p = (pts[i] + wide * (math.cos(ang) * w)
                 + thin * (math.sin(ang) * w * flatten))
            ring.append(tuple(p))
        rings.append(ring)

    rings[-1] = [tuple(pts[-1])] * radial
    v, f = L.loft(rings, cap_start=True, cap_end=False)
    ob = L.make_obj(name, v, f, mat)
    weld(ob, 0.0006)
    return ob


def _lock_widths(half_w, steps, hold=0.50, power=1.30, r_tip=0.004,
                 root=0.25, ramp=0.42):
    """Width profile of a lock: thin at the buried root, full in the middle,
    then a long taper to a point."""
    out = []
    for i in range(steps + 1):
        t = i / float(steps)
        if t <= hold:
            k = min(1.0, t / ramp)
            out.append(half_w * (root + (1.0 - root) * k))
        else:
            f = (t - hold) / (1.0 - hold)
            out.append(r_tip + (half_w - r_tip) * (1.0 - f) ** power)
    return out


def shell_lock(t_root, z_root, t_tip, z_tip, sweep=0.0, steps=14,
               proud0=-0.022, proud1=0.008, curve=0.88):
    """A lock that flows over the hair shell from the crown to the hairline.

    `sweep` bows the path sideways in the middle, which is what makes the
    fringe read as swept instead of as a row of spikes.
    """
    pts, nrms = [], []
    for k in range(steps + 1):
        s = k / float(steps)
        t = t_root + (t_tip - t_root) * s + sweep * math.sin(math.pi * s)
        z = z_root + (z_tip - z_root) * (s ** curve)
        proud = proud0 + (proud1 - proud0) * (s ** 1.4)
        pts.append(hair_surface(t, z, proud=proud))
        nrms.append(shell_normal(t, z))
    return pts, nrms


def build_hair_locks(m):
    parts = []
    steps = 14

    # ---- the mass: a ring of locks radiating from the crown.  Each one ends
    # in a point at the hairline and the tips sit at different heights, which
    # is what turns a smooth helmet into hair.
    n_ring = 22
    for i in range(n_ring):
        t = TAU * (i + 0.5) / n_ring
        front = max(0.0, math.cos(t))
        z_tip = _hair_edge(t) - 0.030 - 0.030 * (0.5 + 0.5 * math.sin(7.0 * t + 1.3))
        pts, nrms = shell_lock(t * 0.30, 1.972, t, z_tip,
                               sweep=-0.17 * front, steps=steps)
        hw = 0.064 + 0.014 * front
        parts.append(lock(f"Ring_{i}", pts,
                          _lock_widths(hw, steps, hold=0.55, root=0.20),
                          m["hair"], normals=nrms, flatten=0.34))

    # ---- fringe accents: longer locks that sweep to the boy's right (image
    # left) and break the even ring, exactly like the reference
    for i, (tt, zt, hw) in enumerate((
            (-0.42, 1.660, 0.050),
            (-0.12, 1.675, 0.054),
            (0.24, 1.690, 0.050),
            (0.58, 1.665, 0.046))):
        pts, nrms = shell_lock(tt * 0.25, 1.940, tt, zt, sweep=-0.26, steps=steps,
                               proud0=-0.016, proud1=0.020)
        parts.append(lock(f"Fringe_{i}", pts,
                          _lock_widths(hw, steps, hold=0.50, root=0.20),
                          m["hair"], normals=nrms, flatten=0.36))

    # ---- tufts: small locks whose tips stick out of the silhouette
    for i, (tt, zt, pr, hw) in enumerate((
            (-1.20, 1.900, 0.062, 0.030),
            (1.05, 1.885, 0.056, 0.028),
            (0.30, 1.972, 0.048, 0.024))):
        pts, nrms = shell_lock(tt * 0.35, 1.962, tt, zt, steps=10,
                               proud0=-0.010, proud1=pr)
        parts.append(lock(f"Tuft_{i}", pts,
                          _lock_widths(hw, 10, hold=0.45, root=0.30),
                          m["hair"], normals=nrms, flatten=0.50))

    # ---- highlights: thin lighter streaks flowing from the crown, the thing
    # that makes the reference read as hair instead of a helmet
    for i, (tt, zt, hw) in enumerate((
            (-0.62, 1.700, 0.012),
            (-0.24, 1.720, 0.014),
            (0.14, 1.735, 0.014),
            (0.50, 1.705, 0.012))):
        pts, nrms = shell_lock(tt * 0.30, 1.972, tt, zt, sweep=-0.10, steps=10,
                               proud0=-0.012, proud1=0.018)
        parts.append(lock(f"Highlight_{i}", pts,
                          _lock_widths(hw, 10, hold=0.40, r_tip=0.003, root=0.3),
                          m["hair_hi"], normals=nrms, flatten=0.60))
    return parts


# ======================================================================= the body
def _resample_2d(points, n):
    segs = []
    total = 0.0
    for i in range(len(points) - 1):
        d = math.hypot(points[i + 1][0] - points[i][0],
                       points[i + 1][1] - points[i][1])
        segs.append(d)
        total += d
    out = []
    for k in range(n):
        target = total * k / (n - 1.0)
        acc = 0.0
        for i, d in enumerate(segs):
            if acc + d >= target or i == len(segs) - 1:
                t = 0.0 if d < 1e-9 else (target - acc) / d
                t = max(0.0, min(1.0, t))
                out.append((points[i][0] + (points[i + 1][0] - points[i][0]) * t,
                            points[i][1] + (points[i + 1][1] - points[i][1]) * t))
                break
            acc += d
    return out


def band_on_shirt(name, edge_inner, edge_outer, mat, nu=6, nv=5,
                  thickness=0.013, offset=0.011):
    inner = _resample_2d(edge_inner, nu)
    outer = _resample_2d(edge_outer, nu)
    verts = []
    for i in range(nu):
        for j in range(nv + 1):
            t = j / float(nv)
            x = inner[i][0] + (outer[i][0] - inner[i][0]) * t
            z = inner[i][1] + (outer[i][1] - inner[i][1]) * t
            y = shirt_front_y(x, z) - offset
            verts.append((x, y, z))
    faces = []
    stride = nv + 1
    for i in range(nu - 1):
        for j in range(nv):
            p = i * stride + j
            q = (i + 1) * stride + j
            faces.append([p, p + 1, q + 1, q])
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.validate()
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    if thickness:
        sol = ob.modifiers.new("Solidify", "SOLIDIFY")
        sol.thickness = thickness
        sol.offset = 0.0
    L.assign(ob, mat)
    return ob


def strip_on_shirt(name, path_xz, half_w, mat, thickness=0.010, offset=0.006):
    verts = []
    faces = []
    for (x, z) in path_xz:
        y = shirt_front_y(x, z) - offset
        verts.append((x - half_w, y, z))
        verts.append((x + half_w, y, z))
    for i in range(len(path_xz) - 1):
        a = i * 2
        b = (i + 1) * 2
        faces.append([a, a + 1, b + 1, b])
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.validate()
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    if thickness:
        sol = ob.modifiers.new("Solidify", "SOLIDIFY")
        sol.thickness = thickness
        sol.offset = 0.0
    L.assign(ob, mat)
    return ob


COLLAR_FLAP_INNER = [
    (0.050, 0.925), (0.054, 0.900), (0.052, 0.870),
    (0.046, 0.840), (0.036, 0.810),
]
COLLAR_FLAP_OUTER = [
    (0.140, 0.928), (0.195, 0.910), (0.225, 0.880),
    (0.212, 0.845), (0.036, 0.810),
]


def build_body(m):
    parts = []
    v, f = tube_z(POLO, sides=40, power=POLO_POWER)
    parts.append(L.make_obj("Polo", v, f, m["polo"]))

    neck = [(0.860, 0.100, 0.100), (0.950, 0.098, 0.098), (1.030, 0.105, 0.105)]
    v, f = tube_z(neck, sides=24, power=2.2)
    parts.append(L.make_obj("Neck", v, f, m["skin"]))

    pts = []
    for i in range(25):
        ang = math.radians(-110 + 220 * i / 24.0)
        pts.append((0.145 * math.sin(ang), -0.135 * math.cos(ang),
                    0.915 + 0.022 * math.cos(ang)))
    parts.append(sweep("CollarBand", pts, [0.028] * len(pts), m["collar"],
                       sides=12, flat=0.55, up=(0, 0, 1)))

    for s in (-1, 1):
        tag = "L" if s < 0 else "R"
        inner = [(s * x, z) for (x, z) in COLLAR_FLAP_INNER]
        outer = [(s * x, z) for (x, z) in COLLAR_FLAP_OUTER]
        parts.append(band_on_shirt(f"CollarFlap_{tag}", inner, outer, m["collar"]))

    placket = [(0.0, PLACKET_TOP - (PLACKET_TOP - PLACKET_BOT) * i / 6.0)
               for i in range(7)]
    parts.append(strip_on_shirt("Placket", placket, 0.026, m["polo"],
                                thickness=0.008, offset=0.005))
    for i, bz in enumerate(BUTTON_Z):
        by = shirt_front_y(0.0, bz) - 0.012
        parts.append(ellipsoid(f"Button_{i}", (0.0, by, bz), (0.018, 0.008, 0.018),
                               m["button"], 18, 12))
    return parts


def build_arms(m):
    parts = []
    for s in (-1, 1):
        tag = "L" if s < 0 else "R"

        def P(p):
            return (s * p[0], p[1], p[2])

        sh, el, wr = Vector(P(SHOULDER)), Vector(P(ELBOW)), Vector(P(WRIST))

        # short sleeve: a rounded cap over the shoulder
        sleeve = [sh + Vector((s * -0.045, 0.0, 0.040)), sh,
                  sh.lerp(el, 0.14), sh.lerp(el, 0.28), sh.lerp(el, 0.42),
                  sh.lerp(el, 0.52)]
        parts.append(sweep(f"Sleeve_{tag}", sleeve,
                           [0.078, 0.096, 0.100, 0.102, 0.100, 0.096],
                           m["polo"], sides=22, power=2.2))

        # upper arm + forearm as one tube through the elbow
        arm = [sh.lerp(el, 0.22), sh.lerp(el, 0.62), el,
               el.lerp(wr, 0.35), el.lerp(wr, 0.70), wr]
        parts.append(sweep(f"Arm_{tag}", arm, ARM_RADII, m["skin"], sides=18))

        # hand: a palm pressed on the jaw, four separate fingers running up the
        # cheek and a thumb towards the chin
        palm = Vector(P(PALM))
        tip = Vector(P(FINGER_TIP))
        thumb = Vector(P(THUMB_TIP))
        axis = (tip - palm).normalized()
        parts.append(ellipsoid(f"Palm_{tag}", palm, (0.112, 0.050, 0.138),
                               m["skin"], 24, 16,
                               rot=(0.0, s * math.radians(20.0), 0.0)))

        side = axis.cross(Vector((0.0, -1.0, 0.0)))
        if side.length < 1e-6:
            side = Vector((1.0, 0.0, 0.0))
        side.normalize()
        for k in range(4):
            u = (k - 1.5) / 1.5
            base = palm + axis * 0.070 + side * (0.060 * u)
            mid = base + axis * 0.040 + side * (0.004 * u)
            top = tip + side * (0.062 * u) - axis * (0.018 * abs(u))
            parts.append(sweep(f"Finger_{tag}_{k}", [base, mid, top],
                               [0.030, 0.028, 0.022], m["skin"], sides=10))
        parts.append(sweep(f"Thumb_{tag}",
                           [palm + side * (-s * 0.050) + axis * 0.010,
                            thumb - axis * 0.030,
                            thumb],
                           [0.032, 0.029, 0.022], m["skin"], sides=10))
    return parts


def build_legs(m):
    """Cross-legged: the knees sit wide and high, each shin comes back to its
    OWN foot - the two shins converge at the centre but never cross."""
    parts = []
    legs = (("L", -1, ANKLE_L), ("R", 1, ANKLE_R))
    for tag, s, ankle in legs:
        hip = Vector((s * HIP[0], HIP[1], HIP[2]))
        knee = Vector((s * KNEE[0], KNEE[1], KNEE[2]))
        ank = Vector(ankle)

        pts = bezier_path(hip + Vector((s * -0.05, 0.0, -0.02)),
                          hip.lerp(knee, 0.5) + Vector((0, -0.02, 0.03)),
                          knee, 8)
        radii = [THIGH_R[0] + (THIGH_R[1] - THIGH_R[0]) * (i / 8.0)
                 for i in range(9)]
        parts.append(sweep(f"Thigh_{tag}", pts, radii, m["skin"], sides=22))

        parts.append(ellipsoid(f"Knee_{tag}", knee, KNEE_R, m["skin"], 24, 16))

        mid = knee.lerp(ank, 0.5) + Vector((0.0, -0.045, -0.015))
        pts = bezier_path(knee, mid, ank, 10)
        radii = [SHIN_R[0] + (SHIN_R[1] - SHIN_R[0]) * (i / 10.0)
                 for i in range(11)]
        parts.append(sweep(f"Shin_{tag}", pts, radii, m["skin"], sides=20))

        # foot: pointing at the viewer and down, with a toe bulge
        foot_c = ank + Vector((s * -0.012, -0.060, -0.040))
        parts.append(ellipsoid(f"Foot_{tag}", foot_c, (0.088, 0.140, 0.066),
                               m["skin"], 22, 14,
                               rot=(math.radians(-14.0), 0.0,
                                    s * math.radians(-16.0))))
        parts.append(ellipsoid(f"Toe_{tag}",
                               foot_c + Vector((s * -0.012, -0.090, -0.016)),
                               (0.076, 0.064, 0.052), m["skin"], 20, 14))
    return parts


def build_shorts(m):
    parts = []
    hip_sec = [
        (0.060, 0.285, 0.205),
        (0.120, 0.325, 0.232),
        (0.200, 0.348, 0.248),
        (0.290, 0.352, 0.252),
        (0.350, 0.345, 0.246),
        (0.390, 0.330, 0.236),
    ]
    v, f = tube_z(hip_sec, sides=36, power=2.5)
    parts.append(L.make_obj("ShortsHip", v, f, m["shorts"]))

    for s in (-1, 1):
        tag = "L" if s < 0 else "R"
        hip = Vector((s * HIP[0], HIP[1], HIP[2]))
        knee = Vector((s * KNEE[0], KNEE[1], KNEE[2]))
        a = hip + Vector((s * -0.05, 0.0, -0.02))
        b = hip.lerp(knee, 0.5) + Vector((0, -0.02, 0.03))
        pts = bezier_path(a, b, knee, 8)[:6]
        radii = [THIGH_R[0] + 0.016 - 0.004 * (i / 5.0) for i in range(6)]
        parts.append(sweep(f"ShortsLeg_{tag}", pts, radii, m["shorts"], sides=22))
    return parts


# ==================================================================== the scene
def main():
    os.makedirs(OUT, exist_ok=True)
    L.purge_scene()
    m = build_materials()

    parts = []
    parts += build_body(m)
    parts += build_shorts(m)
    parts += build_legs(m)
    parts += build_arms(m)
    parts += [build_head(m)]
    parts += build_ears(m)
    parts += build_face(m)
    parts += [build_hair_shell(m)]
    parts += build_hair_locks(m)

    root = bpy.data.objects.new("ChibiBoy", None)
    bpy.context.collection.objects.link(root)
    for o in parts:
        o.parent = root

    blend = os.path.join(OUT, "chibi_boy_sit.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend)

    glb = os.path.abspath(os.path.join(HERE, "..", "astro", "public", "models",
                                       "character-boy.glb"))
    bpy.ops.object.select_all(action="DESELECT")
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.export_scene.gltf(filepath=glb, export_format="GLB",
                              use_selection=True, export_apply=True,
                              export_yup=True,
                              export_draco_mesh_compression_enable=True,
                              export_draco_mesh_compression_level=6)

    tris = 0
    for o in parts:
        o.data.calc_loop_triangles()
        tris += len(o.data.loop_triangles)
    print(f"[boy] objects={len(parts)} tris={tris}")
    print(f"[boy] blend={blend}")
    print(f"[boy] glb={glb} size={os.path.getsize(glb)}")


if __name__ == "__main__":
    main()
