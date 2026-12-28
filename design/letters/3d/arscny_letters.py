"""ARSCNY hero word: six photoreal 3D letters, each its own material, rendered headless.

Usage (one Blender process renders the listed letters one after another):
  blender.exe -b --factory-startup -P arscny_letters.py -- [--letters ARSCNY] [--preview]
              [--turn DEG] [--tilt DEG] [--samples N] [--res WxH] [--no-blend] [--composite-only]

  --letters    which letters to build (default ARSCNY)
  --preview    low res / low samples into render/preview/, plus a strip preview_strip.png
  --turn/--tilt override the per-letter yaw / pitch (degrees), e.g. for cursor-reactive frames
  --res        override canvas size; final default 1200x1400
  --composite-only  just rebuild arscny-3d.png from render/*.png

Final mode writes render/<L>.png (RGBA, transparent), letter_<L>.blend, and arscny-3d.png
(all six in one row on black). Every letter shares cap height 1.0, stroke ~0.24, depth 0.30,
the same camera and the same lights; only material, surface detail and the small pose differ.
"""
import bpy, bmesh, sys, os, math, time, random
import numpy as np
from mathutils import Vector, Matrix, noise
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
RENDER_DIR = os.path.join(HERE, "render")
PREVIEW_DIR = os.path.join(RENDER_DIR, "preview")

# ---------------------------------------------------------------- blocky glyphs (cap height 1.0)
# first contour = outer, rest = holes. Straight edges, small chamfers only.
GLYPHS = {
    "A": [[(-0.42, 0.0), (-0.17, 0.0), (-0.118, 0.20), (0.118, 0.20), (0.17, 0.0),
           (0.42, 0.0), (0.15, 1.0), (-0.15, 1.0)],
          [(-0.072, 0.38), (0.072, 0.38), (0.012, 0.62), (-0.012, 0.62)]],
    "R": [[(-0.37, 0.0), (-0.13, 0.0), (-0.13, 0.38), (-0.01, 0.38), (0.13, 0.0), (0.39, 0.0),
           (0.23, 0.425), (0.31, 0.47), (0.37, 0.56), (0.37, 0.86), (0.30, 0.96), (0.21, 1.0),
           (-0.37, 1.0)],
          [(-0.14, 0.575), (0.09, 0.575), (0.15, 0.625), (0.15, 0.765), (0.09, 0.815), (-0.14, 0.815)]],
    "S": [[(-0.36, 0.0), (0.27, 0.0), (0.36, 0.09), (0.36, 0.52), (0.27, 0.61), (-0.12, 0.61),
           (-0.12, 0.78), (0.36, 0.78), (0.36, 1.0), (-0.27, 1.0), (-0.36, 0.91), (-0.36, 0.48),
           (-0.27, 0.39), (0.12, 0.39), (0.12, 0.22), (-0.36, 0.22)]],
    "C": [[(-0.25, 0.0), (0.36, 0.0), (0.36, 0.22), (-0.12, 0.22), (-0.12, 0.78), (0.36, 0.78),
           (0.36, 1.0), (-0.25, 1.0), (-0.36, 0.89), (-0.36, 0.11)]],
    "N": [[(-0.38, 0.0), (-0.14, 0.0), (-0.14, 0.56), (0.13, 0.0), (0.38, 0.0), (0.38, 1.0),
           (0.14, 1.0), (0.14, 0.44), (-0.13, 1.0), (-0.38, 1.0)]],
    "Y": [[(-0.41, 1.0), (-0.15, 1.0), (0.0, 0.69), (0.15, 1.0), (0.41, 1.0), (0.12, 0.43),
           (0.12, 0.0), (-0.12, 0.0), (-0.12, 0.43)]],
}

DEPTH = 0.15          # half depth of every letter (total 0.30)

# per letter: material kind, pose (turn = yaw, tilt = pitch, roll), mesh bevel
LETTERS = {
    "A": dict(kind="vinyl", turn=-11, tilt=3, roll=2.0, bevel=0.08),
    "R": dict(kind="fur",   turn=8,   tilt=-2, roll=-2.5, bevel=0.03),
    "S": dict(kind="foil",  turn=-7,  tilt=4, roll=1.5, bevel=0.08),
    "C": dict(kind="jelly", turn=10,  tilt=-3, roll=-1.5, bevel=0.075),
    "N": dict(kind="brick", turn=-12, tilt=2, roll=1.0, bevel=0.010),
    "Y": dict(kind="ribs",  turn=9,   tilt=-4, roll=-2.0, bevel=0.05),
}

COLORS = {  # sRGB hex
    "vinyl": "F52702", "fur": "C8FA01", "foil": "D9DCE2", "jelly": "8E2BF0",
    "brick": "F52702", "ribs": "EDE5E3",
}

