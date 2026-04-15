import re

# ============================================
# Fix app.js - event propagation + parts strip
# ============================================
filepath = r'd:\stl_to_png\static\app.js'

with open(filepath, 'r', encoding='utf-8') as f:
    content = f.read()

# FIX 1: Add e.stopPropagation() to parts strip card click handler
# This prevents the document-level click handler from immediately closing the popup
old_card_click = """                // Click card → select part in 3D + show color picker
                card.addEventListener('click', (e) => {
                    if (e.target.classList.contains('part-card-color-input')) return;
                    // Select in 3D viewer
                    if (viewer3d && viewer3d.parts[idx]) {
                        viewer3d.selectPart(idx);
                        selectedPart3D = viewer3d.parts[idx];
                        syncPartSelection(idx);
                        showColorPickerPopup(viewer3d.parts[idx]);
                    }
                    // Highlight this card
                    partsStripCards.forEach(c => c.classList.remove('selected'));
                    card.classList.add('selected');
                });"""

new_card_click = """                // Click card → select part in 3D + show color picker
                card.addEventListener('click', (e) => {
                    e.stopPropagation(); // Prevent document handler from closing popup
                    if (e.target.classList.contains('part-card-color-input')) return;
                    // Select in 3D viewer
                    if (viewer3d && viewer3d.parts[idx]) {
                        viewer3d.selectPart(idx);
                        selectedPart3D = viewer3d.parts[idx];
                        syncPartSelection(idx);
                        showColorPickerPopup(viewer3d.parts[idx]);
                    }
                    // Highlight this card
                    partsStripCards.forEach(c => c.classList.remove('selected'));
                    card.classList.add('selected');
                });"""

content = content.replace(old_card_click, new_card_click)

# FIX 2: Update the document click handler to also allow clicks in parts strip and parts manager
old_doc_handler = """    // Close popup when clicking outside
    document.addEventListener('click', (e) => {
        if (colorPickerPopup && !colorPickerPopup.contains(e.target) && !threejsContainer.contains(e.target)) {
            hideColorPickerPopup();
            if (viewer3d) viewer3d._deselectPart();
        }
    });"""

new_doc_handler = """    // Close popup when clicking outside (but NOT when clicking parts strip or parts manager)
    document.addEventListener('click', (e) => {
        if (!colorPickerPopup) return;
        const inPopup = colorPickerPopup.contains(e.target);
        const in3D = threejsContainer.contains(e.target);
        const inStrip = partsStripContainer && partsStripContainer.contains(e.target);
        const inManager = partsManager && partsManager.contains(e.target);
        if (!inPopup && !in3D && !inStrip && !inManager) {
            hideColorPickerPopup();
            if (viewer3d) viewer3d._deselectPart();
        }
    });"""

content = content.replace(old_doc_handler, new_doc_handler)

# FIX 3: Also add e.stopPropagation() to the parts list card header click handler
old_header_click = """            // Header click → select in 3D + expand
            card.querySelector('.part-card-header').addEventListener('click', (e) => {
                if (e.target.classList.contains('part-card-picker')) return;
                if (viewer3d) viewer3d.selectPartByIndex(idx);"""

new_header_click = """            // Header click → select in 3D + expand
            card.querySelector('.part-card-header').addEventListener('click', (e) => {
                e.stopPropagation(); // Prevent document handler from closing popup
                if (e.target.classList.contains('part-card-picker')) return;
                if (viewer3d) viewer3d.selectPartByIndex(idx);"""

content = content.replace(old_header_click, new_header_click)

with open(filepath, 'w', encoding='utf-8') as f:
    f.write(content)

print("app.js: Fixed event propagation and document click handler")


# ============================================
# Fix style.css - Move parts strip to RIGHT side
# ============================================
css_path = r'd:\stl_to_png\static\style.css'

with open(css_path, 'r', encoding='utf-8') as f:
    css = f.read()

# Replace parts strip container positioning from top-horizontal to right-vertical
old_strip_css = """.parts-strip-container {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    z-index: 20;
    background: rgba(12, 14, 20, 0.92);
    backdrop-filter: blur(16px);
    border-bottom: 1px solid rgba(167, 139, 250, 0.2);
    border-radius: var(--radius-lg) var(--radius-lg) 0 0;
    animation: slideDown 0.4s ease-out;
}

@keyframes slideDown {
    from { transform: translateY(-100%); opacity: 0; }
    to { transform: translateY(0); opacity: 1; }
}"""

