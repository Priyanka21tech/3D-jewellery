import os
import numpy as np
import trimesh
import pyrender
from PIL import Image
from sklearn.cluster import KMeans
from google import genai
import json
import cv2

# --- CONFIGURATION ---
CONFIG = {
    # "STL_PATH": "images/ring_ornament.stl",
    "STL_PATH": "images/ALLEL Sabertooth coin new teeth.stl",
    "OUTPUT_DIR": os.path.join("output", "ai_render"),
    "TARGET_RES": (1024, 1024),
    "RENDER_SCALE": 2, # 2x Supersampling (Clarity)
    "GEMINI_API_KEY": "AIzaSyAnxY1dtWsiqsGDWlhTKQSN_5_UkhswuZQ",
    "YFOV": np.pi / 4.0,
    "BACKGROUND_COLOR": [1.0, 1.0, 1.0, 1.0], 
}

os.makedirs(CONFIG["OUTPUT_DIR"], exist_ok=True)

# --- GEMINI CLIENT ---
client = genai.Client(api_key=CONFIG["GEMINI_API_KEY"])

# --- MATERIAL LIBRARY (Jewelry PBR) ---
MATERIALS = {
    "Polished Gold": pyrender.MetallicRoughnessMaterial(
        baseColorFactor=[1.0, 0.85, 0.52, 1.0], # Pale Yellow (Clearly Visible Jewelers Tone)
        metallicFactor=1.0, roughnessFactor=0.06
    ),
    "Rose Gold": pyrender.MetallicRoughnessMaterial(
        baseColorFactor=[1.0, 0.72, 0.62, 1.0], 
        metallicFactor=1.0, roughnessFactor=0.10
    ),
    "Sterling Silver": pyrender.MetallicRoughnessMaterial(
        baseColorFactor=[0.98, 0.98, 1.0, 1.0], # High-Clarity Silver
        metallicFactor=1.0, roughnessFactor=0.30
    ),
    "Diamond": pyrender.MetallicRoughnessMaterial(
        baseColorFactor=[0.95, 0.95, 1.0, 0.3], 
        metallicFactor=0.0, roughnessFactor=0.0, alphaMode='BLEND'
    ),
}

def intelligent_segmentation(mesh, max_segments=15):
    """Refined segmentation for two-tone gold/silver border separation."""
    components = mesh.split(only_watertight=False)
    final_parts = list(components)
    while len(final_parts) < max_segments:
        if not final_parts: break
        largest_idx = np.argmax([len(p.faces) for p in final_parts])
        largest_part = final_parts.pop(largest_idx)
        centroids = largest_part.triangles_center
        normals = largest_part.face_normals
        features = np.hstack([centroids, normals])
        features = (features - np.mean(features, axis=0)) / (np.std(features, axis=0) + 1e-6)
        kmeans = KMeans(n_clusters=2, random_state=42, n_init=5)
        labels = kmeans.fit_predict(features)
        for i in range(2):
            face_indices = np.where(labels == i)[0]
            if len(face_indices) > 0:
                final_parts.append(largest_part.submesh([face_indices], append=True))
        if len(final_parts) >= max_segments: break
    return final_parts

def get_auto_framing_params(mesh, yfov_rad):
    bbox_min, bbox_max = mesh.bounds
    center = (bbox_min + bbox_max) / 2.0
    extents = (bbox_max - bbox_min)
    radius = np.linalg.norm(extents) / 2.0
    distance = (radius * 1.55) / np.sin(yfov_rad / 2.0)
    return center, distance

def get_camera_pose(angle_deg, pitch_deg, center, distance):
    angle_rad, pitch_rad = np.radians(angle_deg), np.radians(pitch_deg)
    x = distance * np.cos(pitch_rad) * np.sin(angle_rad) + center[0]
    y = distance * np.sin(pitch_rad) + center[1]
    z = distance * np.cos(pitch_rad) * np.cos(angle_rad) + center[2]
    position, target, up = np.array([x, y, z]), center, np.array([0, 1, 0])
    z_axis = (position - target); z_axis /= np.linalg.norm(z_axis)
    x_axis = np.cross(up, z_axis)
    if np.linalg.norm(x_axis) < 1e-6: up = np.array([0, 0, 1]); x_axis = np.cross(up, z_axis)
    x_axis /= np.linalg.norm(x_axis); y_axis = np.cross(z_axis, x_axis)
    pose = np.eye(4); pose[:3, 0], pose[:3, 1], pose[:3, 2], pose[:3, 3] = x_axis, y_axis, z_axis, position
    return pose

def render_to_image(scene, renderer, pose):
    """Bright-Silver Restoration: High-Intensity Dual Headlamp + PIL White Background."""
    camera = pyrender.PerspectiveCamera(yfov=CONFIG["YFOV"])
    cam_node = scene.add(camera, pose=pose)
    
    # 1. DUAL HEADLAMP RIG (Maximum Frontal Visibility)
    key = pyrender.DirectionalLight(color=[1.0, 1.0, 1.0], intensity=15.0)
    fill = pyrender.DirectionalLight(color=[1.0, 1.0, 1.0], intensity=8.0)
    
    key_node = scene.add(key, pose=pose)
    # Fill light slightly offset from camera to catch edge detail
    fill_pose = pose.copy(); fill_pose[:3, 3] += np.array([-1, 1, 0]) * 1.5
    fill_node = scene.add(fill, pose=fill_pose)
    
    # 2. Render 
    color, _ = renderer.render(scene)
    
    # 3. MASKED PIL COMPOSITE (Fail-safe White Background)
    img = Image.fromarray(color)
    img_hd = img.resize(CONFIG["TARGET_RES"], Image.Resampling.LANCZOS)
    bg_hd = Image.new("RGB", CONFIG["TARGET_RES"], (255, 255, 255))
    
    # High-sensitivity mask to capture the bright silver object
    mask = img_hd.convert("L").point(lambda x: 255 if x > 2 else 0)
    bg_hd.paste(img_hd, (0, 0), mask)
    
    # Clean up
    scene.remove_node(cam_node)
    scene.remove_node(key_node)
    scene.remove_node(fill_node)
    
    return np.array(bg_hd)

