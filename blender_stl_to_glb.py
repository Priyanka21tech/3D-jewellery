"""
Blender STL → GLB Converter with Automatic Part Separation
Run with: blender --background --python blender_stl_to_glb.py -- <input_stl> <output_glb>

Separates an STL file into individual parts using Blender's mesh tools,
assigns distinct materials/colors to each part, and exports as a single GLB file.
Each part becomes a named mesh object that Three.js GLTFLoader can pick up.
"""
import bpy
import bmesh
import os
import sys
import json
import math

# Parse command line arguments (after --)
argv = sys.argv
if "--" in argv:
    argv = argv[argv.index("--") + 1:]
else:
    argv = []

INPUT_STL = argv[0] if len(argv) > 0 else "uploads_stl/J2.stl"
OUTPUT_GLB = argv[1] if len(argv) > 1 else "uploads_stl/output.glb"

# Distinct colors for parts (R, G, B, A)
PART_COLORS = [
    (1.0, 0.85, 0.52, 1.0),   # Gold
    (0.98, 0.98, 1.0, 1.0),   # Silver
    (1.0, 0.72, 0.62, 1.0),   # Rose Gold
    (0.88, 0.06, 0.37, 1.0),  # Ruby
    (0.06, 0.32, 0.73, 1.0),  # Sapphire
    (0.31, 0.78, 0.47, 1.0),  # Emerald
    (0.60, 0.40, 0.80, 1.0),  # Amethyst
    (0.95, 0.64, 0.37, 1.0),  # Copper
    (0.73, 0.78, 0.84, 1.0),  # Platinum
    (1.0, 0.78, 0.49, 1.0),   # Topaz
    (0.50, 1.0, 0.83, 1.0),   # Aquamarine
    (0.45, 0.21, 0.21, 1.0),  # Garnet
    (0.85, 0.65, 0.13, 1.0),  # Dark Gold
    (0.75, 0.75, 0.75, 1.0),  # Light Gray
    (0.94, 0.50, 0.50, 1.0),  # Salmon
    (0.27, 0.51, 0.71, 1.0),  # Steel Blue
]

# Jhumka part names based on vertical position (top to bottom)
JHUMKA_ZONE_NAMES = [
    "Hook_EarWire",
    "Top_Cap",
    "Upper_Connector",
    "Upper_Dome",
    "Mid_Dome",
    "Lower_Dome",
    "Bell_Top",
    "Bell_Body",
    "Bell_Skirt",
    "Lower_Band",
    "Danglers_Upper",
    "Danglers_Lower",
    "Base_Tip",
]


def import_stl(filepath):
    """Import STL file — compatible with Blender 3.x and 4.0+"""
    # Blender 4.0+ removed bpy.ops.import_mesh.stl and uses bpy.ops.wm.stl_import
    if hasattr(bpy.ops.wm, 'stl_import'):
        bpy.ops.wm.stl_import(filepath=filepath)
    elif hasattr(bpy.ops.import_mesh, 'stl'):
        bpy.ops.import_mesh.stl(filepath=filepath)
    else:
        raise RuntimeError("No STL import operator found in this Blender version")


def export_gltf_compat(filepath):
    """Export GLTF/GLB — compatible with Blender 3.x and 4.0+"""
    # Select all mesh objects
    bpy.ops.object.select_all(action='DESELECT')
    for obj in bpy.context.scene.objects:
        if obj.type == 'MESH':
            obj.select_set(True)

    try:
        # Blender 4.0+ API
        bpy.ops.export_scene.gltf(
            filepath=filepath,
            export_format='GLB',
            use_selection=True,
            export_apply=True,
            export_materials='EXPORT',
        )
    except TypeError:
        # Blender 3.x fallback — different kwarg names
        try:
            bpy.ops.export_scene.gltf(
                filepath=filepath,
                export_format='GLB',
                use_selection=True,
                export_apply=True,
            )
        except Exception as e:
            print(f"  GLTF export error: {e}")
            raise


def clear_scene():
    """Remove all objects from scene"""
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()
    # Clear all orphan data
    for block in bpy.data.meshes:
        if block.users == 0:
            bpy.data.meshes.remove(block)
    for block in bpy.data.materials:
        if block.users == 0:
            bpy.data.materials.remove(block)


def create_material(name, color, metallic=0.8, roughness=0.2):
    """Create a PBR material with color"""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs['Base Color'].default_value = color
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Roughness'].default_value = roughness
    return mat


def separate_loose_parts(obj):
    """Separate mesh into disconnected loose parts"""
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)

    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.separate(type='LOOSE')
    bpy.ops.object.mode_set(mode='OBJECT')

    return [o for o in bpy.context.scene.objects if o.type == 'MESH']


