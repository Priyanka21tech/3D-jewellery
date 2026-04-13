# ✅ Server-Side Blender - Installation Checklist

## 📋 Quick Setup (5 Minutes)

### ☐ Step 1: Install Blender
- Download: https://www.blender.org/download/
- Install to default location
- Version: 3.6 or 4.0+

### ☐ Step 2: Verify Installation
```bash
# Windows
"C:\Program Files\Blender Foundation\Blender 4.0\blender.exe" --version

# Should show: Blender 4.0.0
```

### ☐ Step 3: Check app.py
- Open `app.py`
- Find `/api/separate-stl` endpoint
- Should be there (I added it)

### ☐ Step 4: Add Frontend Script
Add to `templates/index.html` before `</body>`:
```html
<script src="/static/blender_integration.js"></script>
```

### ☐ Step 5: Restart Flask
```bash
python app.py
```

### ☐ Step 6: Test
1. Open: http://localhost:5000
2. Select J2.stl
3. Check "Use Blender Separation" (if checkbox appears)
4. Click "Load 3D Model"
5. Wait 5-30 seconds
6. Should see: "Blender separated into X parts"

---

## ✅ Done!

If all steps work, you have server-side Blender integration! 🎉

---

## 🚨 If Something Fails

### Checkbox doesn't appear?
- Add `blender_integration.js` to HTML
- Refresh browser (Ctrl+F5)

### "Blender not found" error?
- Check Blender installation path
- Update `blender_paths` in `app.py`

### Takes too long?
- Normal for first time (5-30 seconds)
- Next time will be faster (cached)

### Only 1 part found?
- Your STL might be single mesh
- This is normal, Blender tried its best

---

## 📞 Need Help?

Check `SERVER_BLENDER_GUIDE.md` for detailed troubleshooting!
