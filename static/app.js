/**
 * STL Studio – Frontend Application Logic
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

    let currentImageData = null;

    // --- Init: Load Data ---
    async function init() {
        const [stlFiles, materials, presets] = await Promise.all([
            fetch("/api/stl-files").then(r => r.json()),
            fetch("/api/materials").then(r => r.json()),
            fetch("/api/presets").then(r => r.json()),
        ]);

        // Populate STL dropdown
        stlFiles.forEach(f => {
            const opt = document.createElement("option");
            opt.value = f;
            opt.textContent = f.replace(/\.[^.]+$/, "");
            stlSelect.appendChild(opt);
        });

        // Populate material dropdown
        materials.forEach(m => {
            const opt = document.createElement("option");
            opt.value = m;
            opt.textContent = m;
            materialSelect.appendChild(opt);
        });

        // Populate preset view buttons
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
                // Highlight active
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

            // Draw onto canvas
            const img = new Image();
            img.onload = () => {
                renderCanvas.width  = img.naturalWidth;
                renderCanvas.height = img.naturalHeight;
                overlayCanvas.width  = img.naturalWidth;
                overlayCanvas.height = img.naturalHeight;
                renderCtx.drawImage(img, 0, 0);
                canvasWrapper.style.display = "block";
                canvasWrapper.style.animation = "fadeInScale 0.5s ease-out";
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
        const stlName = stlSelect.value.replace(/\.[^.]+$/, "");
        a.download = `${stlName}_${angleSlider.value}deg_${pitchSlider.value}pitch.png`;
        a.click();
    });

    // --- Upload ---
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

    // --- Segment on click ---
    let segmentLabel = null;
    let isSegmenting = false;
    let pulseAnimId = null;
    const segmentLoader = document.getElementById("segment-loader");

    // Animated pulsing ring at the click point while waiting
    function startPulseAnim(cx, cy) {
        let frame = 0;
        function animate() {
            frame++;
            const r = 10 + Math.sin(frame * 0.08) * 6;
            const alpha = 0.5 + Math.sin(frame * 0.1) * 0.3;
            overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
            // Outer pulsing ring
            overlayCtx.beginPath();
            overlayCtx.arc(cx, cy, r + 6, 0, Math.PI * 2);
            overlayCtx.strokeStyle = `rgba(167,139,250,${alpha * 0.4})`;
            overlayCtx.lineWidth = 2;
            overlayCtx.stroke();
            // Inner dot
            overlayCtx.beginPath();
            overlayCtx.arc(cx, cy, 5, 0, Math.PI * 2);
            overlayCtx.fillStyle = `rgba(167,139,250,${alpha})`;
            overlayCtx.fill();
            // Crosshair lines
            const len = 14;
            overlayCtx.strokeStyle = `rgba(167,139,250,${alpha * 0.6})`;
            overlayCtx.lineWidth = 1;
            overlayCtx.beginPath();
            overlayCtx.moveTo(cx - len, cy); overlayCtx.lineTo(cx - 8, cy);
            overlayCtx.moveTo(cx + 8, cy);   overlayCtx.lineTo(cx + len, cy);
            overlayCtx.moveTo(cx, cy - len); overlayCtx.lineTo(cx, cy - 8);
            overlayCtx.moveTo(cx, cy + 8);   overlayCtx.lineTo(cx, cy + len);
            overlayCtx.stroke();
            pulseAnimId = requestAnimationFrame(animate);
        }
        animate();
    }

    function stopPulseAnim() {
        if (pulseAnimId) { cancelAnimationFrame(pulseAnimId); pulseAnimId = null; }
    }

    overlayCanvas.addEventListener("click", async (e) => {
        if (!currentImageData || isSegmenting) return;

        const rect = overlayCanvas.getBoundingClientRect();
        const scaleX = overlayCanvas.width  / rect.width;
        const scaleY = overlayCanvas.height / rect.height;
        const clickX = (e.clientX - rect.left) * scaleX;
        const clickY = (e.clientY - rect.top)  * scaleY;

        isSegmenting = true;
        overlayCanvas.style.cursor = "wait";

        // Show loading bar + animated pulse at click point
        segmentLoader.classList.add("active");
        renderInfo.textContent = "Identifying part…";
        startPulseAnim(clickX, clickY);

        try {
            const res = await fetch("/api/segment", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    image_base64: currentImageData,
                    click_x: clickX,
                    click_y: clickY,
                    image_width:  overlayCanvas.width,
                    image_height: overlayCanvas.height,
                }),
            });
            const data = await res.json();

            stopPulseAnim();

            if (data.error) {
                overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
                renderInfo.textContent = `Segment error: ${data.error}`;
                return;
            }
            if (data.part_name === "background" || !data.polygon || data.polygon.length < 3) {
                overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
                renderInfo.textContent = "No part detected at that location.";
                return;
            }

            segmentLabel = data.part_name;
            drawOverlay(data.polygon);
            renderInfo.textContent = `Selected: ${data.part_name}`;
        } catch (err) {
            stopPulseAnim();
            overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
            renderInfo.textContent = `Segment error: ${err.message}`;
        } finally {
            isSegmenting = false;
            overlayCanvas.style.cursor = "crosshair";
            segmentLoader.classList.remove("active");
        }
    });

    function drawOverlay(polygon) {
        overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
        const w = overlayCanvas.width;
        const h = overlayCanvas.height;

        // Convert polygon points from [y,x] 0-1000 scale to canvas pixels
        const pts = polygon.map(([py, px]) => ({
            x: (px / 1000) * w,
            y: (py / 1000) * h,
        }));

        if (pts.length < 3) return;

        // Draw smooth closed path using quadratic curves through midpoints
        overlayCtx.beginPath();
        const first = pts[0];
        const second = pts[1];
        overlayCtx.moveTo((first.x + second.x) / 2, (first.y + second.y) / 2);
        for (let i = 1; i < pts.length; i++) {
            const curr = pts[i];
            const next = pts[(i + 1) % pts.length];
            const mx = (curr.x + next.x) / 2;
            const my = (curr.y + next.y) / 2;
            overlayCtx.quadraticCurveTo(curr.x, curr.y, mx, my);
        }
        // Close back to start
        overlayCtx.quadraticCurveTo(first.x, first.y, (first.x + second.x) / 2, (first.y + second.y) / 2);
        overlayCtx.closePath();

        // Semi-transparent fill
        overlayCtx.fillStyle = "rgba(167,139,250,0.18)";
        overlayCtx.fill();

        // Glowing stroke
        overlayCtx.save();
        overlayCtx.shadowColor = "rgba(167,139,250,0.6)";
        overlayCtx.shadowBlur = 10;
        overlayCtx.strokeStyle = "rgba(167,139,250,0.9)";
        overlayCtx.lineWidth = 2.5;
        overlayCtx.stroke();
        overlayCtx.restore();

        // Second thinner bright stroke on top
        overlayCtx.strokeStyle = "rgba(230,220,255,0.5)";
        overlayCtx.lineWidth = 1;
        overlayCtx.stroke();

        // Label badge
        if (segmentLabel) {
            // Position label near the topmost point of the polygon
            let topPt = pts[0];
            for (const p of pts) { if (p.y < topPt.y) topPt = p; }

            const labelText = segmentLabel;
            overlayCtx.font = "bold 13px Inter, sans-serif";
            const tm = overlayCtx.measureText(labelText);
            const padX = 10, padY = 6;
            const lx = topPt.x - tm.width / 2 - padX;
            const ly = topPt.y - 30;

            // Pill background
            const pillW = tm.width + padX * 2;
            const pillH = 22;
            const pillR = 6;
            overlayCtx.beginPath();
            overlayCtx.roundRect(lx, ly, pillW, pillH, pillR);
            overlayCtx.fillStyle = "rgba(20, 18, 35, 0.85)";
            overlayCtx.fill();
            overlayCtx.strokeStyle = "rgba(167,139,250,0.6)";
            overlayCtx.lineWidth = 1;
            overlayCtx.stroke();

            // Text
            overlayCtx.fillStyle = "#c4b5fd";
            overlayCtx.fillText(labelText, lx + padX, ly + pillH - padY);
        }
    }

    // --- Boot ---
    init();
});
