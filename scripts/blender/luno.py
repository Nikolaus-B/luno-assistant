"""Build Luno in Blender from parameters, export GLB, render previews.

Run headless:
  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup \
      --python scripts/blender/luno.py -- public/luno.glb <preview_dir>

Determinism: the AO bake is seeded with fixed threads, so vertex data repeats run to run. The GLB is
still not byte-identical: the exporter's triangle order on a couple of meshes (Luno_Pip, Luno_Trim)
varies between runs. Same triangles, so the model looks the same.

Units: body radius = 1. Blender is Z-up, front is -Y (glTF export turns this into Y-up, front +Z).
Node names are a contract with src/components/LunoScene.tsx:
  Luno_Body (Luno_ShellTop, Luno_Pip, Luno_ShellBottom, Luno_Band, Luno_Visor, Luno_Glass, Luno_Eyes,
  Luno_SeamGlow, Luno_ThrusterGlow)  Luno_Ring > Luno_RingSpin (blades, Luno_Glow_0..1, Luno_Light_0..2)
"""
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

P = dict(
    split_top=0.20,        # top shell starts here (z)
    split_bottom=-0.30,    # bottom shell ends here (z)
    top_overhang=1.06,    # top shell slightly wider: a "brow" over the visor
    band_radius=0.90,
    fins=60,
    visor_w=1.30, visor_h=0.62, visor_r=0.26, visor_y=-0.99, visor_depth=0.5, visor_bend=0.32,
    ring_radius=1.45, ring_width=0.32, ring_thick=0.065,
    blades=((95, 292), (-22, 58)),   # arcs in degrees; 0 = right, -90 = front
    ring_tilt=(26, -12),   # x, y degrees
)

COLORS = dict(shell=(0.905, 0.896, 0.871),  # = scene #f4f3f0 (linear), so the poster matches
              band=(0.035, 0.035, 0.038), visor=(0.015, 0.015, 0.017),
              glass=(0.004, 0.006, 0.006), metal=(0.91, 0.92, 0.92), mint=(0.29, 0.69, 0.50))


