"""
Generate 4 photorealistic 3D diamond images using trimesh + pyrender.
Multi-pass rendering with rainbow fire, sparkle, and glass effects.
"""

import os, math
import numpy as np
import trimesh, pyrender
from PIL import Image, ImageDraw, ImageFilter, ImageEnhance

OUTPUT_DIR = os.path.join(os.path.dirname(__file__), "static", "diamonds")
os.makedirs(OUTPUT_DIR, exist_ok=True)
SIZE = 1024


def make_brilliant(radius=1.0, n=32):
    crown_h = 0.35 * radius
    pav_d = 0.75 * radius
    girdle_r = radius
    table_r = 0.55 * radius
    """Round brilliant with many facets."""
    v, f = [], []
    v.append([0, -pav_d, 0])  # culet
    gs = len(v)
    for i in range(n):
        a = 2*math.pi*i/n
        v.append([girdle_r*math.cos(a), 0, girdle_r*math.sin(a)])
    # Crown mid ring
    cms = len(v)
    cr = girdle_r*0.78
    for i in range(n):
        a = 2*math.pi*(i+0.5)/n
        v.append([cr*math.cos(a), crown_h*0.5, cr*math.sin(a)])
    # Table ring
    ts = len(v)
    tr = girdle_r*table_r
    for i in range(n):
        a = 2*math.pi*i/n
        v.append([tr*math.cos(a), crown_h, tr*math.sin(a)])
    tc = len(v)
    v.append([0, crown_h+0.005, 0])
    # Pavilion
    for i in range(n):
        f.append([0, gs+(i+1)%n, gs+i])
    # Crown: girdle->mid
    for i in range(n):
        f.append([gs+i, gs+(i+1)%n, cms+i])
        f.append([gs+(i+1)%n, cms+(i+1)%n, cms+i])
    # Crown: mid->table
    for i in range(n):
        f.append([cms+i, cms+(i+1)%n, ts+i])
        f.append([cms+(i+1)%n, ts+(i+1)%n, ts+i])
    # Table
    for i in range(n):
        f.append([tc, ts+i, ts+(i+1)%n])
    m = trimesh.Trimesh(np.array(v), np.array(f))
    m.fix_normals()
    return m


def make_princess(s=1.0, ch=0.3, pd=0.7, tr=0.6):
    """Princess (square) cut."""
    v = [[0,-pd,0]]
    c = [[-s,0,-s],[s,0,-s],[s,0,s],[-s,0,s]]
    v.extend(c)
    sm = s*1.02
    v.extend([[0,0,-sm],[sm,0,0],[0,0,sm],[-sm,0,0]])
    ts = s*tr
    v.extend([[-ts,ch,-ts],[ts,ch,-ts],[ts,ch,ts],[-ts,ch,ts]])
    v.append([0,ch+0.01,0])
    f = [[0,1,5],[0,5,2],[0,2,6],[0,6,3],[0,3,7],[0,7,4],[0,4,8],[0,8,1],
         [1,5,9],[5,10,9],[5,2,10],[2,6,10],[6,11,10],[6,3,11],
         [3,7,11],[7,12,11],[7,4,12],[4,8,12],[8,9,12],[8,1,9],
         [13,9,10],[13,10,11],[13,11,12],[13,12,9]]
    m = trimesh.Trimesh(np.array(v,dtype=float), np.array(f))
    m.fix_normals()
    return m


def make_oval(rx=1.0, rz=0.65, ch=0.3, pd=0.7, tr=0.55, n=32):
    """Oval cut."""
    v, f = [[0,-pd,0]], []
    gs = 1
    for i in range(n):
        a = 2*math.pi*i/n
        v.append([rx*math.cos(a), 0, rz*math.sin(a)])
    tts = gs+n
    for i in range(n):
        a = 2*math.pi*i/n
        v.append([rx*tr*math.cos(a), ch, rz*tr*math.sin(a)])
    tc = tts+n
    v.append([0, ch+0.01, 0])
    for i in range(n):
        f.append([0, gs+(i+1)%n, gs+i])
        f.append([gs+i, gs+(i+1)%n, tts+i])
        f.append([gs+(i+1)%n, tts+(i+1)%n, tts+i])
        f.append([tc, tts+i, tts+(i+1)%n])
    m = trimesh.Trimesh(np.array(v,dtype=float), np.array(f))
    m.fix_normals()
    return m


