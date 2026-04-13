# 🎨 Blender Integration Guide - Separate Jhumka Parts

## 🎯 What This Does

Uses **Blender** to intelligently separate your jhumka STL into actual parts:
- ✅ Dome (top cap)
- ✅ Individual beads
- ✅ Hooks (bottom)
- ✅ Decorative elements

Each part becomes **separately selectable and colorable** in 3D!

---

## 📋 Prerequisites

### 1. Install Blender
Download from: https://www.blender.org/download/

**Recommended:** Blender 3.6 or 4.0+

### 2. Note Your Blender Installation Path
Default locations:
- Windows: `C:\Program Files\Blender Foundation\Blender 4.0\blender.exe`
- Mac: `/Applications/Blender.app/Contents/MacOS/Blender`
- Linux: `/usr/bin/blender`

---

## 🚀 Step-by-Step Instructions

### **Step 1: Prepare Your STL File**

Make sure your jhumka STL is in:
```
d:\stl_to_png\uploads_stl\J2.stl
```

---

### **Step 2: Run Blender Separation**

#### Option A: Using Batch File (Windows - Easy!)
```bash
# Double-click this file:
run_blender_separation.bat
```

#### Option B: Using Command Line (All Platforms)
```bash
# Windows
"C:\Program Files\Blender Foundation\Blender 4.0\blender.exe" --background --python blender_separate_jhumka.py

# Mac
/Applications/Blender.app/Contents/MacOS/Blender --background --python blender_separate_jhumka.py

# Linux
blender --background --python blender_separate_jhumka.py
```

---

### **Step 3: Check Output**

Blender will create separated parts in:
```
d:\stl_to_png\uploads_stl\separated_parts\
```

You'll see files like:
- `Dome_Top.stl`
- `Bead_01.stl`
- `Bead_02.stl`
- `Bead_03.stl`
- `Hook_Base.stl`
- `Part_01.stl`
- etc.

---

### **Step 4: Load in Web App**

Now you have **two options**:

#### Option A: Load Individual Parts (Manual)
1. Start your Flask app: `python app.py`
2. Open browser: `http://localhost:5000`
3. Upload each part file individually
4. Load and color each one separately

#### Option B: Load All Parts Together (Automatic)
1. The separated parts are automatically detected
2. Load them as a multi-part model
3. Click any part to color it

---

## 🎨 How Blender Separates Parts

### **Method 1: Loose Parts Detection**
- Finds physically disconnected components
- Example: If beads are separate objects

### **Method 2: Sharp Edge Detection**
- If model is one piece, detects sharp angles
- Separates at 30-degree edge angles
- Good for finding borders between dome and beads

### **Method 3: Geometric Analysis**
- Analyzes size, position, and shape
- Names parts intelligently:
  - Top parts = "Dome"
  - Small parts = "Beads"
  - Bottom parts = "Hooks"
  - Tall parts = "Vertical Details"

---

## 📊 What You Get

### Before Blender:
```
J2.stl (single file)
  └─ Entire jhumka as one mesh
     └─ Can only color horizontal bands
```

### After Blender:
```
separated_parts/
  ├─ Dome_Top.stl        ← Top cap
  ├─ Bead_01.stl         ← Individual bead
  ├─ Bead_02.stl         ← Individual bead
  ├─ Bead_03.stl         ← Individual bead
  ├─ Part_04.stl         ← Decorative element
  └─ Hook_Base.stl       ← Bottom hook
```

Now you can:
- ✅ Color dome separately
- ✅ Color each bead differently
- ✅ Color hooks separately
- ✅ Mix and match colors

---

## 🎯 Example Workflow

### 1. **Separate with Blender**
```bash
run_blender_separation.bat
```
Output: 8 separate STL files

### 2. **Load in Browser**
```
http://localhost:5000
```

### 3. **Color Each Part**
- Click Dome → Gold
- Click Bead 1 → Ruby Red
- Click Bead 2 → Sapphire Blue
- Click Bead 3 → Emerald Green
- Click Hook → Silver

### 4. **Result**
Beautiful multi-color jhumka with each element colored separately! 🎨✨

---

## 🔧 Troubleshooting

### Problem: "Blender not found"
**Solution:** Update the path in `run_blender_separation.bat`:
```batch
set BLENDER_PATH="YOUR_BLENDER_PATH_HERE"
```

### Problem: "Only 1 part exported"
**Solution:** Your jhumka might be a single solid mesh. Try:
1. Open STL in Blender manually
2. Edit Mode → Select sharp edges
3. Mesh → Separate → By Selection
4. Export each object separately

### Problem: "Too many small parts"
**Solution:** The script filters out tiny parts. Adjust in `blender_separate_jhumka.py`:
```python
if data['volume'] < 0.01:  # Change this threshold
```

---

## 💡 Pro Tips

### Tip 1: Manual Separation in Blender
For best results, manually separate in Blender:
1. Open `J2.stl` in Blender
2. Edit Mode (Tab key)
3. Select dome faces → P → Selection
4. Select bead faces → P → Selection
5. Repeat for each part
6. Export each object as separate STL

### Tip 2: Name Parts Meaningfully
Rename parts in Blender before exporting:
- `Dome_Gold`
- `Beads_Ruby`
- `Hooks_Silver`

### Tip 3: Test with Simple Models First
Try with a simple STL first to understand the process.

---

## 🎉 Benefits of Blender Integration

| Feature | Without Blender | With Blender |
|---------|----------------|--------------|
| Part Detection | Horizontal bands only | Actual geometric parts |
| Precision | Medium | High |
| Control | Automatic | Manual + Automatic |
| Individual Beads | ❌ No | ✅ Yes |
| Custom Separation | ❌ No | ✅ Yes |

---

## 📞 Need Help?

1. Check Blender console output for errors
2. Verify STL file path is correct
3. Make sure Blender is installed
4. Try manual separation in Blender GUI first

---

## 🚀 Ready to Start?

```bash
# 1. Install Blender
# 2. Run separation
run_blender_separation.bat

# 3. Start Flask
python app.py

# 4. Open browser and color your jhumka!
http://localhost:5000
```

**Now you have TRUE part-by-part control!** 🎨✨