def mat(name, color, metallic=0.0, rough=0.5, emission=0.0, coat=0.0, coat_rough=0.03, aniso=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = True  # exports doubleSided: false
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Metallic"].default_value = metallic
    b.inputs["Roughness"].default_value = rough
    b.inputs["Anisotropic"].default_value = aniso  # non-zero -> exporter writes KHR_materials_anisotropy
    if coat and "Coat Weight" in b.inputs:
        b.inputs["Coat Weight"].default_value = coat
        b.inputs["Coat Roughness"].default_value = coat_rough
    if emission:
        b.inputs["Emission Color"].default_value = (*color, 1)
        b.inputs["Emission Strength"].default_value = emission
    return m


def obj_from_bm(name, bm, material, parent=None):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    me.materials.append(material)
    if parent:
        o.parent = parent
    return o


def empty(name, parent=None):
    o = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(o)
    o.parent = parent
    return o


def bevel(o, width, segments=2, angle=30):
    """Rounded edges with hardened normals: faces stay crisp, edges catch soft highlights."""
    for p in o.data.polygons:
        p.use_smooth = True
    m = o.modifiers.new("bevel", "BEVEL")
    m.width = width
    m.segments = segments
    m.limit_method = "ANGLE"
    m.angle_limit = math.radians(angle)
    m.harden_normals = True


def torus(name, R, r, z, material, parent, seg=128, rseg=12):
    bm = bmesh.new()
    rows = []
    for i in range(seg):
        a = i / seg * math.tau
        rows.append([bm.verts.new(((R + r * math.cos(b)) * math.cos(a), (R + r * math.cos(b)) * math.sin(a), z + r * math.sin(b)))
                     for b in (j / rseg * math.tau for j in range(rseg))])
    for i in range(seg):
        r0, r1 = rows[i], rows[(i + 1) % seg]
        for j in range(rseg):
            bm.faces.new((r0[j], r1[j], r1[(j + 1) % rseg], r0[(j + 1) % rseg]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = obj_from_bm(name, bm, material, parent)
    for p in o.data.polygons:
        p.use_smooth = True
    return o


# Shell panels: each entry is one flat panel cut into a sphere, (azimuth deg, elevation deg, depth).
# Azimuth -90 = front. A smaller depth cuts deeper and makes a bigger panel. Mirrored across x = 0.
PANELS = (
    [(0, 70, 0.94), (-90, 50, 0.95), (90, 47, 0.945),              # crown: two big planes meet in a soft ridge
     (-42, 34, 0.95), (36, 30, 0.948), (-3, 25, 0.955),             # big cheek panels
     (-62, 52, 0.978), (64, 56, 0.98),                              # small accents at the ridge ends
     (-90, 24, 0.966), (90, 20, 0.962)]                             # brow over the visor, back plate
    + [(-90 + 11.25 + 22.5 * k, 13, 0.977) for k in range(8)]      # small panels near the band
    + [(-90, -90, 0.925)]                                           # flat base for the thruster
    + [(-90, -52, 0.93), (-16, -54, 0.932), (58, -50, 0.93)]       # big bowl panels
    + [(-90 + 22.5 + 45 * k, -32, 0.958) for k in range(4)]        # mid bowl
    + [(-90 + 20 * k, -18, 0.976) for k in range(10)]              # small panels near the band
)


def facet_ball(bm):
    """Designed faceted ball: a sphere cut by the PANELS planes, so every panel is placed on purpose."""
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.6)  # oversized: only the panel planes survive
    seen = set()
    for az, el, d in PANELS:
        for a in (az, 180 - az):
            key = (round(a % 360, 3), el)
            if key in seen:
                continue
            seen.add(key)
            n = Vector((math.cos(math.radians(el)) * math.cos(math.radians(a)),
                        math.cos(math.radians(el)) * math.sin(math.radians(a)), math.sin(math.radians(el))))
            res = bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=n * d, plane_no=n,
                                         clear_outer=True)
            cut = [e for e in res["geom_cut"] if isinstance(e, bmesh.types.BMEdge)]
            if cut:
                bmesh.ops.holes_fill(bm, edges=cut)
    bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(1), verts=bm.verts[:], edges=bm.edges[:])


def shell(name, keep_above, z, scale_xy, material, parent):
    bm = bmesh.new()
    facet_ball(bm)
    geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
    res = bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, z), plane_no=(0, 0, 1),
                                 clear_inner=keep_above, clear_outer=not keep_above)
    cut = [e for e in res["geom_cut"] if isinstance(e, bmesh.types.BMEdge)]
    bmesh.ops.holes_fill(bm, edges=cut)
    bmesh.ops.scale(bm, vec=(scale_xy, scale_xy, 1), verts=bm.verts)
    print(f"LUNO: {name} faces={len(bm.faces)} max radius={max(v.co.length for v in bm.verts):.3f}")
    o = obj_from_bm(name, bm, material, parent)
    bevel(o, 0.012, segments=3, angle=5)
    return o


def band(material, parent):
    r, z0, z1 = P["band_radius"], P["split_bottom"] + 0.02, P["split_top"] - 0.02
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=48, radius1=r - 0.03, radius2=r - 0.03, depth=z1 - z0)
    bmesh.ops.translate(bm, vec=(0, 0, (z0 + z1) / 2), verts=bm.verts)
    for i in range(P["fins"]):
        a = i / P["fins"] * math.tau
        fin = bmesh.ops.create_cube(bm, size=1)["verts"]
        bmesh.ops.scale(bm, vec=(0.022, 0.075, z1 - z0 - 0.03), verts=fin)
        bmesh.ops.translate(bm, vec=(0, r - 0.02, (z0 + z1) / 2), verts=fin)
        bmesh.ops.rotate(bm, verts=fin, cent=(0, 0, 0), matrix=Matrix.Rotation(a, 3, "Z"))
    o = obj_from_bm("Luno_Band", bm, material, parent)
    bevel(o, 0.006, segments=1, angle=50)
    return o