def make_heart(ch=0.3, pd=0.7, tr=0.5, n=48):
    """Heart shape."""
    v, f = [[0,-pd,0]], []
    sc = 0.065
    gs = 1
    for i in range(n):
        t = 2*math.pi*i/n
        x = 16*math.sin(t)**3
        z = 13*math.cos(t)-5*math.cos(2*t)-2*math.cos(3*t)-math.cos(4*t)
        v.append([x*sc, 0, z*sc])
    tts = gs+n
    for i in range(n):
        t = 2*math.pi*i/n
        x = 16*math.sin(t)**3
        z = 13*math.cos(t)-5*math.cos(2*t)-2*math.cos(3*t)-math.cos(4*t)
        v.append([x*sc*tr, ch, z*sc*tr])
    tc = tts+n
    v.append([0, ch+0.01, 0])
    for i in range(n):
        f.append([0, gs+(i+1)%n, gs+i])
        f.append([gs+i, gs+(i+1)%n, tts+i])
        f.append([gs+(i+1)%n, tts+(i+1)%n, tts+i])
        f.append([tc, tts+i, tts+(i+1)%n])
    m = trimesh.Trimesh(np.array(v,dtype=float), np.array(f))
    m.fix_normals()
    return m


def cam_pose(ang, pitch, center, dist):
    ar, pr = np.radians(ang), np.radians(pitch)
    pos = np.array([
        dist*np.cos(pr)*np.sin(ar)+center[0],
        dist*np.sin(pr)+center[1],
        dist*np.cos(pr)*np.cos(ar)+center[2]])
    z = pos-center; z /= np.linalg.norm(z)
    up = np.array([0,1,0])
    x = np.cross(up,z)
    if np.linalg.norm(x)<1e-6: up=np.array([0,0,1]); x=np.cross(up,z)
    x /= np.linalg.norm(x)
    y = np.cross(z,x)
    p = np.eye(4); p[:3,0]=x; p[:3,1]=y; p[:3,2]=z; p[:3,3]=pos
    return p


def render_pass(mesh, mat, ang=35, pitch=25, res=1024, lights=None):
    """Single render pass returning RGBA PIL Image."""
    m = mesh.copy()
    m.apply_translation(-m.bounding_box.centroid)
    pm = pyrender.Mesh.from_trimesh(m, material=mat, smooth=True)
    scene = pyrender.Scene(bg_color=[0,0,0,0], ambient_light=[0.15,0.15,0.18])
    scene.add(pm)
    yfov = np.pi/5.0
    cam = pyrender.PerspectiveCamera(yfov=yfov)
    bb = m.bounds
    c = (bb[0]+bb[1])/2.0
    r = np.linalg.norm(bb[1]-bb[0])/2.0
    d = (r*1.6)/np.sin(yfov/2.0)
    pose = cam_pose(ang, pitch, c, d)
    scene.add(cam, pose=pose)
    if lights is None:
        lights = [
            ([1,1,1], 20.0, pose),
            ([1,1,1], 10.0, None),
            ([1,1,1], 6.0, None),
        ]
    for col, intensity, lp in lights:
        lt = pyrender.DirectionalLight(color=col, intensity=intensity)
        if lp is None:
            lp2 = pose.copy()
            lp2[:3,3] += (np.random.rand(3)-0.5)*d*0.4
            scene.add(lt, pose=lp2)
        else:
            scene.add(lt, pose=lp)
    sc = 2
    ren = pyrender.OffscreenRenderer(res*sc, res*sc)
    col, _ = ren.render(scene, flags=pyrender.constants.RenderFlags.RGBA)
    ren.delete()
    img = Image.fromarray(col, "RGBA")
    return img.resize((res, res), Image.Resampling.LANCZOS)


def add_rainbow_fire(base_img, mesh, ang, pitch, res):
    """Render colored light passes and blend for spectral fire."""
    fire_colors = [
        ([1.0, 0.3, 0.2], 0.12),   # red
        ([1.0, 0.7, 0.1], 0.10),   # orange/yellow
        ([0.2, 0.5, 1.0], 0.12),   # blue
        ([0.6, 0.2, 1.0], 0.08),   # violet
        ([0.1, 1.0, 0.4], 0.08),   # green
    ]
    result = base_img.copy().convert("RGBA")
    for color, opacity in fire_colors:
        mat = pyrender.MetallicRoughnessMaterial(
            baseColorFactor=[color[0], color[1], color[2], 0.7],
            metallicFactor=1.0, roughnessFactor=0.02)
        # Slightly different angle per color (chromatic dispersion)
        offset = (fire_colors.index((color, opacity)) - 2) * 1.5
        layer = render_pass(mesh, mat, ang+offset, pitch+offset*0.5, res)
        # Only keep bright areas (the "fire")
        arr = np.array(layer).astype(float)
        brightness = arr[:,:,:3].mean(axis=2)
        mask = np.clip((brightness - 80) / 175.0, 0, 1)
        arr[:,:,3] = (mask * 255 * opacity).astype(np.uint8)
        fire_layer = Image.fromarray(arr.astype(np.uint8), "RGBA")
        fire_layer = fire_layer.filter(ImageFilter.GaussianBlur(2))
        result = Image.alpha_composite(result, fire_layer)
    return result


