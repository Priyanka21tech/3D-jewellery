"""
Blender Jhumka Part Separator
Run with: blender --background --python blender_separate_jhumka.py -- <input_stl> <output_dir>

Separates an STL file into individual parts using Blender's mesh tools.
Exports each part as a separate STL file and outputs JSON metadata.
"""
import bpy
import os
import sys
import json

# Parse command line arguments (after --)
argv = sys.argv
if "--" in argv:
    argv = argv[argv.index("--") + 1:]
else:
    argv = []

INPUT_STL = argv[0] if len(argv) > 0 else "uploads_stl/J2.stl"
OUTPUT_DIR = argv[1] if len(argv) > 1 else "uploads_stl/separated_parts"
EXPORT_COMBINED = True


def clear_scene():
    """Remove all objects from scene"""
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()


def create_material(name, color):
    """Create a material with color"""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs['Base Color'].default_value = color
    bsdf.inputs['Metallic'].default_value = 0.9
    bsdf.inputs['Roughness'].default_value = 0.1
    return mat


def separate_by_loose_parts(obj):
    """Separate mesh by loose parts"""
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)

    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.separate(type='LOOSE')
    bpy.ops.object.mode_set(mode='OBJECT')

    return list(bpy.context.selected_objects)


def separate_by_material_zones(obj):
    """Separate by detecting different geometric zones"""
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)

    # First try loose parts
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.separate(type='LOOSE')
    bpy.ops.object.mode_set(mode='OBJECT')

    parts = list(bpy.context.selected_objects)

    # If only one part, try to separate by edge angle (30 degrees)
    if len(parts) == 1:
        print("Single mesh detected, separating by sharp edges (30°)...")
        bpy.context.view_layer.objects.active = parts[0]
        parts[0].select_set(True)

        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='DESELECT')

        # Select sharp edges at 30 degrees
        bpy.ops.mesh.edges_select_sharp(sharpness=0.523599)  # 30 degrees

        # Separate by selection
        try:
            bpy.ops.mesh.separate(type='SELECTED')
        except Exception:
            pass
        bpy.ops.object.mode_set(mode='OBJECT')

        parts = list(bpy.context.selected_objects)

    # If still too few parts, try with a tighter angle (20 degrees)
    if len(parts) <= 2:
        print(f"Only {len(parts)} parts, trying sharper edges (20°)...")
        # Try on the largest part
        largest = max(parts, key=lambda p: len(p.data.polygons))
        bpy.ops.object.select_all(action='DESELECT')
        bpy.context.view_layer.objects.active = largest
        largest.select_set(True)

        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='DESELECT')

        # Select sharp edges at 20 degrees
        bpy.ops.mesh.edges_select_sharp(sharpness=0.349066)  # 20 degrees

        try:
            bpy.ops.mesh.separate(type='SELECTED')
        except Exception:
            pass
        bpy.ops.object.mode_set(mode='OBJECT')

        # Collect all mesh objects in scene
        parts = [o for o in bpy.context.scene.objects if o.type == 'MESH']

    # If still too few parts, try height-based separation
    if len(parts) <= 2:
        print("Trying height-based separation with 8 zones...")
        parts = separate_by_height_zones(parts[0] if parts else obj, num_zones=8)

    return parts


def separate_by_height_zones(obj, num_zones=5):
    """Separate by vertical height zones — works for any single-mesh jhumka"""
    import bmesh

    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)

    # Get mesh data
    bpy.ops.object.mode_set(mode='EDIT')
    bm = bmesh.from_edit_mesh(obj.data)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    # Compute Z bounds
    all_z = [v.co.z for v in bm.verts]
    min_z = min(all_z)
    max_z = max(all_z)
    z_range = max_z - min_z

    if z_range < 0.001:
        bpy.ops.object.mode_set(mode='OBJECT')
        return [obj]

    zone_height = z_range / num_zones

    # For each zone (except the first), select faces and separate
    created_parts = []
    for zone_idx in range(num_zones - 1, 0, -1):
        z_threshold = min_z + zone_idx * zone_height

        bpy.ops.mesh.select_all(action='DESELECT')

        # Re-get bmesh since mesh may have changed
        bm = bmesh.from_edit_mesh(obj.data)
        bm.verts.ensure_lookup_table()
        bm.faces.ensure_lookup_table()

        for face in bm.faces:
            centroid_z = sum(v.co.z for v in face.verts) / len(face.verts)
            if centroid_z >= z_threshold:
                face.select = True

        bmesh.update_edit_mesh(obj.data)

        # Check if any faces selected
        selected_count = sum(1 for f in bm.faces if f.select)
        if selected_count > 0 and selected_count < len(bm.faces):
            try:
                bpy.ops.mesh.separate(type='SELECTED')
            except Exception:
                pass

    bpy.ops.object.mode_set(mode='OBJECT')
    return list(bpy.context.selected_objects) + [obj]