def rounded_rect(w, h, r, seg=8):
    pts = []
    for cx, cz, a0 in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90),
                       (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        for i in range(seg + 1):
            a = math.radians(a0 + 90 * i / seg)
            pts.append((cx + r * math.cos(a), cz + r * math.sin(a)))
    return pts


def wrap(bm, half_w):
    for v in bm.verts:
        v.co.y += P["visor_bend"] * (v.co.x / half_w) ** 2


def slab(name, w, h, r, y_front, depth, material, parent, bev=0.03):
    bm = bmesh.new()
    verts = [bm.verts.new((x, y_front, z)) for x, z in rounded_rect(w, h, r)]
    face = bm.faces.new(verts)
    ext = bmesh.ops.extrude_face_region(bm, geom=[face])
    moved = [v for v in ext["geom"] if isinstance(v, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, vec=(0, depth, 0), verts=moved)
    bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if abs(e.verts[0].co.y - e.verts[1].co.y) < 1e-6 and abs(e.verts[0].co.z - e.verts[1].co.z) < 1e-6], cuts=14)
    wrap(bm, P["visor_w"] / 2)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = obj_from_bm(name, bm, material, parent)
    if bev:
        bevel(o, bev, segments=5, angle=60)
    return o


def eyes_plane(material, parent):
    w, h = P["visor_w"] * 0.82, P["visor_h"] * 0.78
    y = P["visor_y"] - 0.012
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    vs = [bm.verts.new(c) for c in ((-w / 2, y, -h / 2), (w / 2, y, -h / 2), (w / 2, y, h / 2), (-w / 2, y, h / 2))]
    f = bm.faces.new(vs)
    for loop, (u, v) in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
        loop[uv].uv = (u, v)
    f.normal_update()
    if f.normal.y > 0:
        f.normal_flip()
    bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if abs(e.verts[0].co.z - e.verts[1].co.z) < 1e-6], cuts=15, use_grid_fill=True)
    wrap(bm, P["visor_w"] / 2)
    return obj_from_bm("Luno_Eyes", bm, material, parent)


def blade_dims(u):
    """Width and half-thickness of a blade at position u (0..1 along its arc)."""
    taper = math.sin(math.pi * u)
    return P["ring_width"] * taper ** 0.7 + 0.004, P["ring_thick"] * taper ** 0.5 + 0.002


