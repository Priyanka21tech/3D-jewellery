import re

filepath = r'd:\stl_to_png\static\viewer3d.js'

with open(filepath, 'rb') as f:
    content = f.read().decode('utf-8')

# 1. Add NEUTRAL_COLOR constant before PART_COLORS
content = content.replace(
    '/* Distinct part colors for visual differentiation */',
    '/* Neutral color for all parts initially - users click to assign colors */\r\nconst NEUTRAL_COLOR = [0.75, 0.75, 0.75]; // Silver gray\r\n\r\n/* Distinct part colors (used only for Randomize feature) */'
)

# 2. In loadSTL - replace auto-coloring with neutral color
content = content.replace(
    '                // ALWAYS use distinct colors for height zones\r\n                const partColor = PART_COLORS[idx % PART_COLORS.length];\r\n\r\n                console.log(`[Viewer3D] Part ${idx}: color = [${partColor.join(\', \')}]`);',
    '                // Use neutral color - users click to assign colors\r\n                const partColor = NEUTRAL_COLOR;\r\n\r\n                console.log(`[Viewer3D] Part ${idx}: neutral color (click to change)`);'
)

# 3. In loadSTL - fix originalColor to use spread
content = content.replace(
    '                partMesh.userData.originalColor = partColor;\r\n                this.scene.add(partMesh);\r\n                this.parts.push(partMesh);\r\n            });\r\n        } else {',
    '                partMesh.userData.originalColor = [...partColor];\r\n                this.scene.add(partMesh);\r\n                this.parts.push(partMesh);\r\n            });\r\n        } else {'
)

# 4. In loadGLB - replace auto-coloring with neutral color
old_glb = """            // Use the color from Blender's material, or assign a distinct color\r
            let partColor;\r
            if (mesh.material && mesh.material.color) {\r
                partColor = [mesh.material.color.r, mesh.material.color.g, mesh.material.color.b];\r
            } else {\r
                partColor = PART_COLORS[idx % PART_COLORS.length];\r
            }"""

new_glb = """            // Use neutral color for all parts - users click to assign colors\r
            const partColor = [...NEUTRAL_COLOR];"""

content = content.replace(old_glb, new_glb)

# 5. In loadGLB - update console.log
content = content.replace(
    'console.log(`[Viewer3D]   Part ${idx}: "${partMesh.userData.partName}" (${geom.attributes.position.count} verts)`);',
    'console.log(`[Viewer3D]   Part ${idx}: "${partMesh.userData.partName}" neutral color (${geom.attributes.position.count} verts)`);'
)

# 6. In loadSeparatedParts - replace PART_COLORS with NEUTRAL_COLOR
content = content.replace(
    '            const partColor = PART_COLORS[idx % PART_COLORS.length];\r\n            const mat = new THREE.MeshPhysicalMaterial({\r\n                color: new THREE.Color(partColor[0], partColor[1], partColor[2]),\r\n                metalness: def.metalness,',
    '            const partColor = [...NEUTRAL_COLOR];\r\n            const mat = new THREE.MeshPhysicalMaterial({\r\n                color: new THREE.Color(partColor[0], partColor[1], partColor[2]),\r\n                metalness: def.metalness,'
)

with open(filepath, 'wb') as f:
    f.write(content.encode('utf-8'))

print("Done! All changes applied successfully.")