def analyze_and_name_parts(parts):
    """Analyze parts and give them meaningful names based on position and size"""
    if not parts:
        return []

    # Calculate bounding boxes
    part_data = []
    for part in parts:
        bbox = part.bound_box
        min_z = min([v[2] for v in bbox])
        max_z = max([v[2] for v in bbox])
        center_z = (min_z + max_z) / 2
        volume = part.dimensions.x * part.dimensions.y * part.dimensions.z

        part_data.append({
            'object': part,
            'center_z': center_z,
            'min_z': min_z,
            'max_z': max_z,
            'volume': volume,
            'dimensions': part.dimensions
        })

    # Sort by Z position (top to bottom)
    part_data.sort(key=lambda x: x['center_z'], reverse=True)

    # Jhumka part names
    jhumka_names = [
        "Hook_EarWire",
        "Top_Cap",
        "Upper_Dome",
        "Mid_Body",
        "Bell_Skirt",
        "Lower_Band",
        "Danglers",
        "Base_Pendants",
    ]

    named_parts = []
    for i, data in enumerate(part_data):
        obj = data['object']

        # Determine part type
        if len(part_data) <= len(jhumka_names):
            name_idx = min(i, len(jhumka_names) - 1)
            name = jhumka_names[name_idx]
        elif data['volume'] < 0.01:
            name = f"Bead_{i:02d}"
        elif i == 0:
            name = "Dome_Top"
        elif i == len(part_data) - 1:
            name = "Hook_Base"
        else:
            name = f"Part_{i:02d}"

        obj.name = name
        named_parts.append(obj)
        print(f"  {name}: Volume={data['volume']:.4f}, Z={data['center_z']:.2f}")

    return named_parts


def export_parts(parts, output_dir):
    """Export each part as separate STL"""
    os.makedirs(output_dir, exist_ok=True)

    exported_files = []
    for part in parts:
        # Select only this part
        bpy.ops.object.select_all(action='DESELECT')
        part.select_set(True)
        bpy.context.view_layer.objects.active = part

        # Export
        output_path = os.path.join(output_dir, f"{part.name}.stl")
        # Blender 5.x uses wm.stl_export, older uses export_mesh.stl
        if hasattr(bpy.ops.wm, 'stl_export'):
            bpy.ops.wm.stl_export(
                filepath=output_path,
                export_selected_objects=True,
                ascii_format=False
            )
        else:
            bpy.ops.export_mesh.stl(
                filepath=output_path,
                use_selection=True,
                ascii=False
            )
        exported_files.append({
            "name": part.name,
            "filename": f"{part.name}.stl",
            "vertices": len(part.data.vertices),
            "faces": len(part.data.polygons),
        })
        print(f"✓ Exported: {output_path}")

    return exported_files


def main():
    print("=" * 60)
    print("BLENDER JHUMKA PART SEPARATOR")
    print("=" * 60)

    # Get absolute path
    script_dir = os.path.dirname(os.path.abspath(__file__))
    stl_path = os.path.join(script_dir, INPUT_STL) if not os.path.isabs(INPUT_STL) else INPUT_STL
    output_path = os.path.join(script_dir, OUTPUT_DIR) if not os.path.isabs(OUTPUT_DIR) else OUTPUT_DIR

    if not os.path.exists(stl_path):
        error_result = {"error": f"STL file not found: {stl_path}"}
        print(f"RESULT_JSON:{json.dumps(error_result)}")
        sys.exit(1)

    print(f"\n1. Loading STL: {stl_path}")
    clear_scene()

    # Import STL (Blender 5.x uses wm.stl_import, older uses import_mesh.stl)
    if hasattr(bpy.ops.wm, 'stl_import'):
        bpy.ops.wm.stl_import(filepath=stl_path)
    else:
        bpy.ops.import_mesh.stl(filepath=stl_path)
    imported_obj = bpy.context.selected_objects[0]
    print(f"   Imported: {imported_obj.name}")
    print(f"   Vertices: {len(imported_obj.data.vertices)}")
    print(f"   Faces: {len(imported_obj.data.polygons)}")

    print(f"\n2. Separating into parts...")
    parts = separate_by_material_zones(imported_obj)
    print(f"   Found {len(parts)} parts")

    print(f"\n3. Analyzing and naming parts...")
    named_parts = analyze_and_name_parts(parts)

    print(f"\n4. Exporting parts to: {output_path}")
    exported_files = export_parts(named_parts, output_path)

    # Output JSON result for the Flask API to parse
    result = {
        "success": True,
        "total_parts": len(exported_files),
        "output_dir": output_path,
        "parts": exported_files,
    }
    print(f"\nRESULT_JSON:{json.dumps(result)}")

    print("\n" + "=" * 60)
    print(f"✓ SUCCESS! Exported {len(exported_files)} parts")
    print("=" * 60)


if __name__ == "__main__":
    main()