def sweep(name, a0, a1, u0, u1, profile, material, parent, smooth=True):
    """Extrude a closed cross-section along part of a blade arc. profile(u, w, t) -> [(radius, z), ...]."""
    n = max(24, int(abs(a1 - a0) * (u1 - u0) / 1.5))
    bm = bmesh.new()
    rows = []
    for i in range(n + 1):
        u = u0 + (u1 - u0) * i / n
        a = math.radians(a0 + (a1 - a0) * u)
        c, s_ = math.cos(a), math.sin(a)
        w, t = blade_dims(u)
        rows.append([bm.verts.new((rr * c, rr * s_, zz)) for rr, zz in profile(u, w, t)])
    k = len(rows[0])
    for r0, r1 in zip(rows, rows[1:]):
        for j in range(k):
            bm.faces.new((r0[j], r0[(j + 1) % k], r1[(j + 1) % k], r1[j]))
    bm.faces.new(rows[0][::-1])
    bm.faces.new(rows[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = obj_from_bm(name, bm, material, parent)
    if smooth:
        for p in o.data.polygons:
            p.use_smooth = True
        es = o.modifiers.new("ridges", "EDGE_SPLIT")
        es.split_angle = math.radians(8)
    return o


def blade(name, a0, a1, material, parent):
    """Annulus segment with a diamond cross-section: a sharp ridge like a blade, tapering to points."""
    R, W, T = P["ring_radius"], P["ring_width"], P["ring_thick"]
    n = max(48, int(abs(a1 - a0) / 1.5))
    bm = bmesh.new()
    rows = []
    for i in range(n + 1):
        u = i / n
        a = math.radians(a0 + (a1 - a0) * u)
        taper = math.sin(math.pi * u)
        w = W * taper ** 0.7 + 0.004
        t = T * taper ** 0.5 + 0.002
        c, s = math.cos(a), math.sin(a)
        ring = []
        for rr, zz in ((R, 0), (R - 0.42 * w, t), (R - w, 0), (R - 0.42 * w, -t)):
            ring.append(bm.verts.new((rr * c, rr * s, zz)))
        rows.append(ring)
    for r0, r1 in zip(rows, rows[1:]):
        for k in range(4):
            bm.faces.new((r0[k], r0[(k + 1) % 4], r1[(k + 1) % 4], r1[k]))
    bm.faces.new(rows[0][::-1])
    bm.faces.new(rows[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # UVs for brushed metal (KHR_materials_anisotropy): u runs along the arc, v across the profile.
    uv = bm.loops.layers.uv.new("UVMap")
    where = {v: (i / n, k) for i, ring in enumerate(rows) for k, v in enumerate(ring)}
    for f in bm.faces:
        ks = {where[v][1] for v in f.verts}
        for loop in f.loops:
            u, k = where[loop.vert]
            loop[uv].uv = (u, (4 if k == 0 and 3 in ks and len(f.verts) == 4 else k) / 4)  # close the profile seam
    o = obj_from_bm(name, bm, material, parent)
    for p in o.data.polygons:
        p.use_smooth = True
    es = o.modifiers.new("ridges", "EDGE_SPLIT")
    es.split_angle = math.radians(8)
    return o


def blade_details(i, a0, a1, M, spin):
    R = P["ring_radius"]
    # Dark carbon inner edge: two-tone, reads as engineered rather than a plain ring.
    sweep(f"Luno_BladeEdge_{i}", a0, a1, 0.03, 0.97,
          lambda u, w, t: [(R - w + 0.055 * w / P["ring_width"] + 0.002, 0.45 * t), (R - w - 0.004, 0.0),
                           (R - w + 0.055 * w / P["ring_width"] + 0.002, -0.45 * t)], M["band"], spin)
    # Mint light rail along the ridge, fading in from both tips.
    sweep(f"Luno_Glow_{i}", a0, a1, 0.14, 0.86,
          lambda u, w, t: [(R - 0.42 * w + 0.007, t + 0.0015), (R - 0.42 * w - 0.007, t + 0.0015),
                           (R - 0.42 * w - 0.007, t - 0.004), (R - 0.42 * w + 0.007, t - 0.004)], M["mint"], spin, smooth=False)


def visor_trim(material, parent, vz):
    """Thin metal line around the visor front: the frame reads like eyewear."""
    w, h, r = P["visor_w"], P["visor_h"], P["visor_r"]
    bm = bmesh.new()
    inner = [bm.verts.new((x, P["visor_y"] - 0.004, z)) for x, z in rounded_rect(w * 0.955, h * 0.925, r * 0.93, seg=12)]
    outer = [bm.verts.new((x, P["visor_y"] - 0.004, z)) for x, z in rounded_rect(w * 0.975, h * 0.955, r * 0.96, seg=12)]
    faces = [bm.faces.new((inner[j], outer[j], outer[(j + 1) % len(inner)], inner[(j + 1) % len(inner)])) for j in range(len(inner))]
    ext = bmesh.ops.extrude_face_region(bm, geom=faces)
    bmesh.ops.translate(bm, vec=(0, -0.012, 0), verts=[v for v in ext["geom"] if isinstance(v, bmesh.types.BMVert)])
    bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if e.calc_length() > 0.08], cuts=16)
    wrap(bm, w / 2)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = obj_from_bm("Luno_VisorTrim", bm, material, parent)
    o.location.z = vz
    for p in o.data.polygons:
        p.use_smooth = True
    return o


def visor_seam(material, parent, vz):
    """Dark gasket wall just outside the visor where it sinks into the shell: reads as an inset seam."""
    w, h, r = P["visor_w"] + 0.04, P["visor_h"] + 0.035, P["visor_r"] + 0.02
    bm = bmesh.new()
    front = [bm.verts.new((x, P["visor_y"] + 0.012, z)) for x, z in rounded_rect(w, h, r, seg=12)]
    back = [bm.verts.new((x, P["visor_y"] + 0.22, z)) for x, z in rounded_rect(w, h, r, seg=12)]
    k = len(front)
    for j in range(k):
        bm.faces.new((front[j], back[j], back[(j + 1) % k], front[(j + 1) % k]))
    bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if abs(e.verts[0].co.y - e.verts[1].co.y) < 1e-6 and e.calc_length() > 0.08], cuts=16)
    wrap(bm, P["visor_w"] / 2)
    for f in bm.faces:  # outward-facing wall (single-sided material)
        f.normal_update()
        c = f.calc_center_median()
        if f.normal.dot(Vector((c.x, 0, c.z - 0.0))) < 0:
            f.normal_flip()
    o = obj_from_bm("Luno_VisorSeam", bm, material, parent)
    o.location.z = vz
    return o


