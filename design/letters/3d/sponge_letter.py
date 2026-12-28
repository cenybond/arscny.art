"""Photoreal cellulose-sponge letter, rendered headless with Cycles.

Usage:
  blender.exe -b --factory-startup -P sponge_letter.py -- --letter A [--preview]

Change LETTER (or pass --letter) to make another glyph. Final render writes
../<LETTER>-3d.png and saves letter_<LETTER>.blend next to this script.

Geometry stays a clean extruded block with a small even bevel (silhouette and
edges straight). Pores live in the shader (cavity colour + bump), so they dent
the faces without chewing edges, the counter or the side walls.
"""
import bpy, bmesh, sys, os, math, time, mathutils

# ---------------------------------------------------------------- settings
LETTER = "A"
# Letters in GLYPHS are hand-made blocky outlines (cap height 1.0); others use FONT.
FONT = r"C:\Windows\Fonts\ariblk.ttf"
GLYPHS = {
    # closed polygons: first = outer contour, rest = holes
    "A": [
        [(-0.42, 0.0), (-0.17, 0.0), (-0.116, 0.20), (0.116, 0.20), (0.17, 0.0),
         (0.42, 0.0), (0.15, 1.0), (-0.15, 1.0)],
        [(-0.075, 0.37), (0.075, 0.37), (0.012, 0.63), (-0.012, 0.63)],
    ],
}
BASE_HEX = "F2461A"          # warm orange-red
TURN_DEG = -24.0             # yaw: right side shows
EXTRUDE = 0.15               # half depth (total 0.3 for cap height 1.0)
BEVEL = 0.014                # small even bevel
# pore octaves: (cells per unit, radius base, radius random, strength, keep fraction)
PORES = [
    (230.0, 0.22, 0.32, 1.0, 1.0),    # many tiny
    (80.0, 0.20, 0.32, 1.0, 0.7),   # small
    (26.0, 0.15, 0.30, 1.0, 0.4),    # a few medium
]
FINAL_RES = (1300, 1500)
PREVIEW_RES = (520, 600)
FINAL_SAMPLES = 128
PREVIEW_SAMPLES = 24

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
PREVIEW = "--preview" in argv
if "--letter" in argv:
    LETTER = argv[argv.index("--letter") + 1]

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.dirname(HERE)


def srgb_to_lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


BASE = tuple(srgb_to_lin(int(BASE_HEX[i:i + 2], 16) / 255) for i in (0, 2, 4)) + (1.0,)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# ---------------------------------------------------------------- clean block geometry
if LETTER in GLYPHS:
    curve = bpy.data.curves.new("glyph", 'CURVE')
    curve.dimensions = '2D'
    curve.fill_mode = 'BOTH'
    for poly in GLYPHS[LETTER]:
        sp = curve.splines.new('POLY')
        sp.points.add(len(poly) - 1)
        for p, (x, y) in zip(sp.points, poly):
            p.co = (x, y, 0.0, 1.0)
        sp.use_cyclic_u = True
else:
    curve = bpy.data.curves.new("glyph", 'FONT')
    curve.body = LETTER
    curve.font = bpy.data.fonts.load(FONT)
    curve.size = 1.38
curve.extrude = EXTRUDE
curve.bevel_depth = BEVEL
curve.bevel_resolution = 3
curve.resolution_u = 24
tmp = bpy.data.objects.new("tmp", curve)
scene.collection.objects.link(tmp)
dg = bpy.context.evaluated_depsgraph_get()
mesh = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg))
bpy.data.objects.remove(tmp)

bm = bmesh.new()
bm.from_mesh(mesh)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
xs = [v.co.x for v in bm.verts]; ys = [v.co.y for v in bm.verts]
cx, cy0 = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
for v in bm.verts:
    v.co.x -= cx
    v.co.y -= cy0
for f in bm.faces:
    f.smooth = True
bm.to_mesh(mesh)
bm.free()
mesh.set_sharp_from_angle(angle=math.radians(35))   # flat faces, smooth bevels