def subdivide_by_height(obj, num_zones=4):
    """Subdivide a single mesh into height-based zones using quantile splitting"""
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)

    bpy.ops.object.mode_set(mode='EDIT')
    bm = bmesh.from_edit_mesh(obj.data)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    if len(bm.faces) < 20:
        bpy.ops.object.mode_set(mode='OBJECT')
        return [obj]

    # Compute face centroids along Z axis
    face_data = []
    for face in bm.faces:
        centroid_z = sum(v.co.z for v in face.verts) / len(face.verts)
        face_data.append((face.index, centroid_z))

    # Sort by Z
    face_data.sort(key=lambda x: x[1])

    # Quantile split: equal number of faces per zone
    total_faces = len(face_data)
    faces_per_zone = total_faces // num_zones

    if faces_per_zone < 10:
        bpy.ops.object.mode_set(mode='OBJECT')
        return [obj]

    # Separate from bottom to top (last zone stays as original object)
    created_parts = []
    for zone_idx in range(num_zones - 1):
        start = zone_idx * faces_per_zone
        end = start + faces_per_zone

        # Deselect all
        bpy.ops.mesh.select_all(action='DESELECT')

        # Re-get bmesh (it changes after each separation)
        bm = bmesh.from_edit_mesh(obj.data)
        bm.faces.ensure_lookup_table()

        # Recompute face data for current mesh state
        current_faces = []
        for face in bm.faces:
            centroid_z = sum(v.co.z for v in face.verts) / len(face.verts)
            current_faces.append((face, centroid_z))
        current_faces.sort(key=lambda x: x[1])

        # Select the bottom-most faces_per_zone faces
        count = 0
        for face, z in current_faces:
            if count >= faces_per_zone:
                break
            face.select = True
            count += 1

        bmesh.update_edit_mesh(obj.data)

        selected_count = sum(1 for f in bm.faces if f.select)
        if selected_count > 0 and selected_count < len(bm.faces):
            try:
                bpy.ops.mesh.separate(type='SELECTED')
            except Exception:
                pass

    bpy.ops.object.mode_set(mode='OBJECT')
    return [o for o in bpy.context.scene.objects if o.type == 'MESH']


def try_edge_separation(obj, sharpness_deg=25):
    """Try to separate by sharp edges"""
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)

    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='DESELECT')

    bpy.ops.mesh.edges_select_sharp(sharpness=math.radians(sharpness_deg))

    try:
        bpy.ops.mesh.separate(type='SELECTED')
    except Exception:
        pass

    bpy.ops.object.mode_set(mode='OBJECT')
    return [o for o in bpy.context.scene.objects if o.type == 'MESH']