def add_sparkles(img, count=25):
    """Add bright cross-shaped sparkles at random bright spots."""
    arr = np.array(img)
    brightness = arr[:,:,:3].astype(float).mean(axis=2)
    # Find bright spots
    bright_mask = brightness > 180
    ys, xs = np.where(bright_mask)
    if len(xs) < 5:
        return img
    result = img.copy().convert("RGBA")
    draw = ImageDraw.Draw(result)
    indices = np.random.choice(len(xs), min(count, len(xs)), replace=False)
    for idx in indices:
        cx, cy = int(xs[idx]), int(ys[idx])
        size = np.random.randint(8, 30)
        for i in range(size):
            alpha = max(0, 255 - int(255 * (i/size)**0.6))
            c = (255, 255, 255, alpha)
            for dx, dy in [(1,0),(0,1),(-1,0),(0,-1),(1,1),(-1,1),(1,-1),(-1,-1)]:
                px, py = cx+dx*i, cy+dy*i
                if 0 <= px < img.width and 0 <= py < img.height:
                    draw.point((px, py), fill=c)
    return result


def add_glow_and_caustics(img):
    """Add soft glow around the diamond and caustic patterns below."""
    result = img.copy().convert("RGBA")
    w, h = img.size
    # Bloom: blur bright areas and add back
    arr = np.array(img).astype(float)
    brightness = arr[:,:,:3].mean(axis=2)
    bloom_mask = np.clip((brightness - 120) / 135.0, 0, 1)
    bloom_layer = np.zeros_like(arr)
    for c in range(3):
        bloom_layer[:,:,c] = arr[:,:,c] * bloom_mask
    bloom_layer[:,:,3] = bloom_mask * 180
    bloom_img = Image.fromarray(bloom_layer.astype(np.uint8), "RGBA")
    bloom_img = bloom_img.filter(ImageFilter.GaussianBlur(20))
    result = Image.alpha_composite(result, bloom_img)
    # Subtle caustic glow beneath diamond
    caustic = Image.new("RGBA", (w, h), (0,0,0,0))
    cd = ImageDraw.Draw(caustic)
    cx, cy = w//2, int(h*0.72)
    for i in range(5):
        r = 60 + i*25
        alpha = max(0, 25 - i*5)
        colors = [(255,200,200,alpha),(200,200,255,alpha),(200,255,200,alpha)]
        cd.ellipse((cx-r-i*10, cy-r//3, cx+r+i*10, cy+r//3), fill=colors[i%3])
    caustic = caustic.filter(ImageFilter.GaussianBlur(25))
    result = Image.alpha_composite(result, caustic)
    return result


def generate_diamond(mesh, base_color, tint_color, ang, pitch, name):
    """Full pipeline: base render + fire + sparkle + glow."""
    print(f"  Rendering base pass...")
    # Base material: glass-like, semi-transparent
    mat = pyrender.MetallicRoughnessMaterial(
        baseColorFactor=base_color, metallicFactor=1.0, roughnessFactor=0.03)
    # Multi-light setup for more highlights
    pose = cam_pose(ang, pitch, np.zeros(3), 3.0)
    lights = [
        ([1.0, 1.0, 1.0], 22.0, pose),
    ]
    # Add several offset lights
    for i in range(5):
        lp = pose.copy()
        lp[:3,3] += np.array([
            math.cos(i*1.2)*2, math.sin(i*0.8)*1.5, math.cos(i*2.1)*2]) * 0.8
        intensity = 8.0 + i*2
        lights.append(([1,1,1], intensity, lp))

    base = render_pass(mesh, mat, ang, pitch, SIZE, lights)

    # Second pass with tint for depth
    print(f"  Rendering tint pass...")
    mat2 = pyrender.MetallicRoughnessMaterial(
        baseColorFactor=tint_color, metallicFactor=0.95, roughnessFactor=0.08)
    tint = render_pass(mesh, mat2, ang+3, pitch-2, SIZE)
    # Blend tint at low opacity
    tarr = np.array(tint).astype(float)
    tarr[:,:,3] = np.clip(tarr[:,:,3] * 0.3, 0, 255)
    tint_layer = Image.fromarray(tarr.astype(np.uint8), "RGBA")
    base = Image.alpha_composite(base, tint_layer)

    # Rainbow fire
    print(f"  Adding rainbow fire...")
    result = add_rainbow_fire(base, mesh, ang, pitch, SIZE)

    # Sparkles
    print(f"  Adding sparkles...")
    result = add_sparkles(result, count=30)

    # Glow + caustics
    print(f"  Adding glow and caustics...")
    result = add_glow_and_caustics(result)

    # Enhance contrast and sharpness
    result_rgb = result.convert("RGB")
    result_rgb = ImageEnhance.Contrast(result_rgb).enhance(1.25)
    result_rgb = ImageEnhance.Sharpness(result_rgb).enhance(1.3)

    # Composite onto dark background
    bg = Image.new("RGB", (SIZE, SIZE), (8, 8, 14))
    mask = result.split()[3]
    bg.paste(result_rgb, (0,0), mask)

    # Final bloom pass on composed image
    bg_arr = np.array(bg).astype(float)
    bright = bg_arr.mean(axis=2)
    bloom_m = np.clip((bright - 140)/115.0, 0, 1)
    bloom = np.zeros_like(bg_arr)
    for c in range(3):
        bloom[:,:,c] = bg_arr[:,:,c] * bloom_m * 0.4
    bloom_img = Image.fromarray(np.clip(bloom, 0, 255).astype(np.uint8))
    bloom_img = bloom_img.filter(ImageFilter.GaussianBlur(12))
    # Additive blend
    final_arr = np.clip(bg_arr + np.array(bloom_img).astype(float), 0, 255)
    return Image.fromarray(final_arr.astype(np.uint8))


DIAMONDS = [
    {
        "id": "round_brilliant", "name": "Round Brilliant",
        "color": "Colorless (D-Grade)",
        "desc": "Classic 57-facet round brilliant cut with exceptional fire and brilliance",
        "mesh_fn": lambda: make_brilliant(n=32),
        "base_color": [0.92, 0.94, 1.0, 0.8],
        "tint_color": [0.85, 0.88, 1.0, 0.6],
        "angle": 35, "pitch": 28,
    },
    {
        "id": "princess_blue", "name": "Princess Cut",
        "color": "Fancy Blue",
        "desc": "Square princess cut with deep sapphire-blue hue and brilliant chevron faceting",
        "mesh_fn": make_princess,
        "base_color": [0.35, 0.55, 0.95, 0.85],
        "tint_color": [0.2, 0.4, 0.9, 0.6],
        "angle": 40, "pitch": 32,
    },
    {
        "id": "oval_pink", "name": "Oval Cut",
        "color": "Fancy Pink",
        "desc": "Elegant oval brilliant cut with delicate rose-pink body color",
        "mesh_fn": lambda: make_oval(n=32),
        "base_color": [0.95, 0.55, 0.7, 0.85],
        "tint_color": [0.9, 0.4, 0.6, 0.6],
        "angle": 30, "pitch": 24,
    },
    {
        "id": "heart_red", "name": "Heart Shape",
        "color": "Fancy Red",
        "desc": "Rare heart-shaped diamond with deep crimson-red body color",
        "mesh_fn": lambda: make_heart(n=48),
        "base_color": [0.92, 0.18, 0.25, 0.88],
        "tint_color": [0.85, 0.1, 0.15, 0.6],
        "angle": 0, "pitch": 35,
    },
]


def generate_all():
    for d in DIAMONDS:
        fn = f"{d['id']}.png"
        fp = os.path.join(OUTPUT_DIR, fn)
        print(f"\n=== Generating {d['name']} ===")
        mesh = d["mesh_fn"]()
        img = generate_diamond(mesh, d["base_color"], d["tint_color"],
                               d["angle"], d["pitch"], d["name"])
        img.save(fp, format="PNG")
        print(f"  Saved: {fp} ({os.path.getsize(fp)//1024}KB)")
    print(f"\nDone! Generated {len(DIAMONDS)} diamond images.")


if __name__ == "__main__":
    generate_all()
