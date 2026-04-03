import os
import io
import uuid
import base64
import json
import re
import numpy as np
import trimesh
import pyrender
import cv2

from PIL import Image
from flask import Flask, render_template, request, jsonify, send_from_directory
from werkzeug.utils import secure_filename
from google import genai
from google.genai import types
from dotenv import load_dotenv

load_dotenv()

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


# ---------- Gemini Segmentation ----------

GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")

@app.route("/api/segment", methods=["POST"])
def api_segment():
    data = request.json or {}
    image_b64  = data.get("image_base64", "")
    click_x    = float(data.get("click_x", 0))
    click_y    = float(data.get("click_y", 0))
    img_width  = float(data.get("image_width", 1))
    img_height = float(data.get("image_height", 1))

    if not image_b64:
        return jsonify({"error": "No image provided"}), 400

    if "," in image_b64:
        image_b64 = image_b64.split(",", 1)[1]

    image_bytes = base64.b64decode(image_b64)

    nparr = np.frombuffer(image_bytes, np.uint8)
    img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
    if img is None:
        return jsonify({"error": "Failed to decode image"}), 400

    h, w = img.shape[:2]
    px = int(round(click_x))
    py = int(round(click_y))
    px = max(0, min(px, w - 1))
    py = max(0, min(py, h - 1))

    pixel = img[py, px]
    if all(int(c) > 240 for c in pixel):
        return jsonify({"part_name": "background", "polygon": []})

    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    best_contour = None

    for low, high, dilate_iter in [(60, 180, 1), (40, 120, 1), (25, 80, 2), (15, 50, 2)]:
        edges = cv2.Canny(gray, low, high)
        kernel = np.ones((3, 3), np.uint8)
        edges = cv2.dilate(edges, kernel, iterations=dilate_iter)
        regions = cv2.bitwise_not(edges)
        ff_mask = np.zeros((h + 2, w + 2), np.uint8)
        cv2.floodFill(regions, ff_mask, (px, py), 128,
                      flags=cv2.FLOODFILL_MASK_ONLY)
        filled = ff_mask[1:-1, 1:-1]
        area = np.sum(filled > 0)
        if 0.003 * (h * w) < area < 0.45 * (h * w):
            k_clean = np.ones((5, 5), np.uint8)
            filled_clean = cv2.morphologyEx(filled, cv2.MORPH_CLOSE, k_clean)
            filled_clean = cv2.morphologyEx(filled_clean, cv2.MORPH_OPEN,
                                            np.ones((3, 3), np.uint8))
            contours, _ = cv2.findContours(filled_clean, cv2.RETR_EXTERNAL,
                                           cv2.CHAIN_APPROX_SIMPLE)
            if contours:
                best_contour = max(contours, key=cv2.contourArea)
                break

    if best_contour is None:
        lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
        ff_mask2 = np.zeros((h + 2, w + 2), np.uint8)
        cv2.floodFill(lab, ff_mask2, (px, py), 255,
                      loDiff=(20, 20, 20), upDiff=(20, 20, 20),
                      flags=cv2.FLOODFILL_MASK_ONLY | cv2.FLOODFILL_FIXED_RANGE)
        filled2 = ff_mask2[1:-1, 1:-1]
        k_clean = np.ones((5, 5), np.uint8)
        filled2 = cv2.morphologyEx(filled2, cv2.MORPH_CLOSE, k_clean)
        filled2 = cv2.morphologyEx(filled2, cv2.MORPH_OPEN,
                                   np.ones((3, 3), np.uint8))
        contours2, _ = cv2.findContours(filled2, cv2.RETR_EXTERNAL,
                                        cv2.CHAIN_APPROX_SIMPLE)
        if contours2:
            best_contour = max(contours2, key=cv2.contourArea)

    if best_contour is None:
        return jsonify({"part_name": "unknown", "polygon": []})

    perimeter = cv2.arcLength(best_contour, True)
    epsilon = 0.003 * perimeter
    approx = cv2.approxPolyDP(best_contour, epsilon, True)

    polygon = []
    for pt in approx:
        x_pt, y_pt = pt[0]
        norm_x = round((x_pt / w) * 1000)
        norm_y = round((y_pt / h) * 1000)
        polygon.append([norm_y, norm_x])

    if len(polygon) < 3:
        return jsonify({"part_name": "unknown", "polygon": []})

    part_name = "selected part"
    if GEMINI_API_KEY:
        norm_cx = round((px / w) * 1000)
        norm_cy = round((py / h) * 1000)
        name_prompt = (
            "This image shows a rendered 3D model (coin, jewelry, or sculpture).\n"
            f"The user clicked at point x={norm_cx}, y={norm_cy} (0-1000 scale, 0,0=top-left).\n"
            "What specific part/feature of the model is at that exact point?\n"
            "Reply with ONLY the part name (1-3 words), nothing else.\n"
            "Examples: left eye, right fang, outer border, star emblem, nose, forehead, mane, etc."
        )
        try:
            client = genai.Client(api_key=GEMINI_API_KEY)
            response = client.models.generate_content(
                model="gemini-2.0-flash",
                contents=[
                    types.Part.from_bytes(data=image_bytes, mime_type="image/png"),
                    name_prompt,
                ],
            )
            name = response.text.strip().strip('"').strip("'").lower()
            if name and len(name) < 40:
                part_name = name
        except Exception as e:
            print(f"[SEGMENT] Naming error (non-fatal): {e}")

    return jsonify({"part_name": part_name, "polygon": polygon})


