/**
 * STL Studio – Frontend Application Logic
 * Features: Render STL, Draw-to-select region, AI color editing
 */

document.addEventListener("DOMContentLoaded", () => {
    // --- DOM Refs ---
    const stlSelect      = document.getElementById("stl-select");
    const materialSelect = document.getElementById("material-select");
    const angleSlider    = document.getElementById("angle-slider");
    const pitchSlider    = document.getElementById("pitch-slider");
    const angleValue     = document.getElementById("angle-value");
    const pitchValue     = document.getElementById("pitch-value");
    const resSelect      = document.getElementById("res-select");
    const renderBtn      = document.getElementById("render-btn");
    const downloadBtn    = document.getElementById("download-btn");
    const presetGrid     = document.getElementById("preset-grid");
    const placeholder    = document.getElementById("placeholder");
    const loadingOverlay = document.getElementById("loading-overlay");
    const canvasWrapper  = document.getElementById("canvas-wrapper");
    const renderCanvas   = document.getElementById("rendered-canvas");
    const overlayCanvas  = document.getElementById("overlay-canvas");
    const renderCtx      = renderCanvas.getContext("2d");
    const overlayCtx     = overlayCanvas.getContext("2d");
    const renderInfo     = document.getElementById("render-info");
    const uploadZone     = document.getElementById("upload-zone");
    const uploadInput    = document.getElementById("upload-input");
    const gallery        = document.getElementById("uploaded-gallery");
    const segmentLoader  = document.getElementById("segment-loader");
    const drawModeBadge  = document.getElementById("draw-mode-badge");

    // Edit panel refs
    const editPanel        = document.getElementById("edit-panel");
    const previewCanvas    = document.getElementById("preview-canvas");
    const previewCtx       = previewCanvas.getContext("2d");
    const selectionLabel   = document.getElementById("selection-label");
    const colorPresets     = document.getElementById("color-presets");
    const customColorInput = document.getElementById("custom-color-input");
    const colorHexLabel    = document.getElementById("color-hex-label");
    const applyEditBtn     = document.getElementById("apply-edit-btn");
    const clearSelectionBtn= document.getElementById("clear-selection-btn");
    const aiProcessing     = document.getElementById("ai-processing");

    let currentImageData = null;
    let selectedColor = null;

    // --- Drawing state ---
    let isDrawing = false;
    let drawPoints = [];
    let drawingPath = null;
    let hasSelection = false;

    // --- Init: Load Data ---
    async function init() {
        const [stlFiles, materials, presets] = await Promise.all([
            fetch("/api/stl-files").then(r => r.json()),
            fetch("/api/materials").then(r => r.json()),
            fetch("/api/presets").then(r => r.json()),
        ]);

        stlFiles.forEach(f => {
            const opt = document.createElement("option");
            opt.value = f;
            opt.textContent = f.replace(/\.[^.]+$/, "");
            stlSelect.appendChild(opt);
        });

        materials.forEach(m => {
            const opt = document.createElement("option");
            opt.value = m;
            opt.textContent = m;
            materialSelect.appendChild(opt);
        });

        Object.entries(presets).forEach(([name, { angle, pitch }]) => {
            const btn = document.createElement("button");
            btn.className = "preset-btn";
            btn.textContent = name;
            btn.dataset.angle = angle;
            btn.dataset.pitch = pitch;
            btn.addEventListener("click", () => {
                angleSlider.value = angle;
                pitchSlider.value = pitch;
                angleValue.textContent = `${angle}°`;
                pitchValue.textContent = `${pitch}°`;
                presetGrid.querySelectorAll(".preset-btn").forEach(b => b.classList.remove("active"));
                btn.classList.add("active");
            });
            presetGrid.appendChild(btn);
        });
    }

    // --- Slider labels ---
    angleSlider.addEventListener("input", () => {
        angleValue.textContent = `${angleSlider.value}°`;
        clearPresetActive();
    });
    pitchSlider.addEventListener("input", () => {
        pitchValue.textContent = `${pitchSlider.value}°`;
        clearPresetActive();
    });

    function clearPresetActive() {
        presetGrid.querySelectorAll(".preset-btn").forEach(b => b.classList.remove("active"));
    }

    // --- Render ---
    renderBtn.addEventListener("click", async () => {
        const stlFile = stlSelect.value;
        if (!stlFile) { alert("Please select an STL model first."); return; }

        renderBtn.disabled = true;
        placeholder.style.display = "none";
        loadingOverlay.style.display = "flex";
        renderInfo.textContent = "";
        downloadBtn.style.display = "none";
        overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
        canvasWrapper.style.display = "none";
        clearSelection();

        const startTime = performance.now();

        try {
            const res = await fetch("/api/render", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    stl_file: stlFile,
                    angle: parseFloat(angleSlider.value),
                    pitch: parseFloat(pitchSlider.value),
                    material: materialSelect.value,
                    resolution: parseInt(resSelect.value),
                }),
            });

            const data = await res.json();
            if (data.error) throw new Error(data.error);

            currentImageData = data.image;

            const img = new Image();
            img.onload = () => {
                renderCanvas.width  = img.naturalWidth;
                renderCanvas.height = img.naturalHeight;
                overlayCanvas.width  = img.naturalWidth;
                overlayCanvas.height = img.naturalHeight;
                renderCtx.drawImage(img, 0, 0);
                canvasWrapper.style.display = "block";
                canvasWrapper.style.animation = "fadeInScale 0.5s ease-out";
                drawModeBadge.classList.add("visible");
            };
            img.src = data.image;

            downloadBtn.style.display = "flex";

            const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);
            renderInfo.textContent = `Rendered in ${elapsed}s · ${resSelect.value}×${resSelect.value} · ${materialSelect.value}`;
        } catch (err) {
            renderInfo.textContent = `Error: ${err.message}`;
            placeholder.style.display = "flex";
            canvasWrapper.style.display = "none";
        } finally {
            loadingOverlay.style.display = "none";
            renderBtn.disabled = false;
        }
    });

    // --- Download ---
    downloadBtn.addEventListener("click", () => {
        if (!currentImageData) return;
        const a = document.createElement("a");
        a.href = currentImageData;
        const stlName = stlSelect.value ? stlSelect.value.replace(/\.[^.]+$/, "") : "edited_image";
        a.download = `${stlName}_${Date.now()}.png`;
        a.click();
    });

    // --- Reference Image Upload ---
    uploadZone.addEventListener("click", () => uploadInput.click());
    uploadZone.addEventListener("dragover", (e) => { e.preventDefault(); uploadZone.classList.add("drag-over"); });
    uploadZone.addEventListener("dragleave", () => uploadZone.classList.remove("drag-over"));
    uploadZone.addEventListener("drop", (e) => {
        e.preventDefault();
        uploadZone.classList.remove("drag-over");
        handleFiles(e.dataTransfer.files);
    });
    uploadInput.addEventListener("change", () => handleFiles(uploadInput.files));

    async function handleFiles(files) {
        for (const file of files) {
            const formData = new FormData();
            formData.append("file", file);
            try {
                const res = await fetch("/api/upload", { method: "POST", body: formData });
                const data = await res.json();
                if (data.error) { alert(data.error); continue; }
                addGalleryCard(data.url, data.name);
            } catch (err) {
                alert(`Upload failed: ${err.message}`);
            }
        }
        uploadInput.value = "";
    }

    function addGalleryCard(url, name) {
        const card = document.createElement("div");
        card.className = "gallery-card";
        card.innerHTML = `
            <img src="${url}" alt="${name}" loading="lazy">
            <div class="gallery-card-info">
                <span class="gallery-card-name" title="${name}">${name}</span>
                <button class="gallery-remove-btn" title="Remove">✕</button>
            </div>
        `;
        card.querySelector(".gallery-remove-btn").addEventListener("click", () => {
            card.style.animation = "fadeInScale 0.3s ease-out reverse";
            setTimeout(() => card.remove(), 280);
        });
        gallery.appendChild(card);
    }


    // ===================================================================
    //  OPEN IMAGE — Load any image from device into the center viewport
    // ===================================================================

    const openImageBtn   = document.getElementById("open-image-btn");
    const openImageInput = document.getElementById("open-image-input");
    const openImageName  = document.getElementById("open-image-name");

    openImageBtn.addEventListener("click", () => openImageInput.click());

    openImageInput.addEventListener("change", () => {
        const file = openImageInput.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (e) => {
            const dataUrl = e.target.result;
            clearSelection();

            const img = new Image();
            img.onload = () => {
                renderCanvas.width  = img.naturalWidth;
                renderCanvas.height = img.naturalHeight;
                overlayCanvas.width  = img.naturalWidth;
                overlayCanvas.height = img.naturalHeight;
                renderCtx.drawImage(img, 0, 0);

                currentImageData = dataUrl;

                placeholder.style.display = "none";
                canvasWrapper.style.display = "block";
                canvasWrapper.style.animation = "fadeInScale 0.5s ease-out";
                downloadBtn.style.display = "flex";
                drawModeBadge.classList.add("visible");

                renderInfo.textContent = `Loaded: ${file.name} · ${img.naturalWidth}×${img.naturalHeight}`;
            };
            img.src = dataUrl;

            openImageName.textContent = `📷 ${file.name}`;
            openImageName.style.display = "block";
        };
        reader.readAsDataURL(file);
        openImageInput.value = "";
    });


    // ===================================================================
    //  DRAW-TO-SELECT: Free-draw a circle/outline around a region
    // ===================================================================

    const outlineColorInput = document.getElementById("outline-color-input");
    let outlineColor = outlineColorInput.value;

    outlineColorInput.addEventListener("input", () => {
        outlineColor = outlineColorInput.value;
    });
    outlineColorInput.addEventListener("click", (e) => e.stopPropagation());

    function getCanvasCoords(e) {
        const rect = overlayCanvas.getBoundingClientRect();
        const scaleX = overlayCanvas.width / rect.width;
        const scaleY = overlayCanvas.height / rect.height;
        return {
            x: (e.clientX - rect.left) * scaleX,
            y: (e.clientY - rect.top) * scaleY,
        };
    }

    overlayCanvas.addEventListener("mousedown", (e) => {
        if (!currentImageData || hasSelection) return;
        e.preventDefault();
        isDrawing = true;
        drawPoints = [];
        const pt = getCanvasCoords(e);
        drawPoints.push(pt);
        overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
    });

    overlayCanvas.addEventListener("mousemove", (e) => {
        if (!isDrawing) return;
        const pt = getCanvasCoords(e);
        drawPoints.push(pt);
        drawLiveStroke();
    });

    overlayCanvas.addEventListener("mouseup", () => {
        if (!isDrawing) return;
        isDrawing = false;
        if (drawPoints.length < 10) {
            overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
            drawPoints = [];
            return;
        }
        finalizeSelection();
    });

    overlayCanvas.addEventListener("mouseleave", () => {
        if (isDrawing) {
            isDrawing = false;
            if (drawPoints.length >= 10) {
                finalizeSelection();
            } else {
                overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
                drawPoints = [];
            }
        }
    });

    /** Convert hex color to rgba string */
    function hexToRgba(hex, alpha) {
        const r = parseInt(hex.slice(1, 3), 16);
        const g = parseInt(hex.slice(3, 5), 16);
        const b = parseInt(hex.slice(5, 7), 16);
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }

    /** Draw live freehand stroke while user is drawing */
    function drawLiveStroke() {
        overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
        if (drawPoints.length < 2) return;

        overlayCtx.save();
        overlayCtx.beginPath();
        overlayCtx.moveTo(drawPoints[0].x, drawPoints[0].y);
        for (let i = 1; i < drawPoints.length; i++) {
            overlayCtx.lineTo(drawPoints[i].x, drawPoints[i].y);
        }
        overlayCtx.strokeStyle = hexToRgba(outlineColor, 0.85);
        overlayCtx.lineWidth = 3;
        overlayCtx.lineCap = "round";
        overlayCtx.lineJoin = "round";
        overlayCtx.shadowColor = hexToRgba(outlineColor, 0.5);
        overlayCtx.shadowBlur = 12;
        overlayCtx.stroke();

        // White dashed inner
        overlayCtx.beginPath();
        overlayCtx.moveTo(drawPoints[0].x, drawPoints[0].y);
        for (let i = 1; i < drawPoints.length; i++) {
            overlayCtx.lineTo(drawPoints[i].x, drawPoints[i].y);
        }
        overlayCtx.setLineDash([8, 6]);
        overlayCtx.strokeStyle = "rgba(255, 255, 255, 0.5)";
        overlayCtx.lineWidth = 1.5;
        overlayCtx.shadowBlur = 0;
        overlayCtx.stroke();
        overlayCtx.setLineDash([]);
        overlayCtx.restore();
    }

    /** Finalize the drawn selection path */
    function finalizeSelection() {
        drawingPath = [...drawPoints];
        hasSelection = true;
        drawModeBadge.classList.remove("visible");
        drawFinalizedOverlay();
        generatePreview();
        editPanel.style.display = "block";
        editPanel.style.animation = "fadeInScale 0.4s ease-out";
        renderInfo.textContent = "Region selected – choose a color and apply";
    }

    /** Draw the finalized closed selection outline with fill */
    function drawFinalizedOverlay() {
        overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
        if (!drawingPath || drawingPath.length < 3) return;

        const pts = drawingPath;
        overlayCtx.beginPath();
        overlayCtx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) {
            overlayCtx.lineTo(pts[i].x, pts[i].y);
        }
        overlayCtx.closePath();

        overlayCtx.fillStyle = hexToRgba(outlineColor, 0.12);
        overlayCtx.fill();

        overlayCtx.save();
        overlayCtx.shadowColor = hexToRgba(outlineColor, 0.6);
        overlayCtx.shadowBlur = 14;
        overlayCtx.strokeStyle = hexToRgba(outlineColor, 0.85);
        overlayCtx.lineWidth = 2.5;
        overlayCtx.lineCap = "round";
        overlayCtx.lineJoin = "round";
        overlayCtx.stroke();
        overlayCtx.restore();

        overlayCtx.strokeStyle = "rgba(255, 255, 255, 0.35)";
        overlayCtx.lineWidth = 1;
        overlayCtx.stroke();

        // Marching ants
        overlayCtx.save();
        overlayCtx.setLineDash([6, 4]);
        overlayCtx.lineDashOffset = -performance.now() / 50;
        overlayCtx.strokeStyle = "rgba(255, 255, 255, 0.45)";
        overlayCtx.lineWidth = 1;
        overlayCtx.stroke();
        overlayCtx.setLineDash([]);
        overlayCtx.restore();
    }

    let marchAnimId = null;
    function startMarchingAnts() {
        function animate() {
            if (!hasSelection) return;
            drawFinalizedOverlay();
            marchAnimId = requestAnimationFrame(animate);
        }
        animate();
    }
    function stopMarchingAnts() {
        if (marchAnimId) { cancelAnimationFrame(marchAnimId); marchAnimId = null; }
    }

    /** Generate a cropped preview of the selected region */
    function generatePreview() {
        if (!drawingPath || drawingPath.length < 3) return;

        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const pt of drawingPath) {
            minX = Math.min(minX, pt.x);
            minY = Math.min(minY, pt.y);
            maxX = Math.max(maxX, pt.x);
            maxY = Math.max(maxY, pt.y);
        }
        const pad = 20;
        minX = Math.max(0, minX - pad);
        minY = Math.max(0, minY - pad);
        maxX = Math.min(renderCanvas.width, maxX + pad);
        maxY = Math.min(renderCanvas.height, maxY + pad);

        const cropW = maxX - minX;
        const cropH = maxY - minY;
        previewCanvas.width = cropW;
        previewCanvas.height = cropH;
        previewCtx.drawImage(renderCanvas, minX, minY, cropW, cropH, 0, 0, cropW, cropH);

        previewCtx.save();
        previewCtx.beginPath();
        previewCtx.moveTo(drawingPath[0].x - minX, drawingPath[0].y - minY);
        for (let i = 1; i < drawingPath.length; i++) {
            previewCtx.lineTo(drawingPath[i].x - minX, drawingPath[i].y - minY);
        }
        previewCtx.closePath();
        previewCtx.strokeStyle = hexToRgba(outlineColor, 0.9);
        previewCtx.lineWidth = 2;
        previewCtx.stroke();
        previewCtx.restore();

        selectionLabel.textContent = "Selected Region";
        startMarchingAnts();
    }


    // ===================================================================
    //  COLOR SELECTION
    // ===================================================================

    colorPresets.addEventListener("click", (e) => {
        const swatch = e.target.closest(".color-swatch");
        if (!swatch) return;
        colorPresets.querySelectorAll(".color-swatch").forEach(s => s.classList.remove("selected"));
        swatch.classList.add("selected");
        selectedColor = { hex: swatch.dataset.color, name: swatch.dataset.name };
        applyEditBtn.disabled = false;
    });

    customColorInput.addEventListener("input", () => {
        const hex = customColorInput.value;
        colorHexLabel.textContent = hex;
        colorPresets.querySelectorAll(".color-swatch").forEach(s => s.classList.remove("selected"));
        selectedColor = { hex, name: hex };
        applyEditBtn.disabled = false;
    });


    // ===================================================================
    //  APPLY EDIT — Send ONE image (original + outline) to Gemini
    // ===================================================================

    applyEditBtn.addEventListener("click", async () => {
        if (!hasSelection || !selectedColor || !currentImageData) return;

        applyEditBtn.disabled = true;
        aiProcessing.style.display = "flex";
        segmentLoader.classList.add("active");
        renderInfo.textContent = "AI is processing your edit…";

        try {
            const w = renderCanvas.width;
            const h = renderCanvas.height;

            // Create ONE image: original + the drawn outline on top
            const outlineCanvas = document.createElement("canvas");
            outlineCanvas.width = w;
            outlineCanvas.height = h;
            const octx = outlineCanvas.getContext("2d");

            // Draw original image
            octx.drawImage(renderCanvas, 0, 0);

            // Draw the user's outline on top
            octx.beginPath();
            octx.moveTo(drawingPath[0].x, drawingPath[0].y);
            for (let i = 1; i < drawingPath.length; i++) {
                octx.lineTo(drawingPath[i].x, drawingPath[i].y);
            }
            octx.closePath();
            octx.strokeStyle = outlineColor;
            octx.lineWidth = 4;
            octx.stroke();

            const outlinedImageB64 = outlineCanvas.toDataURL("image/png");

            const res = await fetch("/api/edit-region", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    image_base64: outlinedImageB64,
                    target_color_hex: selectedColor.hex,
                    target_color_name: selectedColor.name,
                    outline_color: outlineColor,
                }),
            });

            const data = await res.json();
            if (data.error) throw new Error(data.error);

            if (data.edited_image) {
                currentImageData = data.edited_image;
                const img = new Image();
                img.onload = () => {
                    renderCtx.clearRect(0, 0, renderCanvas.width, renderCanvas.height);
                    renderCanvas.width = img.naturalWidth;
                    renderCanvas.height = img.naturalHeight;
                    overlayCanvas.width = img.naturalWidth;
                    overlayCanvas.height = img.naturalHeight;
                    renderCtx.drawImage(img, 0, 0);
                    overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
                    renderInfo.textContent = `✨ Color changed to ${selectedColor.name} successfully!`;
                };
                img.src = data.edited_image;
                clearSelection();
            } else {
                renderInfo.textContent = "AI completed but returned no image.";
            }
        } catch (err) {
            renderInfo.textContent = `Edit error: ${err.message}`;
        } finally {
            aiProcessing.style.display = "none";
            segmentLoader.classList.remove("active");
            applyEditBtn.disabled = false;
        }
    });


    // ===================================================================
    //  CLEAR SELECTION
    // ===================================================================

    clearSelectionBtn.addEventListener("click", clearSelection);

    function clearSelection() {
        hasSelection = false;
        drawingPath = null;
        drawPoints = [];
        selectedColor = null;
        stopMarchingAnts();
        overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
        editPanel.style.display = "none";
        colorPresets.querySelectorAll(".color-swatch").forEach(s => s.classList.remove("selected"));
        applyEditBtn.disabled = true;
        if (currentImageData) {
            drawModeBadge.classList.add("visible");
            renderInfo.textContent = "Draw a circle around the area you want to edit";
        }
    }

    // --- Boot ---
    init();
});
