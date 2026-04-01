import os
import io
import uuid
import base64
import numpy as np
import trimesh
import pyrender

from PIL import Image
from flask import Flask, render_template, request, jsonify, send_from_directory
from werkzeug.utils import secure_filename

app = Flask(__name__, static_folder="static", template_folder="templates")

IMAGES_DIR = os.path.join(os.path.dirname(__file__), "images")
UPLOAD_DIR = os.path.join(os.path.dirname(__file__), "uploads")
os.makedirs(UPLOAD_DIR, exist_ok=True)

ALLOWED_STL = {".stl"}
ALLOWED_IMG = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"}

# ---------- Material Library ----------
MATERIALS = {
    "Polished Gold": pyrender.MetallicRoughnessMaterial(
        baseColorFactor=[1.0, 0.85, 0.52, 1.0],
        metallicFactor=1.0, roughnessFactor=0.06,
    ),
    "Rose Gold": pyrender.MetallicRoughnessMaterial(
        baseColorFactor=[1.0, 0.72, 0.62, 1.0],
        metallicFactor=1.0, roughnessFactor=0.10,
    ),
    "Sterling Silver": pyrender.MetallicRoughnessMaterial(
        baseColorFactor=[0.98, 0.98, 1.0, 1.0],
        metallicFactor=1.0, roughnessFactor=0.30,
    ),
    "Matte Black": pyrender.MetallicRoughnessMaterial(
        baseColorFactor=[0.08, 0.08, 0.08, 1.0],
        metallicFactor=0.9, roughnessFactor=0.6,
    ),
    "Copper": pyrender.MetallicRoughnessMaterial(
        baseColorFactor=[0.95, 0.64, 0.37, 1.0],
        metallicFactor=1.0, roughnessFactor=0.15,
    ),
    "Default Gray": pyrender.MetallicRoughnessMaterial(
        baseColorFactor=[0.6, 0.6, 0.6, 1.0],
        metallicFactor=0.5, roughnessFactor=0.4,
    ),
}

# ---------- Helpers ----------

def get_camera_pose(angle_deg, pitch_deg, center, distance):
    angle_rad = np.radians(angle_deg)
    pitch_rad = np.radians(pitch_deg)
    x = distance * np.cos(pitch_rad) * np.sin(angle_rad) + center[0]
    y = distance * np.sin(pitch_rad) + center[1]
    z = distance * np.cos(pitch_rad) * np.cos(angle_rad) + center[2]
    position = np.array([x, y, z])
    target = center
    up = np.array([0, 1, 0])
    z_axis = position - target
    z_axis /= np.linalg.norm(z_axis)
    x_axis = np.cross(up, z_axis)
    if np.linalg.norm(x_axis) < 1e-6:
        up = np.array([0, 0, 1])
        x_axis = np.cross(up, z_axis)
    x_axis /= np.linalg.norm(x_axis)
    y_axis = np.cross(z_axis, x_axis)
    pose = np.eye(4)
    pose[:3, 0] = x_axis
    pose[:3, 1] = y_axis
    pose[:3, 2] = z_axis
    pose[:3, 3] = position
    return pose