obj = bpy.data.objects.new(f"Letter_{LETTER}", mesh)
scene.collection.objects.link(obj)
obj.rotation_euler = (math.radians(90), 0, math.radians(TURN_DEG))

# ---------------------------------------------------------------- sponge material
mat = bpy.data.materials.new("Sponge")
mat.use_nodes = True
M, ML = mat.node_tree.nodes, mat.node_tree.links
M.clear()
out = M.new('ShaderNodeOutputMaterial')
bsdf = M.new('ShaderNodeBsdfPrincipled')
ML.new(bsdf.outputs[0], out.inputs['Surface'])


def put(node, key, val):
    s = node.inputs[key]
    if isinstance(val, bpy.types.NodeSocket):
        ML.new(val, s)
    else:
        s.default_value = val


def mth(op, a, b=None, c=None):
    m = M.new('ShaderNodeMath'); m.operation = op
    put(m, 0, a)
    if b is not None: put(m, 1, b)
    if c is not None: put(m, 2, c)
    return m.outputs[0]


tc = M.new('ShaderNodeTexCoord')
co = tc.outputs['Object']
# slight domain warp: irregular, non-circular pores
wn = M.new('ShaderNodeTexNoise')
put(wn, 'Vector', co); put(wn, 'Scale', 25.0); put(wn, 'Detail', 2.0)
wv = M.new('ShaderNodeVectorMath'); wv.operation = 'MULTIPLY_ADD'
put(wv, 0, wn.outputs['Color']); put(wv, 1, (0.012, 0.012, 0.012)); put(wv, 2, co)
wco = wv.outputs[0]

pore = None
for i, (scale, rb, rr, strength, keep) in enumerate(PORES):
    vor = M.new('ShaderNodeTexVoronoi')
    off = M.new('ShaderNodeVectorMath'); off.operation = 'ADD'
    put(off, 0, wco); put(off, 1, (i * 3.7, i * 1.9, i * 5.3))
    put(vor, 'Vector', off.outputs[0]); put(vor, 'Scale', scale); put(vor, 'Randomness', 1.0)
    sep = M.new('ShaderNodeSeparateColor')
    ML.new(vor.outputs['Color'], sep.inputs[0])
    rnd, rnd2 = sep.outputs[0], sep.outputs[1]
    radius = mth('MULTIPLY_ADD', rnd, rr, rb)
    t = mth('DIVIDE', vor.outputs['Distance'], radius)
    mr = M.new('ShaderNodeMapRange'); mr.interpolation_type = 'SMOOTHSTEP'
    put(mr, 'Value', t); put(mr, 'From Min', 0.7); put(mr, 'From Max', 1.0)
    put(mr, 'To Min', 1.0); put(mr, 'To Max', 0.0)
    gate = mth('LESS_THAN', rnd2, keep)           # only a fraction of cells hold a pore
    m = mth('MULTIPLY', mr.outputs[0], mth('MULTIPLY', gate, strength))
    pore = m if pore is None else mth('MAXIMUM', pore, m)

# colour: base, darker and redder inside pores, faint dye mottling
ramp = M.new('ShaderNodeValToRGB')
ramp.color_ramp.elements[0].position = 0.25
ramp.color_ramp.elements[0].color = BASE
ramp.color_ramp.elements[1].position = 1.0
ramp.color_ramp.elements[1].color = (BASE[0] * 0.22, BASE[1] * 0.10, BASE[2] * 0.08, 1)
ML.new(pore, ramp.inputs[0])
mott = M.new('ShaderNodeTexNoise')
put(mott, 'Vector', co); put(mott, 'Scale', 7.0); put(mott, 'Detail', 3.0)
mix = M.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'
mix.inputs['Factor'].default_value = 0.12
ML.new(ramp.outputs[0], mix.inputs['A']); ML.new(mott.outputs['Color'], mix.inputs['B'])
ML.new(mix.outputs['Result'], bsdf.inputs['Base Color'])