FINAL_RES, PREVIEW_RES = (1200, 1400), (360, 420)
FINAL_SAMPLES, PREVIEW_SAMPLES = 160, 24

# ---------------------------------------------------------------- args
argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(name, default=None, cast=str):
    return cast(argv[argv.index(name) + 1]) if name in argv else default


PREVIEW = "--preview" in argv
WHICH = arg("--letters", "ARSCNY")
TURN_OVR = arg("--turn", None, float)
TILT_OVR = arg("--tilt", None, float)
SAMPLES = arg("--samples", PREVIEW_SAMPLES if PREVIEW else FINAL_SAMPLES, int)
RES = tuple(int(v) for v in arg("--res").split("x")) if "--res" in argv else (PREVIEW_RES if PREVIEW else FINAL_RES)
SAVE_BLEND = not PREVIEW and "--no-blend" not in argv
SUFFIX = arg("--suffix", "")


def lin(hexs, mul=1.0):
    def f(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return tuple(f(int(hexs[i:i + 2], 16) / 255) * mul for i in (0, 2, 4)) + (1.0,)


# ---------------------------------------------------------------- 2D helpers
def oriented(contours):
    """outer CCW, holes CW -> material is always on the left of travel."""
    out = []
    for i, c in enumerate(contours):
        a = sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(c, c[1:] + c[:1]))
        ccw = a > 0
        out.append(list(c) if ccw == (i == 0) else list(reversed(c)))
    return out


def offset_poly(c, d):
    """offset toward the material (left) by d, mitred, mitre length clamped."""
    n = len(c)
    res = []
    for i in range(n):
        p0, p1, p2 = Vector(c[i - 1]), Vector(c[i]), Vector(c[(i + 1) % n])
        e1, e2 = (p1 - p0).normalized(), (p2 - p1).normalized()
        n1, n2 = Vector((-e1.y, e1.x)), Vector((-e2.y, e2.x))
        k = 1.0 + n1.dot(n2)
        m = (n1 + n2) * (d / max(k, 0.3))
        res.append((p1 + m).to_tuple())
    return res


def signed_dist(P, contours):
    """P (N,2) -> distance to the outline, positive inside the letter."""
    A = np.array([p for c in contours for p in c])
    B = np.array([p for c in contours for p in (c[1:] + c[:1])])
    AB = B - A
    best = np.full(len(P), 1e9)
    inside = np.zeros(len(P), bool)
    for a, ab, b in zip(A, AB, B):
        t = np.clip(((P - a) @ ab) / (ab @ ab), 0, 1)
        d = np.linalg.norm(P - (a + t[:, None] * ab), axis=1)
        best = np.minimum(best, d)
        cond = (a[1] > P[:, 1]) != (b[1] > P[:, 1])
        xs = a[0] + (P[:, 1] - a[1]) * ab[0] / (ab[1] if ab[1] != 0 else 1e-12)
        inside ^= cond & (P[:, 0] < xs)
    return np.where(inside, best, -best)


def smooth(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- scene
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    return bpy.context.scene


def link(scene, name, data):
    o = bpy.data.objects.new(name, data)
    scene.collection.objects.link(o)
    return o


def glyph_mesh(scene, contours, bevel, voxel=None, half=None):
    half = DEPTH if half is None else half
    curve = bpy.data.curves.new("glyph", 'CURVE')
    curve.dimensions = '2D'
    curve.fill_mode = 'BOTH'
    for poly in contours:
        sp = curve.splines.new('POLY')
        sp.points.add(len(poly) - 1)
        for p, (x, y) in zip(sp.points, poly):
            p.co = (x, y, 0.0, 1.0)
        sp.use_cyclic_u = True
    curve.offset = -bevel            # keep the outline (stroke weight) independent of the bevel
    curve.extrude = half - bevel
    curve.bevel_depth = bevel
    curve.bevel_resolution = 6
    tmp = link(scene, "tmp", curve)
    if voxel:
        rm = tmp.modifiers.new("rm", 'REMESH')
        rm.mode = 'VOXEL'
        rm.voxel_size = voxel
    dg = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg))
    bpy.data.objects.remove(tmp)
    bpy.data.curves.remove(curve)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bm.to_mesh(mesh)
    bm.free()
    return mesh


def get_co(mesh):
    co = np.empty(len(mesh.vertices) * 3)
    mesh.vertices.foreach_get("co", co)
    nr = np.empty(len(mesh.vertices) * 3)
    mesh.vertices.foreach_get("normal", nr)
    return co.reshape(-1, 3), nr.reshape(-1, 3)


def set_co(mesh, co):
    mesh.vertices.foreach_set("co", co.ravel())
    mesh.update()