# ---------- AI Region Editing (Single Image) ----------

@app.route("/api/edit-region", methods=["POST"])
def api_edit_region():
    """
    Receive ONE image (original with drawn outline) + target color.
    Ask Gemini to count objects inside the outline and recolor only those.
    """
    data = request.json or {}
    image_b64     = data.get("image_base64", "")
    target_hex    = data.get("target_color_hex", "")
    target_name   = data.get("target_color_name", target_hex)
    outline_color = data.get("outline_color", "#ff0000")

    if not image_b64 or not target_hex:
        return jsonify({"error": "Missing required fields"}), 400

    if not GEMINI_API_KEY:
        return jsonify({"error": "GEMINI_API_KEY not configured"}), 500

    # Strip data-URL prefix
    if "," in image_b64:
        image_b64 = image_b64.split(",", 1)[1]

    image_bytes = base64.b64decode(image_b64)

    edit_prompt = (
        f"Look at this image carefully. There is a hand-drawn outline/circle "
        f"drawn in {outline_color} color on the image.\n\n"
        "STEP 1 — IDENTIFY: Look at the specific object or design pattern located "
        "INSIDE the drawn outline. Understand its shape, texture, and characteristics.\n\n"
        f"STEP 2 — RECOLOR ALL SIMILAR DESIGNS: Find ALL objects or patterns in the ENTIRE image "
        f"that match the design of the one inside the outline. Change the color of ALL these "
        f"matching elements to {target_name} (hex: {target_hex}). Don't just apply it to the one inside the outline; apply it to EVERY similar element across the whole image.\n\n"
        "STEP 3 — CLEAN UP: Remove the drawn outline from the output image. "
        "The outline was only a marker to show you which element to target and should not appear in the result.\n\n"
        "RULES:\n"
        "- Keep all shading, highlights, shadows, reflections, and surface texture for the recolored elements.\n"
        "- Only shift the base color/hue to the target color.\n"
        "- Leave elements that are NOT similar to the outlined one EXACTLY the same.\n"
        "- Do NOT add any text, watermarks, labels, or borders.\n"
        "- Maintain original resolution, aspect ratio, and composition.\n"
        "- The result must look photorealistic and professional."
    )

    try:
        client = genai.Client(api_key=GEMINI_API_KEY)

        response = client.models.generate_content(
            model="gemini-3.1-flash-image-preview",
            contents=[
                types.Part.from_bytes(data=image_bytes, mime_type="image/png"),
                edit_prompt,
            ],
            config=types.GenerateContentConfig(
                response_modalities=["TEXT", "IMAGE"],
            ),
        )

        edited_image_b64 = None
        if response.candidates:
            for part in response.candidates[0].content.parts:
                if part.inline_data and part.inline_data.mime_type.startswith("image/"):
                    img_bytes = part.inline_data.data
                    edited_image_b64 = base64.b64encode(img_bytes).decode()
                    break

        if edited_image_b64:
            return jsonify({
                "edited_image": f"data:image/png;base64,{edited_image_b64}"
            })
        else:
            text_response = ""
            if response.candidates:
                for part in response.candidates[0].content.parts:
                    if part.text:
                        text_response += part.text
            return jsonify({
                "error": f"AI did not return an edited image. Response: {text_response[:300]}"
            }), 500

    except Exception as e:
        print(f"[EDIT-REGION] Error: {e}")
        return jsonify({"error": str(e)}), 500


if __name__ == "__main__":
    app.run(debug=True, port=5000)