# relief: pores dent the faces, fibrous micro grain on the walls between them
fine = M.new('ShaderNodeTexNoise')
put(fine, 'Vector', co); put(fine, 'Scale', 900.0); put(fine, 'Detail', 2.0)
height = mth('SUBTRACT', mth('MULTIPLY', fine.outputs['Fac'], 0.12), pore)
bump = M.new('ShaderNodeBump')
bump.inputs['Strength'].default_value = 1.0
bump.inputs['Distance'].default_value = 0.009
ML.new(height, bump.inputs['Height'])
ML.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
# cavity also kills specular/sheen inside pores
bsdf.inputs['Roughness'].default_value = 0.9
bsdf.inputs['Specular IOR Level'].default_value = 0.3
bsdf.inputs['Subsurface Weight'].default_value = 0.1
bsdf.inputs['Subsurface Radius'].default_value = (1.0, 0.3, 0.1)
bsdf.inputs['Subsurface Scale'].default_value = 0.01
bsdf.inputs['Sheen Weight'].default_value = 0.05
bsdf.inputs['Sheen Roughness'].default_value = 0.5
bsdf.inputs['Sheen Tint'].default_value = (1.0, 0.55, 0.35, 1.0)
obj.data.materials.append(mat)

# ---------------------------------------------------------------- camera & lights
cam_data = bpy.data.cameras.new("Cam")
cam_data.lens = 135                       # long lens: little perspective distortion
cam = bpy.data.objects.new("Cam", cam_data)
scene.collection.objects.link(cam)
CAM_DIST, CAM_TILT = 5.7, 9.0
cam.location = (0.0, -CAM_DIST * math.cos(math.radians(CAM_TILT)),
                CAM_DIST * math.sin(math.radians(CAM_TILT)))
cam.rotation_euler = (math.radians(90 - CAM_TILT), 0, 0)
scene.camera = cam


def area(name, loc, size, power, color=(1, 1, 1)):
    ld = bpy.data.lights.new(name, 'AREA')
    ld.shape = 'RECTANGLE'
    ld.size, ld.size_y = size
    ld.energy = power
    ld.color = color
    o = bpy.data.objects.new(name, ld)
    o.location = loc
    scene.collection.objects.link(o)
    d = mathutils.Vector((0, 0, 0)) - mathutils.Vector(loc)
    o.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    return o


# key high front-left: front bright, top brightest, right side in falloff
area("Key", (-2.6, -3.0, 3.4), (1.6, 1.6), 520, (1.0, 0.96, 0.9))
area("Fill", (3.2, -3.0, 0.2), (2.5, 2.5), 45, (0.9, 0.93, 1.0))
area("Rim", (2.4, 2.8, 1.6), (1.0, 3.0), 300)
area("RimL", (-2.6, 2.6, 0.6), (0.8, 2.5), 300)

world = bpy.data.worlds.new("World")
world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.04, 0.04, 0.045, 1)
scene.world = world

# ---------------------------------------------------------------- render settings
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
    except Exception as e:
        print("GPU setup failed for", dev_type, e)

cy.samples = PREVIEW_SAMPLES if PREVIEW else FINAL_SAMPLES
cy.use_denoising = True
cy.max_bounces = 8
scene.render.film_transparent = True
res = PREVIEW_RES if PREVIEW else FINAL_RES
scene.render.resolution_x, scene.render.resolution_y = res
scene.render.resolution_percentage = 100
scene.view_settings.view_transform = 'Standard'
scene.view_settings.look = 'None'
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGBA'
scene.render.image_settings.color_depth = '8'

if PREVIEW:
    scene.render.filepath = os.path.join(HERE, f"preview_{LETTER}.png")
else:
    scene.render.filepath = os.path.join(OUT_DIR, f"{LETTER}-3d.png")
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(HERE, f"letter_{LETTER}.blend"))

t0 = time.time()
bpy.ops.render.render(write_still=True)
print(f"RENDER_TIME {time.time() - t0:.1f}s -> {scene.render.filepath}")