def shade_smooth(mesh, sharp_deg=None):
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    if sharp_deg:
        mesh.set_sharp_from_angle(angle=math.radians(sharp_deg))


# ---------------------------------------------------------------- deformations
def pillow(co, d, amount, width):
    """puff the front/back in the interior, leave silhouette and walls alone."""
    t = np.clip(d / width, 0, 1)
    s = np.sqrt(t * (2 - t))          # quarter-circle shoulder, flat crown: no ridge on the medial axis
    co[:, 2] *= 1.0 + amount * s
    return s


def balloon(co, d, crown, rim_t, rim_w, w):
    """two welded sheets, inflated: flat seam rim of width rim_w, then a rounded rise to the crown.
    co comes from a thin slab (half depth rim_t), so the side wall already is the seam."""
    front = np.abs(co[:, 2]) >= rim_t * 0.6
    t = np.clip((d - rim_w) / w, 0, 1)
    prof = 1 - (1 - t) ** 2.6
    h = rim_t + (crown - rim_t) * prof
    co[:, 2] = np.where(front, np.sign(co[:, 2]) * h, co[:, 2])
    return front


def seam_wrinkles(co, d, front, amp, scale, rim_w, reach, seed=0.0):
    """soft folds that start at the seam and fade toward the crown."""
    w = np.empty(len(co))
    for i, (x, y, z) in enumerate(co):
        dist, _ = noise.voronoi(Vector((x * scale + seed, y * scale, 0.3 * seed)), distance_metric='DISTANCE')
        w[i] = dist[1] - dist[0]
    ridge = np.exp(-w / 0.18)
    near = (1 - smooth(rim_w, rim_w + reach, d)) * smooth(rim_w * 0.6, rim_w + 0.012, d)
    co[:, 2] -= np.sign(co[:, 2]) * amp * ridge * near * front


def groove(co, d, at, depth, width):
    front = smooth(0.6, 0.85, np.abs(co[:, 2]) / DEPTH)
    co[:, 2] -= np.sign(co[:, 2]) * depth * np.exp(-((d - at) / width) ** 2) * front


def crinkle(co, d, amp, scale, seed=0.0):
    """foil-like crease network (Voronoi F2-F1) on the faces, strongest near the edge."""
    w = np.empty(len(co))
    for i, (x, y, z) in enumerate(co):
        dist, _ = noise.voronoi(Vector((x * scale + seed, y * scale * 1.7, z * 2.0)), distance_metric='DISTANCE')
        w[i] = dist[1] - dist[0]
    ridge = np.exp(-w / 0.14)                    # 1 on the crease lines, falls off fast
    front = smooth(0.55, 0.85, np.abs(co[:, 2]) / DEPTH)
    edge = 0.45 + 0.55 * (1 - smooth(0.02, 0.12, d))
    co[:, 2] -= np.sign(co[:, 2]) * amp * ridge * front * edge


# ---------------------------------------------------------------- extra geometry
def box_into(bm, center, t, n, size):
    b = n.cross(t).normalized()
    L, W, H = size
    vs = []
    for sx in (-1, 1):
        for sy in (-1, 1):
            for sz in (-1, 1):
                vs.append(bm.verts.new(center + t * (sx * L / 2) + b * (sy * W / 2) + n * (sz * H / 2)))
    idx = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    for f in idx:
        bm.faces.new([vs[i] for i in f])


