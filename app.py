import os
import time
import io
import subprocess
import shutil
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

UPLOAD_STL_DIR = os.path.join(os.path.dirname(__file__), "uploads_stl")
os.makedirs(UPLOAD_STL_DIR, exist_ok=True)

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
    # Preset STL files from images dir
    preset_files = [
        {"name": f, "source": "preset"}
        for f in os.listdir(IMAGES_DIR)
        if os.path.splitext(f)[1].lower() in ALLOWED_STL
    ]
    # User-uploaded STL files
    uploaded_files = [
        {"name": f, "source": "uploaded"}
        for f in os.listdir(UPLOAD_STL_DIR)
        if os.path.splitext(f)[1].lower() in ALLOWED_STL
    ]
    return jsonify(preset_files + uploaded_files)


@app.route("/api/materials")
def list_materials():
    return jsonify(list(MATERIALS.keys()))


@app.route("/stl-files/<path:filename>")
def serve_stl(filename):
    """Serve raw STL files so Three.js can load them in the browser."""
    # Check uploaded STLs first, then fall back to preset images dir
    uploaded_path = os.path.join(UPLOAD_STL_DIR, filename)
    if os.path.isfile(uploaded_path):
        return send_from_directory(UPLOAD_STL_DIR, filename)
    return send_from_directory(IMAGES_DIR, filename)


@app.route("/api/upload-stl", methods=["POST"])
def upload_stl():
    """Upload an STL file from the user's computer."""
    if "file" not in request.files:
        return jsonify({"error": "No file provided"}), 400
    f = request.files["file"]
    ext = os.path.splitext(f.filename)[1].lower()
    if ext not in ALLOWED_STL:
        return jsonify({"error": "Only .stl files are allowed"}), 400
    original_name = secure_filename(f.filename)
    if not original_name:
        original_name = f"{uuid.uuid4().hex}.stl"
    # Avoid overwriting: append uuid if file exists
    dest = os.path.join(UPLOAD_STL_DIR, original_name)
    if os.path.exists(dest):
        base, ext_ = os.path.splitext(original_name)
        original_name = f"{base}_{uuid.uuid4().hex[:6]}{ext_}"
        dest = os.path.join(UPLOAD_STL_DIR, original_name)
    f.save(dest)
    return jsonify({"name": original_name, "source": "uploaded"})


@app.route("/api/delete-stl", methods=["POST"])
def delete_stl():
    """Delete a user-uploaded STL file."""
    data = request.json or {}
    filename = data.get("name", "")
    if not filename:
        return jsonify({"error": "No filename provided"}), 400
    filepath = os.path.join(UPLOAD_STL_DIR, secure_filename(filename))
    if not os.path.isfile(filepath):
        return jsonify({"error": "File not found"}), 404
    os.remove(filepath)
    return jsonify({"deleted": True})


@app.route("/api/render", methods=["POST"])
def api_render():
    data = request.json or {}
    stl_file = data.get("stl_file", "")
    angle = float(data.get("angle", 45))
    pitch = float(data.get("pitch", 30))
    material = data.get("material", "Default Gray")
    resolution = int(data.get("resolution", 1024))

    # Check both preset and uploaded STL directories
    stl_path = os.path.join(IMAGES_DIR, stl_file)
    if not os.path.isfile(stl_path):
        stl_path = os.path.join(UPLOAD_STL_DIR, stl_file)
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
                model="gemini-3-pro-image-preview",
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

MAX_AI_IMAGE_DIM = 768  # Max dimension for images sent to Gemini API (balance speed vs quality)