def pip(cap, material):
    """Tiny mint status light on the back of the cap. A sibling of Luno_ShellTop, not a child: meshopt
    quantization would move a parent node's mesh into an unnamed child. The scene can cap.attach() it."""
    me = cap.data
    tree = BVHTree.FromPolygons([v.co for v in me.vertices], [p.vertices[:] for p in me.polygons])
    hit, n, _, _ = tree.ray_cast(Vector((0, 3, 0.46)), Vector((0, -1, 0)))
    x = Vector((1, 0, 0))
    up = n.cross(x).normalized()
    if up.z < 0:
        up = -up
    bm = bmesh.new()
    face = bm.faces.new([bm.verts.new(hit + n * 0.0025 + x * px + up * pz) for px, pz in rounded_rect(0.07, 0.018, 0.009, seg=4)])
    face.normal_update()
    if face.normal.dot(n) < 0:
        face.normal_flip()
    ext = bmesh.ops.extrude_face_region(bm, geom=[face])
    bmesh.ops.translate(bm, vec=-n * 0.008, verts=[v for v in ext["geom"] if isinstance(v, bmesh.types.BMVert)])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return obj_from_bm("Luno_Pip", bm, material, cap.parent)


def apply_modifiers(o):
    if o.modifiers:
        me = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        o.modifiers.clear()
        o.data = me


def merge(name, names):
    """Join static meshes that share a material into one node: one draw call instead of several."""
    objs = [bpy.data.objects[n] for n in names]
    for o in objs:
        apply_modifiers(o)
    with bpy.context.temp_override(active_object=objs[0], selected_editable_objects=objs):
        bpy.ops.object.join()
    objs[0].name = objs[0].data.name = name
    return objs[0]


