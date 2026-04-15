filepath = r'd:\stl_to_png\static\viewer3d.js'

with open(filepath, 'rb') as f:
    content = f.read().decode('utf-8')

# Add selectPart(index) public method as an alias for selectPartByIndex
old = '    /* ========== Select Part by Index (from UI panel) ========== */\r\n    selectPartByIndex(index) {'
new = '    /* ========== Public: select part by index ========== */\r\n    selectPart(index) {\r\n        if (index >= 0 && index < this.parts.length) {\r\n            this._selectPart(this.parts[index]);\r\n        }\r\n    }\r\n\r\n    /* ========== Select Part by Index (from UI panel) ========== */\r\n    selectPartByIndex(index) {'

content = content.replace(old, new)

with open(filepath, 'wb') as f:
    f.write(content.encode('utf-8'))

print("Done! selectPart method added.")
