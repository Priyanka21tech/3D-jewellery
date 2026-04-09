import bpy
import os
import bmesh

# Configuration
STL_PATH = "uploads_stl/J2.stl"  # Your jhumka STL file
SEPARATE_BY_MATERIAL = True
AUTO_SMOOTH = True
SHADE_SMOOTH = True

def clear_scene():
    """Remove all objects from scene"""
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()

def create_material(name, color):
    """Create a simple material with color"""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs['Base Color'].default_value = color
    bsdf.inputs['Metallic'].default_value = 0.9
    bsdf.inputs['Roughness'].default_value = 0.1
    return mat

def separate_and_organize(obj):
    """Separate loose parts and organize in collections"""
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    
    # Separate by loose parts
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.separate(type='LOOSE')
    bpy.ops.object.mode_set(mode='OBJECT')
    
    parts = bpy.context.selected_objects
    
    # Create collection for jhumka parts
    collection = bpy.data.collections.new("Jhumka_Parts")
    bpy.context.scene.collection.children.link(collection)
    
    # Organize and assign materials
    colors = [
        (1.0, 0.85, 0.52, 1.0),  # Gold
        (0.98, 0.98, 1.0, 1.0),  # Silver
        (1.0, 0.72, 0.62, 1.0),  # Rose Gold
        (0.95, 0.95, 1.0, 1.0),  # Diamond
    ]
    
    for i, part in enumerate(parts):
        # Rename
        part.name = f"Jhumka_Part_{i+1:02d}"
        
        # Move to collection
        for coll in part.users_collection:
            coll.objects.unlink(part)
        collection.objects.link(part)
        
        # Assign material
        if SEPARATE_BY_MATERIAL:
            mat = create_material(f"Material_{i+1:02d}", colors[i % len(colors)])
            if part.data.materials:
                part.data.materials[0] = mat
            else:
                part.data.materials.append(mat)
        
        # Smooth shading
        if SHADE_SMOOTH:
            bpy.context.view_layer.objects.active = part
            bpy.ops.object.shade_smooth()
        
        if AUTO_SMOOTH:
            part.data.use_auto_smooth = True
            part.data.auto_smooth_angle = 0.523599  # 30 degrees
        
        print(f"✓ {part.name}: {len(part.data.vertices)} verts, {len(part.data.polygons)} faces")
    
    return parts

def analyze_parts(parts):
    """Print analysis of separated parts"""
    print("\n" + "="*60)
    print(f"JHUMKA ANALYSIS - {len(parts)} Parts Detected")
    print("="*60)
    
    for part in sorted(parts, key=lambda p: len(p.data.vertices), reverse=True):
        verts = len(part.data.vertices)
        faces = len(part.data.polygons)
        bounds = part.dimensions
        print(f"{part.name:20s} | V:{verts:6d} F:{faces:6d} | Size: {bounds.x:.2f}×{bounds.y:.2f}×{bounds.z:.2f}")
    
    print("="*60)

# Main execution
print("Loading STL file...")
clear_scene()

stl_file = os.path.abspath(STL_PATH)
if not os.path.exists(stl_file):
    print(f"ERROR: File not found: {stl_file}")
else:
    # Import STL
    bpy.ops.import_mesh.stl(filepath=stl_file)
    imported_obj = bpy.context.selected_objects[0]
    
    print(f"Imported: {imported_obj.name}")
    print("Separating parts...")
    
    # Separate and organize
    parts = separate_and_organize(imported_obj)
    
    # Analysis
    analyze_parts(parts)
    
    print("\n✓ Complete! Select parts in Outliner > Jhumka_Parts collection")
    print("  - Each part has unique color for identification")
    print("  - Click any part in 3D view to select it")
