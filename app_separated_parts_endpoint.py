# Add this to app.py

@app.route("/api/load-separated-parts", methods=["POST"])
def load_separated_parts():
    """Load multiple STL files as separate parts"""
    data = request.json or {}
    part_files = data.get("part_files", [])
    
    if not part_files:
        return jsonify({"error": "No part files provided"}), 400
    
    parts_info = []
    for filename in part_files:
        # Check both preset and uploaded STL directories
        stl_path = os.path.join(UPLOAD_STL_DIR, filename)
        if not os.path.isfile(stl_path):
            stl_path = os.path.join(IMAGES_DIR, filename)
        
        if os.path.isfile(stl_path):
            parts_info.append({
                "name": filename,
                "url": f"/stl-files/{filename}",
                "exists": True
            })
        else:
            parts_info.append({
                "name": filename,
                "exists": False
            })
    
    return jsonify({"parts": parts_info})


@app.route("/api/list-separated-parts")
def list_separated_parts():
    """List all separated part files in the separated_parts directory"""
    separated_dir = os.path.join(UPLOAD_STL_DIR, "separated_parts")
    
    if not os.path.exists(separated_dir):
        return jsonify({"parts": []})
    
    parts = []
    for filename in os.listdir(separated_dir):
        if filename.lower().endswith('.stl'):
            parts.append({
                "name": filename,
                "path": f"separated_parts/{filename}",
                "display_name": filename.replace('.stl', '').replace('_', ' ')
            })
    
    return jsonify({"parts": parts})