def render_stl(stl_path, angle_deg=45, pitch_deg=30, material_name="Default Gray",
               resolution=1024):
    """Render an STL file and return a PIL Image."""
    mesh = trimesh.load(stl_path)
    mesh.apply_translation(-mesh.bounding_box.centroid)

    mat = MATERIALS.get(material_name, MATERIALS["Default Gray"])
    pyrender_mesh = pyrender.Mesh.from_trimesh(mesh, material=mat)

    scene = pyrender.Scene(
        bg_color=[0, 0, 0, 1],
        ambient_light=[0.55, 0.55, 0.6],
    )
    scene.add(pyrender_mesh)

    yfov = np.pi / 4.0
    camera = pyrender.PerspectiveCamera(yfov=yfov)

    bbox_min, bbox_max = mesh.bounds
    center = (bbox_min + bbox_max) / 2.0
    extents = bbox_max - bbox_min
    radius = np.linalg.norm(extents) / 2.0
    distance = (radius * 1.55) / np.sin(yfov / 2.0)

    pose = get_camera_pose(angle_deg, pitch_deg, center, distance)
    scene.add(camera, pose=pose)

    # Lighting rig
    key = pyrender.DirectionalLight(color=[1.0, 1.0, 1.0], intensity=15.0)
    fill = pyrender.DirectionalLight(color=[1.0, 1.0, 1.0], intensity=8.0)
    scene.add(key, pose=pose)
    fill_pose = pose.copy()
    fill_pose[:3, 3] += np.array([-1, 1, 0]) * 1.5
    scene.add(fill, pose=fill_pose)

    render_scale = 2
    renderer = pyrender.OffscreenRenderer(
        resolution * render_scale, resolution * render_scale
    )
    color, _ = renderer.render(scene)
    renderer.delete()

    img = Image.fromarray(color)
    img_hd = img.resize((resolution, resolution), Image.Resampling.LANCZOS)
    bg = Image.new("RGB", (resolution, resolution), (255, 255, 255))
    mask = img_hd.convert("L").point(lambda x: 255 if x > 2 else 0)
    bg.paste(img_hd, (0, 0), mask)
    return bg


# ---------- Routes ----------

@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/stl-files")
def list_stl_files():
    files = [
        f for f in os.listdir(IMAGES_DIR)
        if os.path.splitext(f)[1].lower() in ALLOWED_STL
    ]
    return jsonify(files)


@app.route("/api/materials")
def list_materials():
    return jsonify(list(MATERIALS.keys()))


@app.route("/api/render", methods=["POST"])
def api_render():
    data = request.json or {}
    stl_file = data.get("stl_file", "")
    angle = float(data.get("angle", 45))
    pitch = float(data.get("pitch", 30))
    material = data.get("material", "Default Gray")
    resolution = int(data.get("resolution", 1024))

    # Validate against actual directory listing (secure_filename mangles spaces)
    available = [f for f in os.listdir(IMAGES_DIR) if os.path.splitext(f)[1].lower() in ALLOWED_STL]
    if stl_file not in available:
        return jsonify({"error": "STL file not found"}), 404
    stl_path = os.path.join(IMAGES_DIR, stl_file)
    if not os.path.isfile(stl_path):
        return jsonify({"error": "STL file not found"}), 404

    try:
        img = render_stl(stl_path, angle, pitch, material, resolution)
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        b64 = base64.b64encode(buf.getvalue()).decode()
        return jsonify({"image": f"data:image/png;base64,{b64}"})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/api/upload", methods=["POST"])
def upload_image():
    if "file" not in request.files:
        return jsonify({"error": "No file provided"}), 400
    f = request.files["file"]
    ext = os.path.splitext(f.filename)[1].lower()
    if ext not in ALLOWED_IMG:
        return jsonify({"error": "Invalid file type"}), 400
    fname = f"{uuid.uuid4().hex}{ext}"
    fpath = os.path.join(UPLOAD_DIR, fname)
    f.save(fpath)
    return jsonify({"url": f"/uploads/{fname}", "name": f.filename})


@app.route("/uploads/<path:filename>")
def serve_upload(filename):
    return send_from_directory(UPLOAD_DIR, filename)


# Preset views
PRESET_VIEWS = {
    "front":       {"angle": 0,   "pitch": 0},
    "back":        {"angle": 180, "pitch": 0},
    "left":        {"angle": 90,  "pitch": 0},
    "right":       {"angle": 270, "pitch": 0},
    "top":         {"angle": 0,   "pitch": 90},
    "perspective":  {"angle": 45,  "pitch": 30},
}

@app.route("/api/presets")
def list_presets():
    return jsonify(PRESET_VIEWS)


if __name__ == "__main__":
    app.run(debug=True, port=5000)