def light(i, angle_deg, material, parent):
    R = P["ring_radius"] - 0.012
    a = math.radians(angle_deg)
    bm = bmesh.new()
    v = bmesh.ops.create_cube(bm, size=1)["verts"]
    bmesh.ops.scale(bm, vec=(0.03, 0.07, 0.026), verts=v)
    bmesh.ops.translate(bm, vec=(R, 0, 0), verts=v)
    bmesh.ops.rotate(bm, verts=v, cent=(0, 0, 0), matrix=Matrix.Rotation(a, 3, "Z"))
    return obj_from_bm(f"Luno_Light_{i}", bm, material, parent)


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    M = dict(
        shell=mat("Shell", COLORS["shell"], rough=0.32, coat=1.0, coat_rough=0.08),
        band=mat("Band", COLORS["band"], metallic=0.0, rough=0.42),
        visor=mat("Visor", COLORS["visor"], rough=0.2, coat=0.6),
        glass=mat("Glass", COLORS["glass"], rough=0.05, coat=1.0),
        metal=mat("Metal", COLORS["metal"], metallic=1.0, rough=0.18),
        brushed=mat("BrushedMetal", COLORS["metal"], metallic=1.0, rough=0.26, aniso=0.6),
        mint=mat("Mint", COLORS["mint"], emission=4.0),
        eyes=mat("Eyes", (0, 0, 0)),
    )
    root = empty("Luno")
    body = empty("Luno_Body", root)
    cap = shell("Luno_ShellTop", True, P["split_top"], P["top_overhang"], M["shell"], body)
    pip(cap, M["mint"])
    shell("Luno_ShellBottom", False, P["split_bottom"], 1.0, M["shell"], body)
    band(M["band"], body)
    r = P["band_radius"]
    torus("Luno_TrimTop", r - 0.005, 0.016, P["split_top"] - 0.02, M["metal"], body, seg=80, rseg=7)
    torus("Luno_TrimBottom", r - 0.005, 0.016, P["split_bottom"] + 0.02, M["metal"], body, seg=80, rseg=7)
    # Hover thruster under the body: dark hatch with a mint glow ring.
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=48, radius1=0.24, radius2=0.26, depth=0.07)
    bmesh.ops.translate(bm, vec=(0, 0, -0.955), verts=bm.verts)
    th = obj_from_bm("Luno_Thruster", bm, M["band"], body)
    bevel(th, 0.012, segments=2, angle=40)
    torus("Luno_ThrusterGlow", 0.17, 0.013, -0.992, M["mint"], body, seg=40, rseg=6)
    vz = (P["split_top"] + P["split_bottom"]) / 2 + 0.01
    vis = slab("Luno_Visor", P["visor_w"], P["visor_h"], P["visor_r"], P["visor_y"], P["visor_depth"], M["visor"], body, bev=0.045)
    gl = slab("Luno_Glass", P["visor_w"] * 0.91, P["visor_h"] * 0.86, P["visor_r"] * 0.82, P["visor_y"] - 0.008, 0.02, M["glass"], body, bev=0.012)
    visor_trim(M["metal"], body, vz)
    visor_seam(M["band"], body, vz)
    # Seam light under the top shell: hidden when closed, glows when the "skull" lifts.
    torus("Luno_SeamGlow", P["band_radius"] + 0.02, 0.014, P["split_top"] + 0.004, M["mint"], body, seg=64, rseg=6)
    eyes = eyes_plane(M["eyes"], body)
    for o in (vis, gl, eyes):
        o.location.z = vz

    ring = empty("Luno_Ring", root)
    ring.rotation_euler = (math.radians(P["ring_tilt"][0]), math.radians(P["ring_tilt"][1]), 0)
    spin = empty("Luno_RingSpin", ring)
    for i, (a0, a1) in enumerate(P["blades"]):
        blade(f"Luno_Blade_{i}", a0, a1, M["brushed"], spin)
        blade_details(i, a0, a1, M, spin)
    (a0, a1), (b0, b1) = P["blades"]
    for i, a in enumerate((a0 + 0.18 * (a1 - a0), a1 - 0.18 * (a1 - a0), b1 - 0.22 * (b1 - b0))):
        light(i, a, M["mint"], spin)
    # Fewer draw calls: static parts that share a material become one node (contract nodes stay separate).
    merge("Luno_Trim", ["Luno_TrimTop", "Luno_TrimBottom", "Luno_VisorTrim"])
    merge("Luno_Detail", ["Luno_Thruster", "Luno_VisorSeam"])
    merge("Luno_Blade", ["Luno_Blade_0", "Luno_Blade_1"])
    merge("Luno_BladeEdge", ["Luno_BladeEdge_0", "Luno_BladeEdge_1"])
    return root