def resize_image_bytes(image_bytes, max_dim=MAX_AI_IMAGE_DIM):
    """Resize image bytes to fit within max_dim, keeping aspect ratio. Returns (bytes, mime_type)."""
    img = Image.open(io.BytesIO(image_bytes))
    w, h = img.size
    if w <= max_dim and h <= max_dim:
        # Already small enough — just ensure JPEG for smaller payload
        buf = io.BytesIO()
        img_rgb = img.convert("RGB") if img.mode != "RGB" else img
        img_rgb.save(buf, format="JPEG", quality=85)
        return buf.getvalue(), "image/jpeg"
    scale = max_dim / max(w, h)
    new_w, new_h = int(w * scale), int(h * scale)
    img = img.resize((new_w, new_h), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    img_rgb = img.convert("RGB") if img.mode != "RGB" else img
    img_rgb.save(buf, format="JPEG", quality=85)
    print(f"[RESIZE] {w}x{h} -> {new_w}x{new_h}, {len(buf.getvalue())//1024}KB")
    return buf.getvalue(), "image/jpeg"


@app.route("/api/edit-region", methods=["POST"])
def api_edit_region():
    """
    Receive ONE image (original with drawn outline) + target color.
    Ask Gemini to recolor the outlined element and all identical ones.
    """
    t0 = time.time()
    data = request.json or {}
    image_b64     = data.get("image_base64", "")
    target_hex    = data.get("target_color_hex", "")
    target_name   = data.get("target_color_name", target_hex)
    outline_color = data.get("outline_color", "#ff0000")

    if not image_b64 or not target_hex:
        return jsonify({"error": "Missing required fields"}), 400

    if not GEMINI_API_KEY:
        return jsonify({"error": "GEMINI_API_KEY not configured"}), 500

    # Strip data-URL prefix and detect MIME type
    mime_type = "image/png"
    if "," in image_b64:
        header, image_b64 = image_b64.split(",", 1)
        if "jpeg" in header or "jpg" in header:
            mime_type = "image/jpeg"

    image_bytes = base64.b64decode(image_b64)
    print(f"[EDIT-REGION] Received image: {len(image_bytes)//1024}KB, mime={mime_type}")

    # Resize for Gemini API — smaller image = much faster processing
    t1 = time.time()
    image_bytes, mime_type = resize_image_bytes(image_bytes)
    print(f"[EDIT-REGION] Resize took {time.time()-t1:.2f}s, final size: {len(image_bytes)//1024}KB")

    edit_prompt = (
        f"You are a professional jewelry design assistant. Look at this jewelry image carefully. "
        f"There is a hand-drawn {outline_color} colored circle/outline marking a specific element or design motif.\n\n"
        "STEP 1 — IDENTIFY: Look for the drawn circle/outline in the image. Identify the exact jewelry element "
        "located INSIDE the drawn circle. Focus precisely on that element — its shape, texture, and role in the design.\n\n"
        f"STEP 2 — RECOLOR: Change the color of ONLY the element inside the drawn circle (and any identical copies "
        f"of that same element elsewhere in the image) to {target_name} (hex: {target_hex}).\n\n"
        "CRITICAL RULES:\n"
        "- ONLY recolor the specific element that is inside the drawn circle/outline, plus identical copies of it.\n"
        "- Do NOT recolor any other parts of the jewelry.\n"
        "- PRESERVE all holes, gaps, cutouts, and empty spaces exactly as they are.\n"
        "- Keep all shading, highlights, metallic reflections and textures intact for photorealistic look.\n"
        "- REMOVE the drawn circle/outline from the final image — it was only a marker.\n"
        "- Output a HIGH QUALITY image. Do NOT add any text, watermarks, or labels."
    )

    try:
        client = genai.Client(api_key=GEMINI_API_KEY)

        t2 = time.time()
        response = client.models.generate_content(
            model="gemini-3-pro-image-preview",
            # Note: gemini-3.1-flash-image-preview is alternate option if quality differs
            contents=[
                types.Part.from_bytes(data=image_bytes, mime_type=mime_type),
                edit_prompt,
            ],
            config=types.GenerateContentConfig(
                response_modalities=["TEXT", "IMAGE"],
            ),
        )
        print(f"[EDIT-REGION] Gemini API took {time.time()-t2:.2f}s")

        edited_image_b64 = None
        if response.candidates:
            for part in response.candidates[0].content.parts:
                if part.inline_data and part.inline_data.mime_type.startswith("image/"):
                    img_bytes = part.inline_data.data
                    edited_image_b64 = base64.b64encode(img_bytes).decode()
                    break

        print(f"[EDIT-REGION] Total time: {time.time()-t0:.2f}s")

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


# ---------- AI Stone Replacement ----------

@app.route("/api/edit-stone", methods=["POST"])
def api_edit_stone():
    """
    Replace stones in the image based on user selection.
    Supports preset stone names and custom uploaded stone images.
    """
    t0 = time.time()
    data = request.json or {}
    image_b64     = data.get("image_base64", "")
    stone_name    = data.get("stone_name", "")
    outline_color = data.get("outline_color", "#ff0000")
    stone_img_b64 = data.get("stone_image_base64", "")

    if not image_b64 or not stone_name:
        return jsonify({"error": "Missing required fields"}), 400

    if not GEMINI_API_KEY:
        return jsonify({"error": "GEMINI_API_KEY not configured"}), 500

    # Strip data-URL prefix and detect MIME type
    mime_type = "image/png"
    if "," in image_b64:
        header, image_b64 = image_b64.split(",", 1)
        if "jpeg" in header or "jpg" in header:
            mime_type = "image/jpeg"
    image_bytes = base64.b64decode(image_b64)
    print(f"[EDIT-STONE] Received image: {len(image_bytes)//1024}KB, mime={mime_type}")

    # Resize for faster API processing
    image_bytes, mime_type = resize_image_bytes(image_bytes)
    print(f"[EDIT-STONE] After resize: {len(image_bytes)//1024}KB")

    # Build content parts
    content_parts = [
        types.Part.from_bytes(data=image_bytes, mime_type=mime_type),
    ]

    # If custom stone image is provided, include it as a reference
    if stone_img_b64:
        if "," in stone_img_b64:
            stone_img_b64 = stone_img_b64.split(",", 1)[1]
        stone_bytes = base64.b64decode(stone_img_b64)
        # Resize custom stone image too
        stone_bytes, stone_mime = resize_image_bytes(stone_bytes, max_dim=512)
        content_parts.append(
            types.Part.from_bytes(data=stone_bytes, mime_type=stone_mime)
        )
        stone_prompt = (
            f"Image 1 has a {outline_color} outline marking a stone. Image 2 is the replacement stone.\n"
            f"Replace ALL similar stones in image 1 with image 2's stone. Remove the outline.\n"
            f"Rules: Keep metalwork unchanged. Natural look. No text/watermarks. Photorealistic."
        )
    else:
        # Preset stone name — describe its properties
        stone_descriptions = {
            "ruby": "a deep red Ruby with crimson facets",
            "sapphire": "a royal blue Sapphire with brilliant facets",
            "emerald": "a vivid green Emerald with natural inclusions",
            "diamond": "a brilliant-cut Diamond, clear with rainbow fire",
            "amethyst": "a purple Amethyst with violet crystalline facets",
            "topaz": "a golden-yellow Topaz with warm amber tones",
            "aquamarine": "a light blue-green Aquamarine",
            "garnet": "a deep dark red Garnet with burgundy-wine color",
            "opal": "a white Opal with iridescent play-of-color",
            "peridot": "a yellow-green Peridot with olive-chartreuse color",
            "tanzanite": "a violet-blue Tanzanite with intense color",
            "turquoise": "a Turquoise with opaque blue-green color",
        }
        stone_desc = stone_descriptions.get(
            stone_name.lower(),
            f"a {stone_name} gemstone"
        )

        stone_prompt = (
            f"This image has a {outline_color} outline marking a stone.\n"
            f"Replace ALL similar stones with {stone_desc}. Remove the outline.\n"
            f"Rules: Keep metalwork unchanged. Natural look. No text/watermarks. Photorealistic."
        )

    content_parts.append(stone_prompt)

    try:
        client = genai.Client(api_key=GEMINI_API_KEY)

        t2 = time.time()
        response = client.models.generate_content(
            model="gemini-3-pro-image-preview",
            contents=content_parts,
            config=types.GenerateContentConfig(
                response_modalities=["TEXT", "IMAGE"],
            ),
        )
        print(f"[EDIT-STONE] Gemini API took {time.time()-t2:.2f}s")

        edited_image_b64 = None
        if response.candidates:
            for part in response.candidates[0].content.parts:
                if part.inline_data and part.inline_data.mime_type.startswith("image/"):
                    img_bytes = part.inline_data.data
                    edited_image_b64 = base64.b64encode(img_bytes).decode()
                    break

        print(f"[EDIT-STONE] Total time: {time.time()-t0:.2f}s")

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
        print(f"[EDIT-STONE] Error: {e}")
        return jsonify({"error": str(e)}), 500


# ---------- Blender Integration ----------

def find_blender():
    """Find Blender executable on the system."""
    # Check if blender is in PATH
    blender_in_path = shutil.which("blender")
    if blender_in_path:
        return blender_in_path

    # Common Windows install paths
    common_paths = [
        r"C:\Program Files\Blender Foundation\Blender 5.1\blender.exe",
        r"C:\Program Files\Blender Foundation\Blender 5.0\blender.exe",
        r"C:\Program Files\Blender Foundation\Blender 4.2\blender.exe",
        r"C:\Program Files\Blender Foundation\Blender 4.1\blender.exe",
        r"C:\Program Files\Blender Foundation\Blender 4.0\blender.exe",
        r"C:\Program Files\Blender Foundation\Blender 3.6\blender.exe",
        r"C:\Program Files\Blender Foundation\Blender 3.5\blender.exe",
        r"C:\Program Files (x86)\Blender Foundation\Blender 5.1\blender.exe",
        r"C:\Program Files (x86)\Blender Foundation\Blender 5.0\blender.exe",
        r"C:\Program Files (x86)\Blender Foundation\Blender 4.2\blender.exe",
        r"C:\Program Files (x86)\Blender Foundation\Blender 4.1\blender.exe",
        r"C:\Program Files (x86)\Blender Foundation\Blender 4.0\blender.exe",
    ]
    for path in common_paths:
        if os.path.isfile(path):
            return path

    # Fallback: glob search for any Blender version
    import glob
    for base in [r"C:\Program Files\Blender Foundation",
                 r"C:\Program Files (x86)\Blender Foundation"]:
        matches = glob.glob(os.path.join(base, "Blender *", "blender.exe"))
        if matches:
            # Return the latest version found
            matches.sort(reverse=True)
            return matches[0]

    return None


@app.route("/api/check-blender")
def check_blender():
    """Check if Blender is available on the system."""
    blender_path = find_blender()
    if blender_path:
        try:
            result = subprocess.run(
                [blender_path, "--version"],
                capture_output=True, text=True, timeout=10
            )
            version = result.stdout.strip().split("\n")[0] if result.stdout else "Unknown"
            return jsonify({
                "available": True,
                "path": blender_path,
                "version": version,
            })
        except Exception as e:
            return jsonify({"available": False, "error": str(e)})
    return jsonify({"available": False, "error": "Blender not found"})


@app.route("/api/separate-stl", methods=["POST"])
def api_separate_stl():
    """Use Blender to separate an STL file into individual parts."""
    data = request.json or {}
    stl_file = data.get("stl_file", "")

    if not stl_file:
        return jsonify({"error": "No STL file specified"}), 400

    # Find the STL file
    stl_path = os.path.join(UPLOAD_STL_DIR, stl_file)
    if not os.path.isfile(stl_path):
        stl_path = os.path.join(IMAGES_DIR, stl_file)
    if not os.path.isfile(stl_path):
        return jsonify({"error": f"STL file not found: {stl_file}"}), 404

    # Find Blender
    blender_path = find_blender()
    if not blender_path:
        return jsonify({"error": "Blender not found. Please install Blender from blender.org"}), 500

    # Output directory for separated parts
    base_name = os.path.splitext(stl_file)[0]
    output_dir = os.path.join(UPLOAD_STL_DIR, "separated_parts", base_name)
    os.makedirs(output_dir, exist_ok=True)

    # Run Blender separation script
    script_path = os.path.join(os.path.dirname(__file__), "blender_separate_jhumka.py")
    if not os.path.isfile(script_path):
        return jsonify({"error": "Blender separation script not found"}), 500

    try:
        print(f"[BLENDER] Running separation: {stl_path} -> {output_dir}")
        result = subprocess.run(
            [blender_path, "--background", "--python", script_path,
             "--", stl_path, output_dir],
            capture_output=True, text=True, timeout=120,
            cwd=os.path.dirname(__file__),
        )

        # Parse the JSON result from Blender output
        stdout = result.stdout
        json_result = None
        for line in stdout.split("\n"):
            if line.startswith("RESULT_JSON:"):
                json_str = line[len("RESULT_JSON:"):]
                json_result = json.loads(json_str)
                break

        if json_result and json_result.get("success"):
            # Build response with URLs for each part
            parts = []
            for part in json_result.get("parts", []):
                parts.append({
                    "name": part["name"],
                    "filename": part["filename"],
                    "url": f"/stl-files/separated_parts/{base_name}/{part['filename']}",
                    "vertices": part.get("vertices", 0),
                    "faces": part.get("faces", 0),
                })
            return jsonify({
                "success": True,
                "total_parts": len(parts),
                "parts": parts,
                "blender_output": stdout[-500:] if len(stdout) > 500 else stdout,
            })
        else:
            error_msg = "Blender separation failed"
            if json_result and json_result.get("error"):
                error_msg = json_result["error"]
            elif result.stderr:
                error_msg += f": {result.stderr[-300:]}"
            return jsonify({"error": error_msg}), 500

    except subprocess.TimeoutExpired:
        return jsonify({"error": "Blender separation timed out (120s limit)"}), 500
    except Exception as e:
        print(f"[BLENDER] Error: {e}")
        return jsonify({"error": str(e)}), 500


@app.route("/api/list-separated-parts")
def list_separated_parts():
    """List all separated part files."""
    separated_dir = os.path.join(UPLOAD_STL_DIR, "separated_parts")
    if not os.path.exists(separated_dir):
        return jsonify({"models": {}})

    models = {}
    for model_name in os.listdir(separated_dir):
        model_dir = os.path.join(separated_dir, model_name)
        if os.path.isdir(model_dir):
            parts = []
            for filename in os.listdir(model_dir):
                if filename.lower().endswith('.stl'):
                    parts.append({
                        "name": filename.replace('.stl', '').replace('_', ' '),
                        "filename": filename,
                        "url": f"/stl-files/separated_parts/{model_name}/{filename}",
                    })
            if parts:
                models[model_name] = parts

    return jsonify({"models": models})


# ---------- STL → GLB Conversion (Blender) ----------

GLB_OUTPUT_DIR = os.path.join(os.path.dirname(__file__), "uploads_stl", "glb_output")
os.makedirs(GLB_OUTPUT_DIR, exist_ok=True)


@app.route("/glb-files/<path:filename>")
def serve_glb(filename):
    """Serve GLB files generated by Blender."""
    return send_from_directory(GLB_OUTPUT_DIR, filename)


@app.route("/api/convert-to-glb", methods=["POST"])
def api_convert_to_glb():
    """
    Convert an STL file to GLB format using Blender.
    Blender separates the model into named parts and exports as a single GLB.
    """
    data = request.json or {}
    stl_file = data.get("stl_file", "")

    if not stl_file:
        return jsonify({"error": "No STL file specified"}), 400

    # Find the STL file
    stl_path = os.path.join(UPLOAD_STL_DIR, stl_file)
    if not os.path.isfile(stl_path):
        stl_path = os.path.join(IMAGES_DIR, stl_file)
    if not os.path.isfile(stl_path):
        return jsonify({"error": f"STL file not found: {stl_file}"}), 404

    # Check if GLB already exists (cache)
    base_name = os.path.splitext(stl_file)[0]
    glb_filename = f"{base_name}.glb"
    glb_path = os.path.join(GLB_OUTPUT_DIR, glb_filename)

    # If cached GLB exists and is newer than STL, serve it
    if os.path.isfile(glb_path):
        if os.path.getmtime(glb_path) > os.path.getmtime(stl_path):
            print(f"[GLB] Using cached GLB: {glb_path}")
            # Read the part info from the GLB (just return cached info)
            return jsonify({
                "success": True,
                "glb_url": f"/glb-files/{glb_filename}",
                "cached": True,
            })

    # Find Blender
    blender_path = find_blender()
    if not blender_path:
        return jsonify({"error": "Blender not found. Please install Blender from blender.org"}), 500

    # Run the new GLB conversion script
    script_path = os.path.join(os.path.dirname(__file__), "blender_stl_to_glb.py")
    if not os.path.isfile(script_path):
        return jsonify({"error": "GLB conversion script not found"}), 500

    try:
        print(f"[GLB] Converting: {stl_path} -> {glb_path}")
        result = subprocess.run(
            [blender_path, "--background", "--python", script_path,
             "--", stl_path, glb_path],
            capture_output=True, text=True, timeout=120,
            cwd=os.path.dirname(__file__),
        )

        # Parse JSON result from Blender output
        stdout = result.stdout
        json_result = None
        for line in stdout.split("\n"):
            if line.startswith("RESULT_JSON:"):
                json_str = line[len("RESULT_JSON:"):]
                json_result = json.loads(json_str)
                break

        if json_result and json_result.get("success"):
            return jsonify({
                "success": True,
                "glb_url": f"/glb-files/{glb_filename}",
                "total_parts": json_result.get("total_parts", 0),
                "parts": json_result.get("parts", []),
            })
        else:
            error_msg = "GLB conversion failed"
            if json_result and json_result.get("error"):
                error_msg = json_result["error"]
            elif result.stderr:
                # Get last few lines of stderr for debugging
                error_msg += f": {result.stderr[-500:]}"
            elif result.stdout:
                error_msg += f" (stdout): {result.stdout[-500:]}"
            print(f"[GLB] Error: {error_msg}")
            return jsonify({"error": error_msg}), 500

    except subprocess.TimeoutExpired:
        return jsonify({"error": "Blender conversion timed out (120s limit)"}), 500
    except Exception as e:
        print(f"[GLB] Error: {e}")
        return jsonify({"error": str(e)}), 500


# ---------- Diamond Studio — AI Diamond Generation ----------

DIAMOND_OUTPUT_DIR = os.path.join(os.path.dirname(__file__), "uploads_stl", "diamonds")
os.makedirs(DIAMOND_OUTPUT_DIR, exist_ok=True)

DIAMOND_GLB_DIR = os.path.join(os.path.dirname(__file__), "uploads_stl", "diamond_glb")
os.makedirs(DIAMOND_GLB_DIR, exist_ok=True)


@app.route("/diamond-images/<path:filename>")
def serve_diamond_image(filename):
    """Serve generated diamond images."""
    return send_from_directory(DIAMOND_OUTPUT_DIR, filename)


@app.route("/diamond-glb/<path:filename>")
def serve_diamond_glb(filename):
    """Serve uploaded diamond GLB files."""
    return send_from_directory(DIAMOND_GLB_DIR, filename)


@app.route("/api/upload-diamond-glb", methods=["POST"])
def api_upload_diamond_glb():
    """Upload a diamond GLB file."""
    if "file" not in request.files:
        return jsonify({"error": "No file provided"}), 400
    f = request.files["file"]
    ext = os.path.splitext(f.filename)[1].lower()
    if ext not in {".glb", ".gltf"}:
        return jsonify({"error": "Only .glb and .gltf files are allowed"}), 400

    original_name = secure_filename(f.filename)
    if not original_name:
        original_name = f"diamond_{uuid.uuid4().hex[:6]}.glb"

    # Avoid overwriting
    dest = os.path.join(DIAMOND_GLB_DIR, original_name)
    if os.path.exists(dest):
        base, ext_ = os.path.splitext(original_name)
        original_name = f"{base}_{uuid.uuid4().hex[:6]}{ext_}"
        dest = os.path.join(DIAMOND_GLB_DIR, original_name)

    f.save(dest)
    print(f"[DIAMOND-GLB] Uploaded: {original_name} ({os.path.getsize(dest)//1024}KB)")

    return jsonify({
        "success": True,
        "name": original_name,
        "url": f"/diamond-glb/{original_name}",
        "size_kb": os.path.getsize(dest) // 1024,
    })


@app.route("/api/generate-diamond", methods=["POST"])
def api_generate_diamond():
    """
    Generate a photorealistic diamond image using Gemini Pro.
    Returns a 1024x1024 PNG image of the diamond on transparent/dark background.
    """
    t0 = time.time()
    data = request.json or {}
    cut = data.get("cut", "round_brilliant")
    color = data.get("color", "colorless")
    size_label = data.get("size", "1.0 carat")

    if not GEMINI_API_KEY:
        return jsonify({"error": "GEMINI_API_KEY not configured"}), 500

    # Map cut names to descriptive prompts
    cut_descriptions = {
        "round_brilliant": "a perfectly symmetrical Round Brilliant cut diamond with 57 facets, viewed from a slight top-angle showing the table and crown facets",
        "princess": "a square Princess cut diamond with sharp corners and brilliant faceting pattern, viewed from a slight angle",
        "oval": "an elegant Oval cut diamond with elongated brilliant facets and perfect symmetry",
        "pear": "a Pear (teardrop) shaped diamond with a pointed tip and rounded bottom, brilliant cut facets",
        "marquise": "a Marquise (navette) cut diamond with two pointed ends and curved sides, brilliant faceting",
        "cushion": "a Cushion cut diamond with rounded corners and large facets giving a pillow-like shape",
        "emerald_cut": "an Emerald cut diamond with rectangular step-cut facets and cropped corners, showing hall-of-mirrors effect",
        "heart": "a Heart shaped diamond with precise symmetrical lobes and a pointed bottom",
        "asscher": "an Asscher cut diamond (square step cut) with cropped corners and concentric parallel facets",
        "radiant": "a Radiant cut diamond combining brilliant-cut faceting with a rectangular shape and trimmed corners",
    }

    color_descriptions = {
        "colorless": "perfectly colorless (D-grade), crystal clear with brilliant white fire and rainbow spectral flashes",
        "fancy_yellow": "fancy vivid yellow (canary) diamond with intense golden-yellow body color and brilliant fire",
        "fancy_pink": "fancy intense pink diamond with delicate rose-pink hue and exceptional brilliance",
        "fancy_blue": "fancy deep blue diamond with rich saturated blue color reminiscent of the Hope Diamond",
        "fancy_green": "fancy natural green diamond with subtle green body color and lively brilliance",
        "fancy_red": "extremely rare fancy red diamond with deep crimson-red body color",
        "champagne": "champagne/cognac diamond with warm honey-brown tones and excellent clarity",
        "black": "natural black diamond with opaque jet-black body and subtle facet reflections on edges",
    }

    cut_desc = cut_descriptions.get(cut, cut_descriptions["round_brilliant"])
    color_desc = color_descriptions.get(color, color_descriptions["colorless"])

    diamond_prompt = (
        f"Generate a SINGLE ultra-photorealistic image of {cut_desc}. "
        f"The diamond is {color_desc}. "
        f"Size: approximately {size_label}. "
        f"\n\nCRITICAL REQUIREMENTS:\n"
        f"- The diamond must be the ONLY object in the image, perfectly centered\n"
        f"- Use a pure black (#000000) background for easy extraction\n"
        f"- Show realistic light dispersion, fire (spectral colors), brilliance, and scintillation\n"
        f"- Render with studio lighting: one key light from top-right, fill from left, subtle rim light\n"
        f"- The diamond should appear to glow with internal light refraction\n"
        f"- Include subtle caustic light patterns beneath/around the diamond\n"
        f"- Photo-quality, 4K detail level, macro photography style\n"
        f"- NO text, NO watermarks, NO labels, NO other objects\n"
        f"- Diamond should fill about 70% of the frame\n"
        f"- Show clear facet structure with sharp edges\n"
    )

    try:
        client = genai.Client(api_key=GEMINI_API_KEY)

        t1 = time.time()
        response = client.models.generate_content(
            model="gemini-3-pro-image-preview",
            contents=[diamond_prompt],
            config=types.GenerateContentConfig(
                response_modalities=["TEXT", "IMAGE"],
            ),
        )
        print(f"[DIAMOND] Gemini API took {time.time()-t1:.2f}s")

        diamond_image_b64 = None
        if response.candidates:
            for part in response.candidates[0].content.parts:
                if part.inline_data and part.inline_data.mime_type.startswith("image/"):
                    img_bytes = part.inline_data.data

                    # Resize to 1024x1024 for consistent quality
                    img = Image.open(io.BytesIO(img_bytes))
                    img = img.resize((1024, 1024), Image.Resampling.LANCZOS)

                    # Save to file for caching
                    diamond_id = uuid.uuid4().hex[:8]
                    filename = f"diamond_{cut}_{color}_{diamond_id}.png"
                    filepath = os.path.join(DIAMOND_OUTPUT_DIR, filename)
                    img.save(filepath, format="PNG")

                    # Convert to base64
                    buf = io.BytesIO()
                    img.save(buf, format="PNG")
                    diamond_image_b64 = base64.b64encode(buf.getvalue()).decode()
                    break

        print(f"[DIAMOND] Total time: {time.time()-t0:.2f}s")

        if diamond_image_b64:
            return jsonify({
                "success": True,
                "image": f"data:image/png;base64,{diamond_image_b64}",
                "image_url": f"/diamond-images/{filename}",
                "cut": cut,
                "color": color,
                "size": size_label,
            })
        else:
            text_response = ""
            if response.candidates:
                for part in response.candidates[0].content.parts:
                    if part.text:
                        text_response += part.text
            return jsonify({
                "error": f"AI did not generate a diamond image. Response: {text_response[:300]}"
            }), 500

    except Exception as e:
        print(f"[DIAMOND] Error: {e}")
        return jsonify({"error": str(e)}), 500


if __name__ == "__main__":
    app.run(debug=True, port=5000)