def stitches(scene, mesh, contours, inset, dash, gap, size, lift, name):
    bvh = BVHTree.FromPolygons([v.co.copy() for v in mesh.vertices], [p.vertices[:] for p in mesh.polygons])
    bm = bmesh.new()
    for c in contours:
        ins = offset_poly(c, inset)
        loop = ins + ins[:1]
        for p0, p1 in zip(loop, loop[1:]):
            p0, p1 = Vector(p0), Vector(p1)
            seg = (p1 - p0)
            ln = seg.length
            if ln < dash:
                continue
            t2 = seg / ln
            k = max(1, int((ln - gap) // (dash + gap)))
            pad = (ln - k * (dash + gap) + gap) / 2
            for j in range(k):
                m2 = p0 + t2 * (pad + j * (dash + gap) + dash / 2)
                for side in (1, -1):
                    hit = bvh.ray_cast(Vector((m2.x, m2.y, side * 1.0)), Vector((0, 0, -side)))
                    if hit[0] is None:
                        continue
                    loc, nrm = hit[0], hit[1].normalized()
                    t = Vector((t2.x, t2.y, 0))
                    t = (t - nrm * nrm.dot(t)).normalized()
                    box_into(bm, loc + nrm * lift, t, nrm, size)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = link(scene, name, me)
    sub = o.modifiers.new("round", 'SUBSURF')
    sub.levels = sub.render_levels = 2
    shade_smooth(me)
    return o


def crimp(scene, contours, rim_w, rim_t, step=0.0085):
    """ribbed heat-sealed seam rim of a foil balloon: small ridges across the rim."""
    bm = bmesh.new()
    for c in contours:
        loop = c + c[:1]
        for p0, p1 in zip(loop, loop[1:]):
            p0, p1 = Vector(p0), Vector(p1)
            seg = p1 - p0
            ln = seg.length
            t2 = seg / ln
            nin = Vector((-t2.y, t2.x))
            for j in range(max(1, int(ln / step))):
                q = p0 + t2 * ((j + 0.5) * ln / max(1, int(ln / step)))
                q = q + nin * (rim_w * 0.45)
                box_into(bm, Vector((q.x, q.y, 0)), Vector((nin.x, nin.y, 0)), Vector((0, 0, 1)),
                         (rim_w * 0.85, step * 0.45, 2 * rim_t + 0.004))
    me = bpy.data.meshes.new("Crimp")
    bm.to_mesh(me)
    bm.free()
    o = link(scene, "Crimp", me)
    sub = o.modifiers.new("round", 'SUBSURF')
    sub.levels = sub.render_levels = 2
    shade_smooth(me)
    return o


def bubbles(scene, contours, count, seed=3):
    rnd = random.Random(seed)
    xs = [p[0] for c in contours for p in c]
    bm = bmesh.new()
    placed = []
    tries = 0
    while len(placed) < count and tries < count * 60:
        tries += 1
        r = 0.008 + 0.03 * rnd.random() ** 2
        x = rnd.uniform(min(xs), max(xs))
        y = rnd.uniform(0, 1)
        d = signed_dist(np.array([[x, y]]), contours)[0]
        if d < r + 0.012:
            continue
        zmax = DEPTH - r - 0.012
        z = rnd.uniform(-zmax, zmax) if rnd.random() < 0.5 else rnd.uniform(zmax * 0.4, zmax)
        c = Vector((x, y, z))
        if any((c - q).length < r + rq + 0.003 for q, rq in placed):
            continue
        placed.append((c, r))
        mat = Matrix.Translation(c) @ Matrix.Diagonal((r, r, r * rnd.uniform(0.85, 1.0), 1))
        bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0, matrix=mat)
    me = bpy.data.meshes.new("Bubbles")
    bm.to_mesh(me)
    bm.free()
    shade_smooth(me)
    return link(scene, "Bubbles", me)


def studs(scene, pts, radius, height):
    bm = bmesh.new()
    for (x, y) in pts:
        mat = Matrix.Translation((x, y, DEPTH + height / 2 - 0.004))
        bmesh.ops.create_cone(bm, cap_ends=True, segments=48, radius1=radius, radius2=radius,
                              depth=height, matrix=mat)
    me = bpy.data.meshes.new("Studs")
    bm.to_mesh(me)
    bm.free()
    o = link(scene, "Studs", me)
    bv = o.modifiers.new("bevel", 'BEVEL')
    bv.width = 0.007
    bv.segments = 4
    bv.limit_method = 'ANGLE'
    shade_smooth(me, 35)
    return o


# ---------------------------------------------------------------- materials
class Mat:
    def __init__(self, name):
        self.mat = bpy.data.materials.new(name)
        self.mat.use_nodes = True
        self.N, self.L = self.mat.node_tree.nodes, self.mat.node_tree.links
        self.N.clear()
        self.out = self.N.new('ShaderNodeOutputMaterial')

    def node(self, kind, **inputs):
        n = self.N.new(kind)
        for k, v in inputs.items():
            self.put(n, k, v)
        return n

    def put(self, node, key, val):
        s = node.inputs[key]
        if isinstance(val, bpy.types.NodeSocket):
            self.L.new(val, s)
        else:
            s.default_value = val

    def math(self, op, a, b=None):
        m = self.N.new('ShaderNodeMath')
        m.operation = op
        self.put(m, 0, a)
        if b is not None:
            self.put(m, 1, b)
        return m.outputs[0]

    def coords(self):
        return self.node('ShaderNodeTexCoord').outputs['Object']

    def bump(self, height, strength, distance):
        b = self.node('ShaderNodeBump', Strength=strength, Distance=distance)
        self.L.new(height, b.inputs['Height'])
        return b.outputs['Normal']

    def principled(self, **kw):
        p = self.node('ShaderNodeBsdfPrincipled', **kw)
        self.L.new(p.outputs[0], self.out.inputs['Surface'])
        return p


def creases(m, scale, stretch=(1, 1, 1), detail=2.0):
    """soft ridged creases height field"""
    sc = m.node('ShaderNodeVectorMath', **{})
    sc.operation = 'MULTIPLY'
    m.L.new(m.coords(), sc.inputs[0])
    sc.inputs[1].default_value = stretch
    nz = m.node('ShaderNodeTexNoise', Scale=scale, Detail=detail, Distortion=0.6)
    m.L.new(sc.outputs[0], nz.inputs['Vector'])
    r = m.math('ABSOLUTE', m.math('SUBTRACT', nz.outputs['Fac'], 0.5))
    return m.math('POWER', m.math('MULTIPLY', r, 2.0), 0.5)     # 0 on crease line, 1 between


def mat_vinyl(hexc):
    m = Mat("Vinyl")
    h = creases(m, 3.2, (1.0, 0.5, 1.0))
    p = m.principled(**{'Base Color': lin(hexc), 'Roughness': 0.22, 'Specular IOR Level': 0.5,
                        'Coat Weight': 0.7, 'Coat Roughness': 0.02})
    m.L.new(m.bump(h, 0.12, 0.01), p.inputs['Normal'])
    m.L.new(m.bump(h, 0.10, 0.01), p.inputs['Coat Normal'])
    return m.mat


def mat_thread(hexc, mul=1.0, metal=False):
    m = Mat("Thread")
    if metal:
        m.principled(**{'Base Color': lin(hexc, mul), 'Metallic': 1.0, 'Roughness': 0.18})
    else:
        m.principled(**{'Base Color': lin(hexc, mul), 'Roughness': 0.55, 'Sheen Weight': 0.4,
                        'Sheen Tint': (1, 0.8, 0.7, 1)})
    return m.mat


def mat_foil(hexc):
    m = Mat("Foil")
    h = creases(m, 9.0, (1.0, 1.0, 1.0), 4.0)
    fine = m.node('ShaderNodeTexNoise', Scale=70.0, Detail=3.0)
    m.L.new(m.coords(), fine.inputs['Vector'])
    hh = m.math('ADD', h, m.math('MULTIPLY', fine.outputs['Fac'], 0.2))
    p = m.principled(**{'Base Color': lin(hexc), 'Metallic': 1.0, 'Roughness': 0.1})
    m.L.new(m.bump(hh, 0.08, 0.006), p.inputs['Normal'])
    return m.mat


def mat_hair(hexc):
    m = Mat("Fur")
    hb = m.node('ShaderNodeBsdfHairPrincipled')
    hb.parametrization = 'COLOR'
    info = m.node('ShaderNodeHairInfo')
    # per-strand brightness jitter so the fur reads as fibres, not a felt
    j = m.node('ShaderNodeMix')
    j.data_type = 'RGBA'
    j.inputs['Factor'].default_value = 0.0
    ramp = m.node('ShaderNodeValToRGB')
    # dark roots -> electric lime tips, plus a per-strand jitter
    e = ramp.color_ramp.elements
    e[0].position, e[0].color = 0.0, (0.035, 0.11, 0.0, 1)
    e[1].position, e[1].color = 1.0, (0.52, 1.0, 0.0, 1)
    mid = e.new(0.45)
    mid.color = (0.34, 0.85, 0.0, 1)
    jit = m.math('MULTIPLY_ADD', info.outputs['Random'], 0.25)
    jit.node.inputs[2].default_value = 0.75
    pos = m.math('MULTIPLY', info.outputs['Intercept'], jit)
    m.L.new(pos, ramp.inputs[0])
    m.L.new(ramp.outputs[0], hb.inputs['Color'])
    hb.inputs['Roughness'].default_value = 0.42
    hb.inputs['Radial Roughness'].default_value = 0.6
    hb.inputs['Coat'].default_value = 0.15
    m.L.new(hb.outputs[0], m.out.inputs['Surface'])
    return m.mat


def mat_fur_base(hexc):
    m = Mat("FurBase")
    m.principled(**{'Base Color': (0.03, 0.09, 0.0, 1), 'Roughness': 0.9})
    return m.mat


def mat_jelly(hexc):
    m = Mat("Jelly")
    tint = lin(hexc)
    p = m.principled(**{'Base Color': (0.5, 0.14, 1.0, 1.0),
                        'Transmission Weight': 1.0, 'Roughness': 0.1, 'IOR': 1.34,
                        'Coat Weight': 0.5, 'Coat Roughness': 0.03})
    # scattering + absorption: the body glows violet instead of looking like cut glass
    vol = m.node('ShaderNodeVolumePrincipled', Density=4.0, Anisotropy=0.3)
    vol.inputs['Color'].default_value = (0.42, 0.05, 1.0, 1.0)
    vol.inputs['Absorption Color'].default_value = (0.45, 0.03, 1.0, 1.0)
    m.L.new(vol.outputs[0], m.out.inputs['Volume'])
    h = creases(m, 2.5, (1, 1, 1))
    m.L.new(m.bump(h, 0.04, 0.01), p.inputs['Normal'])
    return m.mat


def mat_bubble():
    m = Mat("Bubble")
    g = m.node('ShaderNodeBsdfGlass', IOR=0.74, Roughness=0.0)
    g.inputs['Color'].default_value = (1, 1, 1, 1)
    m.L.new(g.outputs[0], m.out.inputs['Surface'])
    return m.mat


def mat_brick(hexc):
    m = Mat("ABS")
    fine = m.node('ShaderNodeTexNoise', Scale=40.0, Detail=2.0)
    m.L.new(m.coords(), fine.inputs['Vector'])
    p = m.principled(**{'Base Color': lin(hexc), 'Roughness': 0.2, 'Specular IOR Level': 0.55,
                        'Coat Weight': 0.15, 'Coat Roughness': 0.08,
                        'Subsurface Weight': 0.12, 'Subsurface Scale': 0.01,
                        'Subsurface Radius': (1.0, 0.3, 0.15)})
    m.L.new(m.bump(fine.outputs['Fac'], 0.03, 0.01), p.inputs['Normal'])
    return m.mat


def mat_ribs(hexc):
    m = Mat("WhitePlastic")
    m.principled(**{'Base Color': lin(hexc, 0.68), 'Roughness': 0.16, 'Specular IOR Level': 0.5,
                     'Coat Weight': 0.35, 'Coat Roughness': 0.04,
                     'Subsurface Weight': 0.3, 'Subsurface Scale': 0.015,
                     'Subsurface Radius': (1.0, 0.85, 0.8)})
    return m.mat


# ---------------------------------------------------------------- build one letter
def build_letter(scene, L):
    cfg = LETTERS[L]
    kind = cfg["kind"]
    hexc = COLORS[kind]
    contours = oriented(GLYPHS[L])
    xs = [p[0] for c in contours for p in c]
    cx = (min(xs) + max(xs)) / 2
    contours = [[(x - cx, y) for x, y in c] for c in contours]
    bevel = cfg["bevel"]
    extras = []

    RIM_T, RIM_W = 0.009, 0.024
    if kind in ("vinyl", "foil"):
        mesh = glyph_mesh(scene, contours, 0.004, voxel=0.0038, half=RIM_T)
        co, nr = get_co(mesh)
        d = signed_dist(co[:, :2], contours)
        if kind == "vinyl":
            front = balloon(co, d, DEPTH, RIM_T, RIM_W, 0.085)
            seam_wrinkles(co, d, front, 0.007, 9.0, RIM_W, 0.06)
        else:
            front = balloon(co, d, DEPTH, RIM_T, RIM_W, 0.08)
            seam_wrinkles(co, d, front, 0.010, 12.0, RIM_W, 0.07, 4.0)
        set_co(mesh, co)
        shade_smooth(mesh)
    elif kind == "ribs":
        mesh = glyph_mesh(scene, contours, bevel, voxel=0.0045)
        co, nr = get_co(mesh)
        d = signed_dist(co[:, :2], contours)
        if True:
            pillow(co, d, 0.15, 0.10)
            # ribs only push the front/back faces: the outline stays straight
            period = 1.0 / 13.0
            rib = 0.5 + 0.5 * np.cos(2 * math.pi * (co[:, 1] - 0.02) / period)
            rib = rib ** 0.6
            face = smooth(0.012, 0.05, d) * smooth(0.6, 0.9, np.abs(nr[:, 2]))
            co[:, 2] += np.sign(co[:, 2]) * (0.016 * rib - 0.008) * face
        set_co(mesh, co)
        shade_smooth(mesh)
    else:
        mesh = glyph_mesh(scene, contours, bevel)
        shade_smooth(mesh, 35)

    obj = link(scene, f"Letter_{L}", mesh)
    mats = {"vinyl": mat_vinyl, "foil": mat_foil, "jelly": mat_jelly, "brick": mat_brick,
            "ribs": mat_ribs, "fur": mat_fur_base}
    obj.data.materials.append(mats[kind](hexc))

    if kind == "vinyl":
        s = stitches(scene, mesh, contours, RIM_W * 0.5, 0.022, 0.012, (0.022, 0.006, 0.005), 0.0006, "Stitches")
        s.data.materials.append(mat_thread("FF6A3D", 1.0))
        extras.append(s)
    elif kind == "foil":
        s = crimp(scene, contours, RIM_W, RIM_T)
        s.data.materials.append(obj.data.materials[0])
        extras.append(s)
    elif kind == "jelly":
        b = bubbles(scene, contours, 170)
        b.data.materials.append(mat_bubble())
        extras.append(b)
    elif kind == "brick":
        r = 0.058
        pts = [(-0.26, y) for y in (0.125, 0.375, 0.625, 0.875)] + \
              [(0.26, y) for y in (0.125, 0.375, 0.625, 0.875)] + [(-0.045, 0.60), (0.045, 0.40)]
        s = studs(scene, pts, r, 0.045)
        s.data.materials.append(obj.data.materials[0])
        extras.append(s)
    elif kind == "fur":
        obj.modifiers.new("Fur", 'PARTICLE_SYSTEM')
        st = obj.particle_systems[0].settings
        st.type = 'HAIR'
        st.count = 9000
        st.emit_from = 'FACE'
        # advanced velocity: normal + a little random and a downward lean -> shaggy, not felt.
        # random/align add length on top of hair_length (they are not normalised), keep them small.
        st.use_advanced_hair = True
        st.normal_factor = 1.0
        st.factor_random = 0.010
        st.object_align_factor = (0.0, -0.010, 0.0)
        st.hair_length = 0.055
        vg = obj.vertex_groups.new(name="density")
        for v in mesh.vertices:     # thin fur on the walls keeps the counter and outline readable
            vg.add([v.index], 1.0 if abs(v.normal.z) > 0.5 else 0.3, 'REPLACE')
        obj.particle_systems[0].vertex_group_density = "density"
        st.child_type = 'INTERPOLATED'
        st.child_percent = 6
        st.rendered_child_count = 40
        st.child_radius = 0.02
        st.clump_factor = 0.45
        st.clump_shape = 0.1
        st.roughness_1 = 0.012
        st.roughness_1_size = 1.0
        st.roughness_endpoint = 0.025
        st.roughness_end_shape = 1.5
        st.roughness_2 = 0.02
        st.roughness_2_size = 1.0
        st.child_length = 1.0
        st.child_length_threshold = 0.35
        st.root_radius = 1.0
        st.tip_radius = 0.1
        st.radius_scale = 0.0013
        st.render_step = 5
        st.display_step = 2
        st.material = 2
        obj.data.materials.append(mat_hair(hexc))

    for e in extras:
        e.parent = obj
    turn = TURN_OVR if TURN_OVR is not None else cfg["turn"]
    tilt = TILT_OVR if TILT_OVR is not None else cfg["tilt"]
    obj.location = (0, 0, -0.5 * math.cos(math.radians(tilt)))
    obj.rotation_euler = (math.radians(90 + tilt), math.radians(cfg["roll"]), math.radians(turn))
    return obj


# ---------------------------------------------------------------- camera, lights, world
def stage(scene):
    cam_data = bpy.data.cameras.new("Cam")
    cam_data.lens = 135
    cam = link(scene, "Cam", cam_data)
    dist, tilt = 6.2, 6.0
    cam.location = (0.0, -dist * math.cos(math.radians(tilt)), dist * math.sin(math.radians(tilt)))
    cam.rotation_euler = (math.radians(90 - tilt), 0, 0)
    scene.camera = cam

    def area(name, loc, size, power, color=(1, 1, 1)):
        ld = bpy.data.lights.new(name, 'AREA')
        ld.shape = 'RECTANGLE'
        ld.size, ld.size_y = size
        ld.energy = power
        ld.color = color
        o = link(scene, name, ld)
        o.location = loc
        o.rotation_euler = (Vector((0, 0, 0)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()

    area("Key", (-2.4, -3.2, 2.6), (1.0, 1.6), 300, (1.0, 0.97, 0.93))
    area("Fill", (3.0, -3.4, 0.4), (2.0, 2.6), 55, (0.93, 0.95, 1.0))
    area("Top", (0.3, -1.0, 3.6), (3.0, 0.6), 90)
    area("RimR", (2.4, 2.4, 1.2), (0.8, 3.0), 300)
    area("RimL", (-2.6, 2.2, 0.4), (0.8, 2.6), 220)

    world = bpy.data.worlds.new("Studio")
    world.use_nodes = True
    N, Lk = world.node_tree.nodes, world.node_tree.links
    bg = N['Background']
    tc = N.new('ShaderNodeTexCoord')
    sep = N.new('ShaderNodeSeparateXYZ')
    Lk.new(tc.outputs['Generated'], sep.inputs[0])
    ramp = N.new('ShaderNodeValToRGB')            # dark floor, bright ceiling, a soft band
    e = ramp.color_ramp.elements
    e[0].position, e[0].color = 0.0, (0.03, 0.03, 0.035, 1)
    e[1].position, e[1].color = 1.0, (0.7, 0.7, 0.75, 1)
    b0 = e.new(0.42)
    b0.color = (0.2, 0.2, 0.22, 1)
    b = e.new(0.58)
    b.color = (1.0, 1.0, 1.02, 1)
    b2 = e.new(0.74)
    b2.color = (0.45, 0.45, 0.48, 1)
    zr = N.new('ShaderNodeMapRange')
    Lk.new(sep.outputs['Z'], zr.inputs['Value'])
    zr.inputs['From Min'].default_value, zr.inputs['From Max'].default_value = -1, 1
    Lk.new(zr.outputs[0], ramp.inputs[0])
    # reflections see a brighter studio than diffuse light does (foil, chrome-ish highlights)
    lp = N.new('ShaderNodeLightPath')
    boost = N.new('ShaderNodeMix')
    boost.data_type = 'RGBA'
    boost.blend_type = 'MULTIPLY'
    Lk.new(lp.outputs['Is Glossy Ray'], boost.inputs['Factor'])
    Lk.new(ramp.outputs[0], boost.inputs['A'])
    boost.inputs['B'].default_value = (4.0, 4.0, 4.0, 1)
    Lk.new(boost.outputs['Result'], bg.inputs['Color'])
    bg.inputs['Strength'].default_value = 0.35
    scene.world = world


def render_settings(scene, res, samples):
    scene.render.engine = 'CYCLES'
    cy = scene.cycles
    prefs = bpy.context.preferences.addons['cycles'].preferences
    for dev_type in ('OPTIX', 'CUDA'):
        try:
            prefs.compute_device_type = dev_type
            prefs.get_devices()
            gpus = [d for d in prefs.devices if d.type == dev_type]
            if gpus:
                for d in prefs.devices:
                    d.use = d.type == dev_type
                cy.device = 'GPU'
                print("Using", dev_type, [d.name for d in gpus])
                break
        except Exception as ex:
            print("GPU setup failed for", dev_type, ex)
    cy.samples = samples
    cy.use_adaptive_sampling = True
    cy.use_denoising = True
    cy.max_bounces = 16
    cy.transmission_bounces = 16
    cy.transparent_max_bounces = 16
    cy.volume_bounces = 2
    cy.caustics_reflective = False
    cy.caustics_refractive = False
    scene.render.film_transparent = True
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.look = 'None'
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.render.image_settings.color_depth = '8'


# ---------------------------------------------------------------- composite row on black
def composite(paths, out_path, gap_frac=0.015, margin_frac=0.06):
    imgs = []
    for p in paths:
        im = bpy.data.images.load(p)
        w, h = im.size
        px = np.empty(w * h * 4, np.float32)
        im.pixels.foreach_get(px)
        px = px.reshape(h, w, 4)
        cols = np.where(px[:, :, 3].max(axis=0) > 0.03)[0]
        imgs.append(px[:, cols.min():cols.max() + 1])
    h = imgs[0].shape[0]
    gap = int(h * gap_frac)
    row = np.concatenate(sum(([im, np.zeros((h, gap, 4), np.float32)] for im in imgs), [])[:-1], axis=1)
    rows = np.where(row[:, :, 3].max(axis=1) > 0.03)[0]
    m = int(h * margin_frac)
    y0, y1 = max(0, rows.min() - m), min(h, rows.max() + 1 + m)
    row = row[y0:y1]
    W = row.shape[1] + 2 * m
    canvas = np.zeros((row.shape[0], W, 4), np.float32)
    canvas[:, :, 3] = 1
    a = row[:, :, 3:4]
    canvas[:, m:m + row.shape[1], :3] = row[:, :, :3] * a
    out = bpy.data.images.new("comp", W, row.shape[0], alpha=True)
    out.pixels.foreach_set(canvas.ravel())
    out.filepath_raw = out_path
    out.file_format = 'PNG'
    out.save()
    print("COMPOSITE", out_path, W, row.shape[0])


# ---------------------------------------------------------------- main
def main():
    out_dir = PREVIEW_DIR if PREVIEW else RENDER_DIR
    os.makedirs(out_dir, exist_ok=True)
    if "--composite-only" not in argv:
        for L in WHICH:
            scene = reset()
            build_letter(scene, L)
            stage(scene)
            render_settings(scene, RES, SAMPLES)
            scene.render.filepath = os.path.join(out_dir, f"{L}{SUFFIX}.png")
            if SAVE_BLEND:
                bpy.ops.wm.save_as_mainfile(filepath=os.path.join(HERE, f"letter_{L}.blend"))
            t0 = time.time()
            bpy.ops.render.render(write_still=True)
            print(f"RENDER_TIME {L} {time.time() - t0:.1f}s -> {scene.render.filepath}")
    reset()
    paths = [os.path.join(out_dir, f"{L}{SUFFIX}.png") for L in "ARSCNY"]
    paths = [p for p in paths if os.path.exists(p)]
    if paths:
        name = f"preview_strip{SUFFIX}.png" if PREVIEW else "arscny-3d.png"
        composite(paths, os.path.join(out_dir if PREVIEW else HERE, name))


main()