AO_PARTS = ["Luno_ShellTop", "Luno_ShellBottom", "Luno_Band", "Luno_Visor", "Luno_Detail"]


def bake_ao():
    """Ambient occlusion baked into vertex colours (no UVs/textures; three.js enables vertexColors itself)."""
    scn = bpy.context.scene
    scn.render.engine = "CYCLES"
    scn.cycles.device = "CPU"
    scn.cycles.samples = 128
    scn.cycles.seed = 0
    scn.cycles.use_animated_seed = False
    scn.render.threads_mode = "FIXED"  # same tiles every run -> same noise
    scn.render.threads = 8
    w = bpy.data.worlds.new("BakeWorld")
    scn.world = w
    w.light_settings.distance = 0.35  # crevice-scale AO, not whole-object darkening
    objs = [bpy.data.objects[n] for n in AO_PARTS]
    for o in objs:
        bpy.context.view_layer.objects.active = o
        for m in list(o.modifiers):
            bpy.ops.object.modifier_apply(modifier=m.name)
        o.data.color_attributes.new("AO", "BYTE_COLOR", "POINT")  # POINT keeps vertex count low and AO smooth
        o.data.color_attributes.active_color_name = "AO"
    hidden = [o for o in bpy.data.objects if o.name.startswith(("Luno_Blade", "Luno_Glow", "Luno_Light"))]
    for o in hidden:
        o.hide_render = True
    scn.render.bake.target = "VERTEX_COLORS"
    for o in objs:
        bpy.ops.object.select_all(action="DESELECT")
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.bake(type="AO")
        sign = {"Luno_ShellTop": -1, "Luno_ShellBottom": 1}.get(o.name)
        k = 0.45 if sign else 0.7  # shells: soft AO so they still read as #f4f3f0 white
        ao = o.data.color_attributes["AO"].data
        for d in ao:
            a = 1 - k * (1 - d.color[0])
            d.color = (a, a, a, 1)
        if sign:
            # Seam line: copy AO to a per-corner layer and paint the faces meeting the band (cap underside,
            # bowl top) near-black. Done after the bake so the thin bevel strips keep smooth per-vertex AO.
            col = o.data.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
            for poly in o.data.polygons:
                dark = poly.normal.z * sign > 0.5
                for li in poly.loop_indices:
                    col.data[li].color = (0.06, 0.06, 0.06, 1) if dark else ao[o.data.loops[li].vertex_index].color
            o.data.color_attributes.remove(o.data.color_attributes["AO"])  # export one layer: COLOR_0
            o.data.color_attributes.active_color_name = "Col"
            o.data.color_attributes.render_color_index = o.data.color_attributes.active_color_index
    for o in hidden:
        o.hide_render = False


