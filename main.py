##View Definitions (Camera Positions)

import numpy as np
import trimesh
import pyrender
from PIL import Image
import os

# Load STL
mesh = trimesh.load('images/Stanford_Bunny_sample.stl')

# Normalize mesh (center + scale)
mesh.apply_translation(-mesh.center_mass)
scale = 1.0 / max(mesh.extents)
mesh.apply_scale(scale)

# Convert to pyrender mesh
pyrender_mesh = pyrender.Mesh.from_trimesh(mesh)

# Scene setup
scene = pyrender.Scene(bg_color=[1.0, 1.0, 1.0, 0.0], ambient_light=[0.2, 0.2, 0.2]) # White/Transparent
scene.add(pyrender_mesh)

# Add lights
light = pyrender.DirectionalLight(color=[1.0, 1.0, 1.0], intensity=15.0)

# Camera
camera = pyrender.PerspectiveCamera(yfov=np.pi / 3.0)

# Distance from object
d = 2.5

# View definitions
views = {
    "front":      [0, 0, d],
    "back":       [0, 0, -d],
    "left":       [-d, 0, 0],
    "right":      [d, 0, 0],
    "top":        [0, d, 0],
    "isometric":  [d, d, d],
}

# Renderer
# renderer = pyrender.OffscreenRenderer(800, 600)
renderer = pyrender.OffscreenRenderer(1024, 1024)

# Create output folder
os.makedirs('output', exist_ok=True)

def get_camera_pose(position):
    position = np.array(position)
    target = np.array([0, 0, 0])
    up = np.array([0, 1, 0])

    z = (position - target)
    z_norm = np.linalg.norm(z)
    if z_norm == 0:
        return np.eye(4)
    z /= z_norm

    # If z and up are parallel, cross product is zero. 
    # Use a different up vector in this case.
    if np.abs(np.dot(up, z)) > 0.99:
        up = np.array([0, 0, 1])

    x = np.cross(up, z)
    x_norm = np.linalg.norm(x)
    if x_norm == 0:
        return np.eye(4)
    x /= x_norm

    y = np.cross(z, x)

    pose = np.eye(4)
    pose[:3, 0] = x
    pose[:3, 1] = y
    pose[:3, 2] = z
    pose[:3, 3] = position

    return pose

# Render all views
for name, pos in views.items():
    cam_pose = get_camera_pose(pos)

    cam_node = scene.add(camera, pose=cam_pose)
    light_node = scene.add(light, pose=cam_pose)

    color, _ = renderer.render(scene)

    out_path = os.path.join('output', f"{name}.png")
    Image.fromarray(color).save(out_path)
    print(f"{out_path} saved")

    scene.remove_node(cam_node)
    scene.remove_node(light_node)

renderer.delete()