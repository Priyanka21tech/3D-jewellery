filepath = r'd:\stl_to_png\static\viewer3d.js'

with open(filepath, 'rb') as f:
    content = f.read().decode('utf-8')

# Add capturePartThumbnail method before resize()
thumbnail_method = '''    /* ========== Capture a Single Part Thumbnail ========== */\r
    capturePartThumbnail(partIndex, size = 200) {\r
        if (partIndex < 0 || partIndex >= this.parts.length) return null;\r
        const savedVisibility = this.parts.map(p => p.visible);\r
        const savedPos = this.camera.position.clone();\r
        const savedTarget = this.controls.target.clone();\r
        const savedAspect = this.camera.aspect;\r
        this.parts.forEach((p, i) => { p.visible = (i === partIndex); });\r
        const part = this.parts[partIndex];\r
        part.geometry.computeBoundingBox();\r
        const box = part.geometry.boundingBox;\r
        const partCenter = new THREE.Vector3();\r
        box.getCenter(partCenter);\r
        const partSphere = box.getBoundingSphere(new THREE.Sphere());\r
        const partRadius = partSphere.radius;\r
        this.camera.aspect = 1;\r
        this.camera.updateProjectionMatrix();\r
        const dist = partRadius * 3.0;\r
        this.camera.position.set(\r
            partCenter.x + dist * 0.6,\r
            partCenter.y + dist * 0.3,\r
            partCenter.z + dist * 0.8\r
        );\r
        this.camera.lookAt(partCenter);\r
        const rt = new THREE.WebGLRenderTarget(size, size);\r
        this.renderer.setRenderTarget(rt);\r
        this.renderer.render(this.scene, this.camera);\r
        this.renderer.setRenderTarget(null);\r
        const pixels = new Uint8Array(size * size * 4);\r
        this.renderer.readRenderTargetPixels(rt, 0, 0, size, size, pixels);\r
        rt.dispose();\r
        const canvas = document.createElement('canvas');\r
        canvas.width = size;\r
        canvas.height = size;\r
        const ctx = canvas.getContext('2d');\r
        const imageData = ctx.createImageData(size, size);\r
        for (let y = 0; y < size; y++) {\r
            for (let x = 0; x < size; x++) {\r
                const srcIdx = ((size - 1 - y) * size + x) * 4;\r
                const dstIdx = (y * size + x) * 4;\r
                imageData.data[dstIdx] = pixels[srcIdx];\r
                imageData.data[dstIdx + 1] = pixels[srcIdx + 1];\r
                imageData.data[dstIdx + 2] = pixels[srcIdx + 2];\r
                imageData.data[dstIdx + 3] = pixels[srcIdx + 3];\r
            }\r
        }\r
        ctx.putImageData(imageData, 0, 0);\r
        this.parts.forEach((p, i) => { p.visible = savedVisibility[i]; });\r
        this.camera.aspect = savedAspect;\r
        this.camera.updateProjectionMatrix();\r
        this.camera.position.copy(savedPos);\r
        this.controls.target.copy(savedTarget);\r
        this.camera.lookAt(savedTarget);\r
        this.controls.update();\r
        return canvas.toDataURL('image/png');\r
    }\r
\r
'''

content = content.replace(
    '    /* ========== Resize ========== */\r\n',
    thumbnail_method + '    /* ========== Resize ========== */\r\n'
)

with open(filepath, 'wb') as f:
    f.write(content.encode('utf-8'))

print("Done! capturePartThumbnail method added.")
