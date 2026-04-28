# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

STL Studio — a Flask web app that visualizes and customizes 3D jewelry STL models. Two parallel pipelines coexist: an in-browser Three.js viewer for instant per-part recoloring, and Gemini AI endpoints for 2D image editing (region recolor, stone replacement) on captured renders.

## Running

```bash
pip install -r requirements.txt   # trimesh, pyrender, opencv, google-genai, etc.
python app.py                     # Flask dev server, debug=True, port 5000
```

`.env` must define `GEMINI_API_KEY` for `/api/segment`, `/api/edit-region`, and `/api/edit-stone`. Without it the rest of the app still works.

There are no tests, lints, or build steps configured.

## Architecture

### Two render paths

1. **Client-side (primary)** — `static/viewer3d.js` loads STL/GLB directly into Three.js (`STLLoader` / `GLTFLoader` + `OrbitControls`), runs BFS over vertex adjacency to split connected components into independent meshes, and uses raycasting for click-to-recolor. PBR material constants in `MATERIAL_DEFS` mirror the server-side `MATERIALS` dict in `app.py` — keep them in sync.
2. **Server-side (legacy)** — `app.py:render_stl()` uses pyrender's offscreen renderer with `MATERIALS` (MetallicRoughnessMaterial). Exposed via `POST /api/render`. `main.py` and `main_angle.py` are older standalone scripts that predate the Flask app.

### Blender subprocess pattern

`app.py:find_blender()` searches `PATH`, then hard-coded `C:\Program Files\Blender Foundation\Blender X.Y\blender.exe` paths. Endpoints that need Blender (`/api/separate-stl`, `/api/convert-to-glb`) shell out:

```
blender --background --python <script>.py -- <args...>
```

The Python script (e.g. `blender_stl_to_glb.py`, `blender_separate_jhumka.py`) prints a single line starting with `RESULT_JSON:` that Flask parses out of stdout. When adding a new Blender endpoint, follow this same convention — anything else in stdout is ignored.

GLB output is cached at `uploads_stl/glb_output/<base>.glb`; the endpoint skips Blender if the cached GLB is newer than the source STL.

### File storage layout

- `images/` — preset STL files (read-only; bundled with repo).
- `uploads_stl/` — user-uploaded STLs. `serve_stl()` checks here **first**, then falls back to `images/`. Both roots are valid input for any STL-consuming endpoint.
- `uploads_stl/separated_parts/<model>/` — per-part STL output from Blender separation.
- `uploads_stl/glb_output/` — cached GLBs.
- `uploads_stl/diamond_glb/` — uploaded diamond GLBs (separate from the procedural diamond catalog).
- `static/diamonds/` — pre-rendered diamond PNGs from `generate_diamonds.py`.
- `uploads/` — reference images for AI editing.

### Gemini integration

All Gemini calls go through `client.models.generate_content(model="gemini-3-pro-image-preview", ...)`. Before sending images, route them through `resize_image_bytes()` (caps to `MAX_AI_IMAGE_DIM = 768`, JPEG q=85) — large payloads dramatically slow the API.

`/api/segment` uses Gemini **only for naming** the clicked part. Polygon extraction is pure OpenCV: a Canny + flood-fill cascade with multiple thresholds, falling back to LAB-space flood fill. The polygon is normalized to a 0–1000 coordinate space and returned as `[y, x]` pairs (note the order).

### Frontend state machine

`static/app.js` tracks `viewMode ∈ {placeholder, 3d, 2d}`. Capturing the Three.js canvas with `preserveDrawingBuffer: true` produces the image that AI editing endpoints operate on. Part separation has three modes — `auto` (Three.js BFS), `height` (vertical zone slicing using `JHUMKA_ZONE_NAMES`), and `blender` (subprocess). Mode is selected per-load.

## Conventions specific to this repo

- The frontend assumes Jhumka-style jewelry naming for vertical zones; `JHUMKA_ZONE_NAMES` appears in both `viewer3d.js` and `blender_stl_to_glb.py` and must stay aligned.
- Material color lists (`PART_COLORS`) are duplicated across `viewer3d.js`, `blender_stl_to_glb.py`, and `app.py:MATERIALS`. When adding a material, update all three.
- `fix_viewer3d*.py`, `fix_color_and_layout.py`, `app_separated_parts_endpoint.py` are one-off patch scripts from earlier iterations — not part of the runtime path. Don't import from or extend them; edit `app.py` / `static/viewer3d.js` directly.
- The repo ships several ad-hoc `.md` design docs (`BLENDER_INTEGRATION_GUIDE.md`, `INSTANT_COLOR_CHANGE.md`, `WORKFLOW_DIAGRAM.md`, etc.) — useful for context but not authoritative; the code is.