def smart_separate(imported_obj, target_parts=8):
    """
    Multi-strategy separation to get at least target_parts selectable pieces.
    Strategy:
    1. Separate loose parts (disconnected meshes)
    2. If still too few, try sharp-edge separation on large parts
    3. If still too few, subdivide large parts by height zones
    """
    print(f"\n  Strategy: Targeting {target_parts} parts minimum")

    # Step 1: Loose part separation
    parts = separate_loose_parts(imported_obj)
    print(f"  Step 1 (loose parts): {len(parts)} parts")

    # Step 2: If too few, try sharp edge separation on each large part
    if len(parts) < target_parts:
        all_parts = []
        for part in parts:
            face_count = len(part.data.polygons)
            if face_count > 200 and len(all_parts) + (len(parts) - len(all_parts)) < target_parts:
                sub = try_edge_separation(part, sharpness_deg=25)
                all_parts.extend(sub)
            else:
                all_parts.append(part)

        # Re-collect all mesh objects (edge separation may have fragmented differently)
        parts = [o for o in bpy.context.scene.objects if o.type == 'MESH']
        print(f"  Step 2 (sharp edges): {len(parts)} parts")

    # Step 3: If still too few, subdivide large parts by height
    if len(parts) < target_parts:
        # Sort by face count (largest first)
        parts_by_size = sorted(parts, key=lambda p: len(p.data.polygons), reverse=True)

        # Calculate how many more parts we need
        needed = target_parts - len(parts)
        zones_to_create = max(2, needed // max(1, len([p for p in parts_by_size if len(p.data.polygons) > 100])))

        for part in parts_by_size:
            if len(parts) >= target_parts:
                break
            face_count = len(part.data.polygons)
            if face_count > 100:
                # How many zones for this part?
                zones = min(zones_to_create + 1, max(2, face_count // 50))
                print(f"    Subdividing '{part.name}' ({face_count} faces) into {zones} height zones...")
                subdivide_by_height(part, num_zones=zones)
                parts = [o for o in bpy.context.scene.objects if o.type == 'MESH']
                print(f"    Now have {len(parts)} total parts")

    # Final collection
    parts = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    print(f"  Final result: {len(parts)} parts")
    return parts


# Uniform neutral color for all parts (silver/gray) — users click to color
NEUTRAL_COLOR = (0.75, 0.75, 0.75, 1.0)  # Silver gray


def name_and_color_parts(parts):
    """Sort parts by Z position (top to bottom) and assign names + neutral material.
    Parts start uncolored so users can click to choose colors."""
    if not parts:
        return []

    # Compute bounding box center Z for each part
    part_data = []
    for part in parts:
        if not part.data.vertices:
            continue
        bbox = part.bound_box
        min_z = min(v[2] for v in bbox)
        max_z = max(v[2] for v in bbox)
        center_z = (min_z + max_z) / 2
        face_count = len(part.data.polygons)
        part_data.append({
            'object': part,
            'center_z': center_z,
            'face_count': face_count,
        })

    # Sort by Z position (top to bottom)
    part_data.sort(key=lambda x: x['center_z'], reverse=True)

    named_parts = []
    for i, data in enumerate(part_data):
        obj = data['object']

        # Assign name
        if len(part_data) <= len(JHUMKA_ZONE_NAMES):
            name_idx = int(i * len(JHUMKA_ZONE_NAMES) / len(part_data))
            name = JHUMKA_ZONE_NAMES[min(name_idx, len(JHUMKA_ZONE_NAMES) - 1)]
        else:
            name = f"Part_{i + 1:02d}"

        # Make name unique
        if any(p.name == name for p in named_parts):
            name = f"{name}_{i}"

        obj.name = name
        obj.data.name = f"{name}_mesh"

        # Clear existing materials
        obj.data.materials.clear()

        # Assign uniform neutral color — NO auto-coloring per part
        mat = create_material(f"Mat_{name}", NEUTRAL_COLOR, metallic=0.85, roughness=0.15)
        obj.data.materials.append(mat)

        named_parts.append(obj)
        print(f"  {name}: {data['face_count']} faces, Z={data['center_z']:.2f}")

    return named_parts


def export_glb(output_path):
    """Export all objects as a single GLB file"""
    export_gltf_compat(output_path)
    print(f"  ✓ Exported GLB: {output_path}")


def main():
    print("=" * 60)
    print("BLENDER STL → GLB CONVERTER (with part separation)")
    print("=" * 60)

    stl_path = INPUT_STL
    output_path = OUTPUT_GLB

    # Make absolute paths
    if not os.path.isabs(stl_path):
        script_dir = os.path.dirname(os.path.abspath(__file__))
        stl_path = os.path.join(script_dir, stl_path)
    if not os.path.isabs(output_path):
        script_dir = os.path.dirname(os.path.abspath(__file__))
        output_path = os.path.join(script_dir, output_path)

    if not os.path.exists(stl_path):
        result = {"error": f"STL file not found: {stl_path}"}
        print(f"RESULT_JSON:{json.dumps(result)}")
        sys.exit(1)

    # Ensure output directory exists
    os.makedirs(os.path.dirname(output_path), exist_ok=True)

    print(f"\n1. Loading STL: {stl_path}")
    clear_scene()

    import_stl(stl_path)
    imported_obj = bpy.context.selected_objects[0]


# ↓↓↓ ADDED: vertex weld (remove duplicate vertices) ↓↓↓
bpy.context.view_layer.objects.active = imported_obj
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.remove_doubles(threshold=0.0001)  # weld vertices
bpy.ops.object.mode_set(mode='OBJECT')
# ↑↑↑ END ↑↑↑

total_verts = len(imported_obj.data.vertices)
    total_verts = len(imported_obj.data.vertices)
    total_faces = len(imported_obj.data.polygons)
    print(f"   Imported: {imported_obj.name}")
    print(f"   Vertices: {total_verts}")
    print(f"   Faces: {total_faces}")

    # Determine target parts based on model complexity
    if total_faces > 10000:
        target = 10
    elif total_faces > 5000:
        target = 8
    elif total_faces > 1000:
        target = 6
    else:
        target = 4

    print(f"\n2. Separating into parts (target: {target})...")
    parts = smart_separate(imported_obj, target_parts=target)

    print(f"\n3. Naming and coloring {len(parts)} parts...")
    named_parts = name_and_color_parts(parts)

    print(f"\n4. Exporting GLB: {output_path}")
    export_glb(output_path)

    # Build result JSON
    parts_info = []
    for obj in named_parts:
        parts_info.append({
            "name": obj.name,
            "faces": len(obj.data.polygons),
            "vertices": len(obj.data.vertices),
        })

    result = {
        "success": True,
        "total_parts": len(parts_info),
        "output_file": output_path,
        "parts": parts_info,
    }
    print(f"\nRESULT_JSON:{json.dumps(result)}")

    print("\n" + "=" * 60)
    print(f"✓ SUCCESS! {len(parts_info)} parts exported to GLB")
    print("=" * 60)


if __name__ == "__main__":
    main()