def get_ai_material_plan(mesh, parts):
    """AI Vision: Identify 'Border vs Face' for Two-Tone (Gold + Silver) design."""
    print("AI Plan: Identifying Two-Tone Design...")
    preview_renderer = pyrender.OffscreenRenderer(512, 512)
    scene = pyrender.Scene(bg_color=[1, 1, 1, 1])
    temp_mat = pyrender.MetallicRoughnessMaterial(baseColorFactor=[0.5, 0.5, 0.5, 1.0], metallicFactor=0.8)
    for p in parts: scene.add(pyrender.Mesh.from_trimesh(p, material=temp_mat))
    center, distance = get_auto_framing_params(mesh, CONFIG["YFOV"])
    pose = get_camera_pose(45, 30, center, distance)
    scene.add(pyrender.PerspectiveCamera(yfov=CONFIG["YFOV"]), pose=pose)
    scene.add(pyrender.DirectionalLight(color=[1, 1, 1], intensity=10), pose=pose)
    preview_img_data, _ = preview_renderer.render(scene)
    preview_path = os.path.join(CONFIG["OUTPUT_DIR"], "ai_preview.png")
    Image.fromarray(preview_img_data).save(preview_path)
    preview_renderer.delete()

    prompt = (
        "Identify this Two-Tone Coin Design.\n"
        "1. Identify the Outer Ring/Border and the Star Stars/Studs. Assign 'Polished Gold'.\n"
        "2. Identify the Central Sabertooth Head and inner field. Assign 'Sterling Silver'.\n"
        f"Available Materials: {list(MATERIALS.keys())}\n"
        "Return JSON ONLY: {\"assignments\": {\"0\": \"MaterialName\", ...}}"
    )
    
    try:
        model = client.models.generate_content(model='gemini-2.0-flash', contents=[prompt, Image.open(preview_path)])
        text = model.text.strip()
        if "```json" in text: text = text.split("```json")[1].split("```")[0].strip()
        result = json.loads(text)
        print(f"AI Plan: Applying Two-Tone Materials.")
        return result
    except Exception as e:
        print(f"AI Plan Error: {e}"); return {"assignments": {}}

def generate_rotation_video(frames_dir, output_path, fps=8):
    frames = sorted([f for f in os.listdir(frames_dir) if f.endswith('.png')])
    if not frames: return
    sample = cv2.imread(os.path.join(frames_dir, frames[0]))
    video = cv2.VideoWriter(output_path, cv2.VideoWriter_fourcc(*'mp4v'), fps, (sample.shape[1], sample.shape[0]))
    for f in frames: video.write(cv2.imread(os.path.join(frames_dir, f)))
    video.release(); print(f"Video saved: {output_path}")

# --- MAIN EXECUTION ---
print(f"Loading {CONFIG['STL_PATH']}...")
main_mesh = trimesh.load(CONFIG["STL_PATH"])
main_mesh.apply_translation(-main_mesh.bounding_box.centroid)

# 1. Plan
parts = intelligent_segmentation(main_mesh, max_segments=15)
plan = get_ai_material_plan(main_mesh, parts)
assignments = plan.get("assignments", {})

# 2. TWO-TONE CATALOG (Bright Silver + Gold)
print("\n--- Rendering Two-Tone Catalog (Gold + Silver) ---")
render_res = (CONFIG["TARGET_RES"][0] * CONFIG["RENDER_SCALE"], CONFIG["TARGET_RES"][1] * CONFIG["RENDER_SCALE"])
renderer = pyrender.OffscreenRenderer(*render_res)

scene = pyrender.Scene(bg_color=[0, 0, 0, 1], ambient_light=[0.65, 0.65, 0.7])

for i, part in enumerate(parts):
    # Default to Silver for face if unassigned
    mat_name = assignments.get(str(i), "Sterling Silver")
    scene.add(pyrender.Mesh.from_trimesh(part, material=MATERIALS.get(mat_name, MATERIALS["Sterling Silver"])))

center, distance = get_auto_framing_params(main_mesh, CONFIG["YFOV"])
views = {"front": (0,0), "back": (180,0), "left": (90,0), "right": (270,0), "top": (0,90), "perspective": (45,30)}
for name, (a, p) in views.items():
    img = render_to_image(scene, renderer, get_camera_pose(a, p, center, distance))
    Image.fromarray(img).save(os.path.join(CONFIG["OUTPUT_DIR"], f"{name}.png"))

# 3. ROTATION (Gold + Silver Spin)
print("\n--- Generating Two-Tone 360° Rotation ---")
rot_dir = os.path.join(CONFIG["OUTPUT_DIR"], "rotation")
os.makedirs(rot_dir, exist_ok=True)
for i in range(24):
    img = render_to_image(scene, renderer, get_camera_pose((i/24.0)*360, 20, center, distance))
    Image.fromarray(img).save(os.path.join(rot_dir, f"frame_{i:02d}.png"))

generate_rotation_video(rot_dir, os.path.join(CONFIG["OUTPUT_DIR"], "spin_catalog.mp4"), fps=8)
renderer.delete()
print(f"Two-Tone Fidelity Complete. results in {CONFIG['OUTPUT_DIR']}")