new_strip_css = """.parts-strip-container {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: 130px;
    z-index: 20;
    background: rgba(12, 14, 20, 0.92);
    backdrop-filter: blur(16px);
    border-left: 1px solid rgba(167, 139, 250, 0.2);
    border-radius: 0 var(--radius-lg) var(--radius-lg) 0;
    animation: slideRight 0.4s ease-out;
    display: flex;
    flex-direction: column;
    overflow: hidden;
}

@keyframes slideRight {
    from { transform: translateX(100%); opacity: 0; }
    to { transform: translateX(0); opacity: 1; }
}"""

css = css.replace(old_strip_css, new_strip_css)

# Update parts strip header for vertical layout
old_strip_header = """.parts-strip-header {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 18px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.06);
}"""

new_strip_header = """.parts-strip-header {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 10px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.06);
    flex-shrink: 0;
}"""

css = css.replace(old_strip_header, new_strip_header)

# Update strip title size for narrow panel
old_strip_title = """.parts-strip-title {
    font-size: 0.82rem;
    font-weight: 700;
    color: var(--text-primary);
    letter-spacing: -0.01em;
}"""

new_strip_title = """.parts-strip-title {
    font-size: 0.68rem;
    font-weight: 700;
    color: var(--text-primary);
    letter-spacing: -0.01em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}"""

css = css.replace(old_strip_title, new_strip_title)

# Update scroll from horizontal to vertical
old_scroll = """.parts-strip-scroll {
    display: flex;
    gap: 10px;
    padding: 12px 18px;
    overflow-x: auto;
    overflow-y: hidden;
    scroll-behavior: smooth;
    scrollbar-width: thin;
    scrollbar-color: rgba(167, 139, 250, 0.3) transparent;
}"""

new_scroll = """.parts-strip-scroll {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px;
    overflow-x: hidden;
    overflow-y: auto;
    scroll-behavior: smooth;
    scrollbar-width: thin;
    scrollbar-color: rgba(167, 139, 250, 0.3) transparent;
    flex: 1;
}"""

css = css.replace(old_scroll, new_scroll)

# Update scrollbar for vertical
old_scrollbar = """.parts-strip-scroll::-webkit-scrollbar {
    height: 4px;
}"""

new_scrollbar = """.parts-strip-scroll::-webkit-scrollbar {
    width: 4px;
}"""

css = css.replace(old_scrollbar, new_scrollbar)

# Update part card for vertical layout (full width instead of fixed 100px)
old_card_css = """/* Individual Part Card */
.part-card {
    flex-shrink: 0;
    width: 100px;
    background: rgba(255, 255, 255, 0.04);
    border: 2px solid rgba(255, 255, 255, 0.08);
    border-radius: 12px;
    overflow: hidden;
    cursor: pointer;
    transition: all 0.25s ease;
    position: relative;
}

.part-card:hover {
    border-color: rgba(167, 139, 250, 0.5);
    transform: translateY(-3px);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
}"""

new_card_css = """/* Individual Part Card */
.parts-strip-scroll .part-card {
    flex-shrink: 0;
    width: 100%;
    background: rgba(255, 255, 255, 0.04);
    border: 2px solid rgba(255, 255, 255, 0.08);
    border-radius: 10px;
    overflow: hidden;
    cursor: pointer;
    transition: all 0.25s ease;
    position: relative;
}

.parts-strip-scroll .part-card:hover {
    border-color: rgba(167, 139, 250, 0.5);
    transform: translateY(-2px);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
}"""

css = css.replace(old_card_css, new_card_css)

# Update thumbnail height for compact view
old_thumb = """.part-card-thumbnail {
    width: 100%;
    height: 80px;
    background: rgba(0, 0, 0, 0.3);
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;
    overflow: hidden;
}"""

new_thumb = """.part-card-thumbnail {
    width: 100%;
    height: 70px;
    background: rgba(0, 0, 0, 0.3);
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;
    overflow: hidden;
}"""

css = css.replace(old_thumb, new_thumb)

with open(css_path, 'w', encoding='utf-8') as f:
    f.write(css)

print("style.css: Moved parts strip to right side of viewport")
print("\nAll fixes applied successfully!")
