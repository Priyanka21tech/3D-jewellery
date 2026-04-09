import bpy
import os

# Configuration
STL_PATH = "uploads_stl/J2.stl"  # Change to your jhumka STL file
SEPARATE_PARTS = True

# Clear existing objects
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete()

# Import STL
stl_file = os.path.abspath(STL_PATH)
bpy.ops.import_mesh.stl(filepath=stl_file)

# Get imported object
obj = bpy.context.selected_objects[0]
bpy.context.view_layer.objects.active = obj

# Separate by loose parts for individual selection
if SEPARATE_PARTS:
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.separate(type='LOOSE')
    bpy.ops.object.mode_set(mode='OBJECT')
    
    # Name parts for easy identification
    for i, part in enumerate(bpy.context.selected_objects):
        part.name = f"Jhumka_Part_{i+1:02d}"
        print(f"Created: {part.name} ({len(part.data.vertices)} vertices)")

print(f"\nLoaded {len(bpy.context.selected_objects)} parts from {STL_PATH}")
print("You can now select individual parts in the outliner or 3D viewport")