def stage(preview_dir):
    scn = bpy.context.scene
    world = bpy.data.worlds.new("World")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.86, 0.86, 0.87, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.3
    scn.world = world
    # Softboxes: give the metal and glass something to reflect (not exported).
    soft = bpy.data.materials.new("Softbox")
    soft.use_nodes = True
    em = soft.node_tree.nodes.new("ShaderNodeEmission")
    em.inputs["Strength"].default_value = 6.0
    soft.node_tree.links.new(em.outputs[0], soft.node_tree.nodes["Material Output"].inputs[0])
    for name, loc, rot in (("BoxL", (-3.5, -2.5, 1.5), (0, math.radians(-60), math.radians(-35))),
                           ("BoxR", (3.8, -1.5, 2.5), (0, math.radians(60), math.radians(25))),
                           ("BoxTop", (0, 0, 4.5), (0, 0, 0))):
        bm = bmesh.new()
        bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=1.6)
        o = obj_from_bm(name, bm, soft)
        o.location, o.rotation_euler = loc, rot
        o.visible_camera = False
    scn.view_settings.view_transform = "Khronos PBR Neutral"  # matches three.js NeutralToneMapping
    for name, loc, energy, size in (("Key", (3, -4, 4), 260, 4), ("Fill", (-4, -2, 1), 70, 5), ("Rim", (0, 4, 3), 160, 3)):
        ld = bpy.data.lights.new(name, "AREA")
        ld.energy = energy
        ld.size = size
        lo = bpy.data.objects.new(name, ld)
        bpy.context.collection.objects.link(lo)
        lo.location = loc
        lo.rotation_euler = (Vector((0, 0, 0)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    cam_d = bpy.data.cameras.new("Cam")
    cam_d.lens = 85
    cam = bpy.data.objects.new("Cam", cam_d)
    bpy.context.collection.objects.link(cam)
    scn.camera = cam
    engines = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items]
    scn.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in engines else "BLENDER_EEVEE"
    scn.render.resolution_x = scn.render.resolution_y = 800
    scn.render.film_transparent = False
    os.makedirs(preview_dir, exist_ok=True)
    for name, pos in (("hero", (-2.8, -9.5, 2.2)), ("front", (0, -10, 0.6)), ("side", (10, 0, 0.6)), ("top", (0, -0.01, 10)), ("back", (1.5, 9.5, 2.5))):
        cam.location = pos
        cam.rotation_euler = (Vector((0, 0, 0)) - Vector(pos)).to_track_quat("-Z", "Y").to_euler()
        scn.render.filepath = os.path.join(preview_dir, f"{name}.png")
        bpy.ops.render.render(write_still=True)


def poster(path):
    """Still that matches the site camera (fov 30, at [0,1.1,6.7] looking at [0,-0.2,0] in three.js)."""
    scn = bpy.context.scene
    glow = mat("EyeGlow", COLORS["mint"], emission=2.2)
    vz = (P["split_top"] + P["split_bottom"]) / 2 + 0.01
    half = P["visor_w"] / 2
    for x in (-0.162, 0.162):
        bm = bmesh.new()
        bmesh.ops.create_circle(bm, cap_ends=True, segments=32, radius=0.06)
        bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, "X"))
        y = P["visor_y"] - 0.035 + P["visor_bend"] * (x / half) ** 2
        bmesh.ops.translate(bm, vec=(x, y, vz), verts=bm.verts)
        obj_from_bm("PosterEye", bm, glow)
    cam = scn.camera
    cam.data.sensor_fit = "VERTICAL"
    cam.data.angle = math.radians(30)
    cam.location = (0, -6.7, 1.1)
    cam.rotation_euler = (Vector((0, 0, -0.2)) - Vector(cam.location)).to_track_quat("-Z", "Y").to_euler()
    scn.render.film_transparent = True
    scn.render.resolution_x = scn.render.resolution_y = 720
    scn.render.image_settings.file_format = "WEBP"
    scn.render.image_settings.color_mode = "RGBA"
    scn.render.image_settings.quality = 82
    scn.render.filepath = path
    bpy.ops.render.render(write_still=True)


def export(path):
    bpy.ops.object.select_all(action="DESELECT")
    for o in bpy.data.objects:
        if o.name.startswith("Luno"):
            o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True,
                              export_apply=True, export_yup=True, export_cameras=False, export_lights=False,
                              export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_tangents=True)  # tangents for blade anisotropy (also lands on Luno_Eyes, harmless)


if __name__ == "__main__":
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out = argv[0] if argv else "public/luno.glb"
    previews = argv[1] if len(argv) > 1 else ""
    build()
    bake_ao()
    export(out)
    print(f"LUNO: exported {out} ({os.path.getsize(out) / 1024:.0f} KB)")
    if previews:
        stage(previews)
        print(f"LUNO: previews in {previews}")
        poster("public/luno-poster.webp")
        print("LUNO: poster written")
