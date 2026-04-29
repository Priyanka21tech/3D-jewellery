/**
 * STL Studio – Frontend Application Logic
 * Features: Render STL, Draw-to-select region, AI color editing
 */

document.addEventListener("DOMContentLoaded", () => {
    // --- DOM Refs ---
    const stlSelect = document.getElementById("stl-select");
    const materialSelect = document.getElementById("material-select");
    const angleSlider = document.getElementById("angle-slider");
    const pitchSlider = document.getElementById("pitch-slider");
    const angleValue = document.getElementById("angle-value");
    const pitchValue = document.getElementById("pitch-value");
    const sizeSlider = document.getElementById("size-slider");
    const sizeValue = document.getElementById("size-value");
    const resSelect = document.getElementById("res-select");
    const renderBtn = document.getElementById("render-btn");
    const downloadBtn = document.getElementById("download-btn");
    const presetGrid = document.getElementById("preset-grid");
    const placeholder = document.getElementById("placeholder");
    const loadingOverlay = document.getElementById("loading-overlay");
    const canvasWrapper = document.getElementById("canvas-wrapper");
    const renderCanvas = document.getElementById("rendered-canvas");
    const overlayCanvas = document.getElementById("overlay-canvas");
    const renderCtx = renderCanvas.getContext("2d");
    const overlayCtx = overlayCanvas.getContext("2d");
    const renderInfo = document.getElementById("render-info");
    const uploadZone = document.getElementById("upload-zone");
    const uploadInput = document.getElementById("upload-input");
    const gallery = document.getElementById("uploaded-gallery");
    const segmentLoader = document.getElementById("segment-loader");
    const drawModeBadge = document.getElementById("draw-mode-badge");

    // Edit panel refs
    const editPanel = document.getElementById("edit-panel");
    const previewCanvas = document.getElementById("preview-canvas");
    const previewCtx = previewCanvas.getContext("2d");
    const selectionLabel = document.getElementById("selection-label");
    const colorPresets = document.getElementById("color-presets");
    const customColorInput = document.getElementById("custom-color-input");
    const colorHexLabel = document.getElementById("color-hex-label");
    const applyEditBtn = document.getElementById("apply-edit-btn");
    const clearSelectionBtn = document.getElementById("clear-selection-btn");
    const aiProcessing = document.getElementById("ai-processing");

    let currentImageData = null;
    let selectedColor = null;
    let selectedStone = null;     // { name: "ruby" } or { name: "custom", imageB64: "data:..." }
    let customStoneB64 = null;

    // --- 3D Viewer state ---
    let viewer3d = null;
    let viewMode = 'placeholder'; // 'placeholder' | '3d' | '2d'
    let has3DModel = false;       // true when a model is loaded in Three.js
    let currentJewelryGlbUrl = null; // URL of the currently loaded jewelry GLB
    const threejsContainer = document.getElementById("threejs-container");
    const captureBtn = document.getElementById("capture-btn");
    const backTo3dBtn = document.getElementById("back-to-3d-btn");

    // --- 3D Part Selection & Instant Color Change ---
    let colorPickerPopup = null;
    let selectedPart3D = null;

    // --- Parts Manager State ---
    let blenderAvailable = false;
    let currentPartsInfo = [];
    let separationMode = 'auto'; // 'auto', 'height', or 'blender'
    const partsManager = document.getElementById('parts-manager');
    const partsList = document.getElementById('parts-list');
    const partsCountBadge = document.getElementById('parts-count-badge');
    const blenderSeparateBtn = document.getElementById('blender-separate-btn');
    const blenderIndicator = document.getElementById('blender-indicator');
    const blenderStatusText = document.getElementById('blender-status-text');
    const blenderProgress = document.getElementById('blender-progress');
    const blenderProgressText = document.getElementById('blender-progress-text');
    const resetAllColorsBtn = document.getElementById('reset-all-colors-btn');
    const randomizeColorsBtn = document.getElementById('randomize-colors-btn');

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
            addStlOption(f.name, f.source);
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

        // Check Blender availability
        checkBlenderAvailability();
        setupPartsManagerEvents();
    }

    // ===================================================================
    //  BLENDER CHECK
    // ===================================================================
    async function checkBlenderAvailability() {
        try {
            const res = await fetch('/api/check-blender');
            const data = await res.json();
            blenderAvailable = data.available;
            if (data.available) {
                blenderIndicator.classList.add('available');
                blenderStatusText.textContent = data.version || 'Blender Ready';
                blenderSeparateBtn.disabled = false;
            } else {
                blenderIndicator.classList.add('unavailable');
                blenderStatusText.textContent = 'Blender not found';
            }
        } catch {
            blenderIndicator.classList.add('unavailable');
            blenderStatusText.textContent = 'Could not check';
        }
    }

    // ===================================================================
    //  PARTS MANAGER
    // ===================================================================
    function setupPartsManagerEvents() {
        blenderSeparateBtn.addEventListener('click', handleBlenderSeparation);

        resetAllColorsBtn.addEventListener('click', () => {
            if (!viewer3d) return;
            viewer3d.setMaterial(materialSelect.value);
            buildPartsList(viewer3d.getPartsInfo());
            renderInfo.textContent = '\u{1F504} All parts reset';
        });

        randomizeColorsBtn.addEventListener('click', () => {
            if (!viewer3d) return;
            const step = 360 / viewer3d.parts.length;
            viewer3d.parts.forEach((_, i) => {
                const hue = (i * step + Math.random() * 30) % 360;
                viewer3d.setPartColorByIndex(i, parseInt(hslToHex(hue, 70, 55).replace('#', '0x')));
            });
            buildPartsList(viewer3d.getPartsInfo());
            renderInfo.textContent = '\u{1F3B2} Colors randomized!';
        });

        document.querySelectorAll('.sep-mode-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.sep-mode-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                separationMode = btn.dataset.mode;
                const modeNames = { auto: 'Auto-detect', height: 'Height Zones', blender: 'Blender' };
                renderInfo.textContent = `🔧 Separation mode: ${modeNames[separationMode]} — Click "Load 3D Model" to apply`;
            });
        });
    }

    function hslToHex(h, s, l) {
        s /= 100; l /= 100;
        const a = s * Math.min(l, 1 - l);
        const f = n => {
            const k = (n + h / 30) % 12;
            const c = l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
            return Math.round(255 * c).toString(16).padStart(2, '0');
        };
        return `#${f(0)}${f(8)}${f(4)}`;
    }

    function buildPartsList(partsInfo) {
        currentPartsInfo = partsInfo;
        partsList.innerHTML = '';
        partsCountBadge.textContent = partsInfo.length;
        if (!partsInfo.length) {
            partsList.innerHTML = '<div class="parts-list-empty"><p>No parts detected</p></div>';
            return;
        }
        const quickColors = [
            { hex: '#FFD700', name: 'Gold' }, { hex: '#C0C0C0', name: 'Silver' }, { hex: '#B87333', name: 'Copper' },
            { hex: '#E0115F', name: 'Ruby' }, { hex: '#0F52BA', name: 'Sapphire' }, { hex: '#50C878', name: 'Emerald' },
            { hex: '#9966CC', name: 'Amethyst' }, { hex: '#FF6B9D', name: 'Pink' }, { hex: '#2C3E50', name: 'Black' },
            { hex: '#ECF0F1', name: 'White' },
        ];
        partsInfo.forEach((part, idx) => {
            const card = document.createElement('div');
            card.className = 'part-card';
            card.dataset.partIndex = idx;
            const swatches = quickColors.map(c =>
                `<button class="part-quick-color" data-color="${c.hex}" style="background:${c.hex}" title="${c.name}"></button>`
            ).join('');
            card.innerHTML = `
                <div class="part-card-header">
                    <div class="part-card-color-indicator" style="background:${part.color}"></div>
                    <div class="part-card-info">
                        <span class="part-card-name">${part.name}</span>
                        <span class="part-card-meta">${part.vertexCount.toLocaleString()} verts</span>
                    </div>
                    <input type="color" class="part-card-picker" value="${part.color}" title="Pick color">
                </div>
                <div class="part-card-colors" style="display:none;">
                    <div class="part-quick-colors">${swatches}</div>
                    <div class="part-material-row">
                        <label>Metalness <span class="part-slider-val">${(part.metalness * 100) | 0}%</span></label>
                        <input type="range" class="part-metalness" min="0" max="100" value="${part.metalness * 100}">
                    </div>
                    <div class="part-material-row">
                        <label>Roughness <span class="part-slider-val">${(part.roughness * 100) | 0}%</span></label>
                        <input type="range" class="part-roughness" min="0" max="100" value="${part.roughness * 100}">
                    </div>
                </div>`;

            // Header click → select in 3D + expand
            card.querySelector('.part-card-header').addEventListener('click', (e) => {
                e.stopPropagation(); // Prevent document handler from closing popup
                if (e.target.classList.contains('part-card-picker')) return;
                if (viewer3d) viewer3d.selectPartByIndex(idx);
                const colors = card.querySelector('.part-card-colors');
                const wasOpen = colors.style.display !== 'none';
                partsList.querySelectorAll('.part-card-colors').forEach(d => d.style.display = 'none');
                partsList.querySelectorAll('.part-card').forEach(c => c.classList.remove('expanded'));
                if (!wasOpen) { colors.style.display = 'block'; card.classList.add('expanded'); }
            });

            // Color picker
            const picker = card.querySelector('.part-card-picker');
            picker.addEventListener('input', (e) => {
                e.stopPropagation();
                if (viewer3d) viewer3d.setPartColorByIndex(idx, parseInt(picker.value.replace('#', '0x')));
                card.querySelector('.part-card-color-indicator').style.background = picker.value;
            });

            // Quick color buttons
            card.querySelectorAll('.part-quick-color').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const hex = btn.dataset.color;
                    if (viewer3d) viewer3d.setPartColorByIndex(idx, parseInt(hex.replace('#', '0x')));
                    card.querySelector('.part-card-color-indicator').style.background = hex;
                    picker.value = hex;
                });
            });

            // Metalness slider
            const metalSlider = card.querySelector('.part-metalness');
            metalSlider.addEventListener('input', (e) => {
                e.stopPropagation();
                if (viewer3d) viewer3d.setPartMaterialProps(idx, { metalness: metalSlider.value / 100 });
                metalSlider.previousElementSibling.querySelector('.part-slider-val').textContent = `${metalSlider.value}%`;
            });

            // Roughness slider
            const roughSlider = card.querySelector('.part-roughness');
            roughSlider.addEventListener('input', (e) => {
                e.stopPropagation();
                if (viewer3d) viewer3d.setPartMaterialProps(idx, { roughness: roughSlider.value / 100 });
                roughSlider.previousElementSibling.querySelector('.part-slider-val').textContent = `${roughSlider.value}%`;
            });

            partsList.appendChild(card);
        });
    }

    function syncPartSelection(partIndex) {
        partsList.querySelectorAll('.part-card').forEach(c => c.classList.remove('selected'));
        if (partIndex != null) {
            const card = partsList.querySelector(`[data-part-index="${partIndex}"]`);
            if (card) { card.classList.add('selected'); card.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
        }
    }

    // Fetch pre-detected stone-seat anchors for an STL, apply them to the
    // viewer, and populate the Detected Sockets panel in the UI.
    async function fetchAndApplySeats(stlFile) {
        if (!stlFile || !viewer3d) return;
        const socketsPanel = document.getElementById('sockets-panel');
        const socketsList = document.getElementById('sockets-list');
        const socketsCountBadge = document.getElementById('sockets-count-badge');
        try {
            const res = await fetch(`/api/seats?stl=${encodeURIComponent(stlFile)}`);
            if (!res.ok) { console.warn(`[Seats] /api/seats returned ${res.status}`); return; }
            const seats = await res.json();
            if (!Array.isArray(seats) || seats.length === 0) {
                if (socketsPanel) socketsPanel.style.display = 'none';
                return;
            }
            viewer3d.loadSeats(seats);
            viewer3d.setSeatsVisible(true);
            console.log(`[Seats] Loaded ${seats.length} seat(s) for ${stlFile}`);

            // Populate sockets panel
            if (!socketsPanel || !socketsList) return;
            socketsPanel.style.display = 'block';
            socketsList.innerHTML = '';
            socketsCountBadge.textContent = seats.length;
            detectedSeats = seats;

            seats.forEach((seat, idx) => {
                const card = document.createElement('div');
                card.className = 'socket-card';
                card.dataset.seatIndex = idx;
                const r = seat.radius ? seat.radius.toFixed(2) : '?';
                const d = seat.depth ? seat.depth.toFixed(2) : '?';
                card.innerHTML = `
                    <div class="socket-card-icon">💎</div>
                    <div class="socket-card-info">
                        <span class="socket-card-name">Socket #${idx + 1}</span>
                        <span class="socket-card-meta">r: ${r} · d: ${d} · ${seat.vertex_count || 0} verts</span>
                    </div>
                    <span class="socket-card-status" id="socket-status-${idx}">empty</span>
                `;
                card.addEventListener('click', () => selectSocketForPlacement(idx));
                card.addEventListener('mouseenter', () => {
                    if (viewer3d && viewer3d.seatMarkers[idx]) {
                        viewer3d.seatMarkers[idx].material.opacity = 0.95;
                        viewer3d.seatMarkers[idx].material.color.setHex(0x66f0ff);
                        viewer3d.seatMarkers[idx].scale.setScalar(1.18);
                    }
                });
                card.addEventListener('mouseleave', () => {
                    if (viewer3d && viewer3d.seatMarkers[idx]) {
                        viewer3d.seatMarkers[idx].material.opacity = 0.55;
                        viewer3d.seatMarkers[idx].material.color.setHex(0x00d4ff);
                        viewer3d.seatMarkers[idx].scale.setScalar(1.0);
                    }
                });
                socketsList.appendChild(card);
            });

            renderInfo.textContent = `🔍 Found ${seats.length} stone socket(s) — click one to place a stone!`;
        } catch (err) {
            console.warn('[Seats] Failed to load:', err);
        }
    }

    // --- Socket placement state ---
    let detectedSeats = [];
    let selectedSocketIndex = null;

    // Stone type → color mapping for auto-coloring placed stones
    const STONE_COLORS = {
        diamond: '#f0f0f5', ruby: '#e0115f', sapphire: '#0f52ba',
        emerald: '#50c878', amethyst: '#9966cc', topaz: '#ffd700',
        aquamarine: '#7fffd4', garnet: '#733635',
    };

    function selectSocketForPlacement(idx) {
        selectedSocketIndex = idx;
        const seat = detectedSeats[idx];
        if (!seat) return;
        const stonePickerPanel = document.getElementById('stone-picker-panel');
        const stonePickerLabel = document.getElementById('stone-picker-label');
        if (stonePickerPanel) {
            stonePickerPanel.style.display = 'block';
            stonePickerLabel.textContent = `Socket #${idx + 1} — radius: ${seat.radius?.toFixed(2) || '?'}`;
        }
        // Highlight the socket in 3D
        if (viewer3d && viewer3d.seatMarkers[idx]) {
            viewer3d.seatMarkers[idx].material.opacity = 0.95;
            viewer3d.seatMarkers[idx].material.color.setHex(0xffaa00);
            viewer3d.seatMarkers[idx].scale.setScalar(1.3);
        }
        renderInfo.textContent = `💎 Select a stone type for Socket #${idx + 1}`;
    }

    function placeStoneInSocket(seatIndex, stoneType) {
        if (!viewer3d || seatIndex == null || !detectedSeats[seatIndex]) return;
        const seat = detectedSeats[seatIndex];
        const placement = viewer3d._placementFromSeat(seat);
        viewer3d._handlePlacementClick(placement);
        // Apply stone color
        const hex = STONE_COLORS[stoneType] || '#f0f0f5';
        setTimeout(() => { if (viewer3d.activeDiamond) viewer3d.setDiamondColor(hex); }, 50);
        // Update socket card status
        const statusEl = document.getElementById(`socket-status-${seatIndex}`);
        if (statusEl) { statusEl.textContent = stoneType; statusEl.style.color = '#50c878'; }
        // Hide stone picker, show resize panel
        const stonePickerPanel = document.getElementById('stone-picker-panel');
        if (stonePickerPanel) stonePickerPanel.style.display = 'none';
        const diamondResizePanel = document.getElementById('diamond-resize-panel');
        if (diamondResizePanel) diamondResizePanel.style.display = 'flex';
        // Reset sliders
        const diamondSizeSlider = document.getElementById('diamond-size-slider');
        const diamondSizeValue = document.getElementById('diamond-size-value');
        if (diamondSizeSlider) { diamondSizeSlider.value = '1.0'; diamondSizeValue.textContent = '1.00×'; }
        renderInfo.textContent = `✅ Placed ${stoneType} in Socket #${seatIndex + 1} — adjust size/color below`;
        selectedSocketIndex = null;
    }

    // Wire up stone type picker buttons
    document.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-stone-type]');
        if (!btn || selectedSocketIndex == null) return;
        placeStoneInSocket(selectedSocketIndex, btn.dataset.stoneType);
    });

    // Cancel stone picker
    const stonePickerCancel = document.getElementById('stone-picker-cancel');
    if (stonePickerCancel) {
        stonePickerCancel.addEventListener('click', () => {
            document.getElementById('stone-picker-panel').style.display = 'none';
            // Un-highlight the socket
            if (viewer3d && selectedSocketIndex != null && viewer3d.seatMarkers[selectedSocketIndex]) {
                viewer3d.seatMarkers[selectedSocketIndex].material.opacity = 0.55;
                viewer3d.seatMarkers[selectedSocketIndex].material.color.setHex(0x00d4ff);
                viewer3d.seatMarkers[selectedSocketIndex].scale.setScalar(1.0);
            }
            selectedSocketIndex = null;
        });
    }

    // Toggle seat marker visibility
    const showSeatMarkersCheckbox = document.getElementById('show-seat-markers');
    if (showSeatMarkersCheckbox) {
        showSeatMarkersCheckbox.addEventListener('change', () => {
            if (viewer3d) viewer3d.setSeatsVisible(showSeatMarkersCheckbox.checked);
        });
    }

    // Fill All Sockets button
    const fillAllBtn = document.getElementById('fill-all-sockets-btn');
    if (fillAllBtn) {
        fillAllBtn.addEventListener('click', () => {
            if (!viewer3d || detectedSeats.length === 0) return;
            detectedSeats.forEach((seat, idx) => {
                placeStoneInSocket(idx, 'diamond');
            });
            renderInfo.textContent = `✅ Placed diamonds in all ${detectedSeats.length} sockets!`;
        });
    }

    // ===================================================================
    //  BLENDER SEPARATION
    // ===================================================================
    async function handleBlenderSeparation() {
        const stlFile = stlSelect.value;
        if (!stlFile) { alert('Select an STL model first.'); return; }
        if (!blenderAvailable) { alert('Blender is not installed.'); return; }

        blenderSeparateBtn.disabled = true;
        blenderProgress.style.display = 'flex';
        blenderProgressText.textContent = 'Converting STL → GLB\u2026';
        renderInfo.textContent = '\u23F3 Blender is converting & separating parts\u2026 (10-30 sec)';

        try {
            // Use the new GLB conversion endpoint
            const res = await fetch('/api/convert-to-glb', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ stl_file: stlFile }),
            });
            const data = await res.json();
            if (data.error) throw new Error(data.error);

            if (data.success && data.glb_url) {
                blenderProgressText.textContent = '\u2705 GLB ready! Loading\u2026';

                // Create viewer if needed
                if (!viewer3d) {
                    let attempts = 0;
                    while (!window.Viewer3D && attempts < 50) {
                        await new Promise(r => setTimeout(r, 100));
                        attempts++;
                    }
                    if (!window.Viewer3D) throw new Error("Three.js viewer failed to load");
                    threejsContainer.style.display = "block";
                    viewer3d = new window.Viewer3D(threejsContainer);
                }

                // Load GLB with all separated parts
                const partsInfo = await viewer3d.loadGLB(data.glb_url);
                has3DModel = true;
                currentJewelryGlbUrl = data.glb_url;

                viewer3d.onPartSelected = (part) => {
                    if (part) {
                        selectedPart3D = part;
                        syncPartSelection(part.userData.partIndex);
                        syncPartsStripSelection(part.userData.partIndex);
                        showColorPickerPopup(part);
                    } else {
                        selectedPart3D = null;
                        syncPartSelection(null);
                        syncPartsStripSelection(-1);
                        hideColorPickerPopup();
                    }
                };

                buildPartsList(partsInfo);
                partsManager.style.display = 'block';
                switchTo3D();

                // Build the parts strip with thumbnails
                buildPartsStrip(partsInfo);

                fetchAndApplySeats(stlFile);

                const totalParts = data.total_parts || partsInfo.length;
                renderInfo.textContent = `\u2705 Blender GLB: ${totalParts} parts \u2014 Click any part to color it!`;
            } else {
                renderInfo.textContent = '\u26A0\uFE0F Blender conversion failed.';
            }
        } catch (err) {
            console.error('[App] Blender GLB error:', err);
            renderInfo.textContent = `\u274C Blender error: ${err.message}`;
        } finally {
            blenderSeparateBtn.disabled = !blenderAvailable;
            blenderProgress.style.display = 'none';
        }
    }

    /** Add an STL option to the dropdown and optionally to the uploaded list */
    function addStlOption(name, source) {
        const opt = document.createElement("option");
        opt.value = name;
        opt.textContent = name.replace(/\.[^.]+$/, "");
        if (source === "uploaded") {
            opt.dataset.source = "uploaded";
            opt.textContent += " ★";  // Mark uploaded models
        }
        stlSelect.appendChild(opt);

        // Show in uploaded list if user-uploaded
        if (source === "uploaded") {
            addUploadedStlCard(name);
        }
    }

    /** Add an uploaded STL card to the uploaded list in the left panel */
    function addUploadedStlCard(name) {
        const uploadedList = document.getElementById("uploaded-stl-list");
        const card = document.createElement("div");
        card.className = "uploaded-stl-card";
        card.dataset.filename = name;
        card.innerHTML = `
            <div class="uploaded-stl-info">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M12 2L2 7l10 5 10-5-10-5z"/>
                    <path d="M2 17l10 5 10-5"/>
                    <path d="M2 12l10 5 10-5"/>
                </svg>
                <span class="uploaded-stl-name" title="${name}">${name.replace(/\.[^.]+$/, "")}</span>
            </div>
            <div class="uploaded-stl-actions">
                <button class="uploaded-stl-load" title="Load this model">▶</button>
                <button class="uploaded-stl-delete" title="Delete">✕</button>
            </div>
        `;
        // Load button: select in dropdown and trigger render
        card.querySelector(".uploaded-stl-load").addEventListener("click", () => {
            stlSelect.value = name;
            renderBtn.click();
        });
        // Delete button
        card.querySelector(".uploaded-stl-delete").addEventListener("click", async () => {
            try {
                const res = await fetch("/api/delete-stl", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ name }),
                });
                const data = await res.json();
                if (data.error) { alert(data.error); return; }
                // Remove from dropdown
                const opt = stlSelect.querySelector(`option[value="${CSS.escape(name)}"]`);
                if (opt) opt.remove();
                // Remove card
                card.style.animation = "fadeInScale 0.3s ease-out reverse";
                setTimeout(() => card.remove(), 280);
            } catch (err) {
                alert(`Delete failed: ${err.message}`);
            }
        });
        uploadedList.appendChild(card);
    }

    // ===================================================================
    //  STL UPLOAD — Upload 3D models from computer
    // ===================================================================

    const stlUploadBtn = document.getElementById("stl-upload-btn");
    const stlUploadInput = document.getElementById("stl-upload-input");
    const stlUploadStatus = document.getElementById("stl-upload-status");

    stlUploadBtn.addEventListener("click", () => stlUploadInput.click());

    stlUploadInput.addEventListener("change", async () => {
        const file = stlUploadInput.files[0];
        if (!file) return;

        // Show uploading status
        stlUploadStatus.style.display = "block";
        stlUploadStatus.textContent = `⏳ Uploading ${file.name}…`;
        stlUploadStatus.className = "stl-upload-status uploading";
        stlUploadBtn.disabled = true;

        try {
            const formData = new FormData();
            formData.append("file", file);

            const res = await fetch("/api/upload-stl", { method: "POST", body: formData });
            const data = await res.json();

            if (data.error) {
                stlUploadStatus.textContent = `❌ ${data.error}`;
                stlUploadStatus.className = "stl-upload-status error";
                return;
            }

            // Add to dropdown and uploaded list
            addStlOption(data.name, "uploaded");

            // Auto-select the uploaded file
            stlSelect.value = data.name;

            stlUploadStatus.textContent = `✅ ${data.name} uploaded!`;
            stlUploadStatus.className = "stl-upload-status success";

            // Auto-hide status after 3s
            setTimeout(() => {
                stlUploadStatus.style.display = "none";
            }, 3000);

            // Auto-trigger render of the uploaded model
            renderBtn.click();
        } catch (err) {
            stlUploadStatus.textContent = `❌ Upload failed: ${err.message}`;
            stlUploadStatus.className = "stl-upload-status error";
        } finally {
            stlUploadBtn.disabled = false;
            stlUploadInput.value = "";
        }
    });

    // --- Slider labels (real-time 3D update) ---
    angleSlider.addEventListener("input", () => {
        angleValue.textContent = `${angleSlider.value}°`;
        clearPresetActive();
        if (viewMode === '3d' && viewer3d) {
            viewer3d.setCameraFromAngles(
                parseFloat(angleSlider.value),
                parseFloat(pitchSlider.value)
            );
        }
    });
    pitchSlider.addEventListener("input", () => {
        pitchValue.textContent = `${pitchSlider.value}°`;
        clearPresetActive();
        if (viewMode === '3d' && viewer3d) {
            viewer3d.setCameraFromAngles(
                parseFloat(angleSlider.value),
                parseFloat(pitchSlider.value)
            );
        }
    });
    sizeSlider.addEventListener("input", () => {
        sizeValue.textContent = `${sizeSlider.value}%`;
        const scaleFactor = parseFloat(sizeSlider.value) / 100;
        if (viewMode === '3d' && viewer3d) {
            viewer3d.setScale(scaleFactor);
        } else if (viewMode === '2d') {
            canvasWrapper.style.transform = `scale(${scaleFactor})`;
            canvasWrapper.style.transformOrigin = 'center center';
        }
    });

    function clearPresetActive() {
        presetGrid.querySelectorAll(".preset-btn").forEach(b => b.classList.remove("active"));
    }

    // --- Material change (real-time 3D update) ---
    materialSelect.addEventListener("change", () => {
        if (viewMode === '3d' && viewer3d) {
            viewer3d.setMaterial(materialSelect.value);
        }
    });

    // ===================================================================
    //  VIEW MODE HELPERS
    // ===================================================================

    function switchToPlaceholder() {
        viewMode = 'placeholder';
        placeholder.style.display = "flex";
        threejsContainer.style.display = "none";
        canvasWrapper.style.display = "none";
        captureBtn.style.display = "none";
        document.getElementById("six-poses-btn").style.display = "none";
        backTo3dBtn.style.display = "none";
        drawModeBadge.classList.remove("visible");
        downloadBtn.style.display = "none";
        remove3DBadge();
    }

    function switchTo3D() {
        viewMode = '3d';
        placeholder.style.display = "none";
        threejsContainer.style.display = "block";
        canvasWrapper.style.display = "none";
        canvasWrapper.style.transform = '';
        captureBtn.style.display = "flex";
        document.getElementById("six-poses-btn").style.display = "flex";
        backTo3dBtn.style.display = "none";
        drawModeBadge.classList.remove("visible");
        downloadBtn.style.display = "flex";
        add3DBadge();
        if (viewer3d) viewer3d.resize();
    }

    function switchTo2D() {
        viewMode = '2d';
        placeholder.style.display = "none";
        threejsContainer.style.display = "none";
        canvasWrapper.style.display = "block";
        canvasWrapper.style.animation = "fadeInScale 0.5s ease-out";
        // Apply current size scale
        const scaleFactor = parseFloat(sizeSlider.value) / 100;
        canvasWrapper.style.transform = `scale(${scaleFactor})`;
        canvasWrapper.style.transformOrigin = 'center center';
        captureBtn.style.display = "none";
        document.getElementById("six-poses-btn").style.display = "none";
        backTo3dBtn.style.display = has3DModel ? "flex" : "none";
        drawModeBadge.classList.add("visible");
        downloadBtn.style.display = "flex";
        remove3DBadge();
    }

    function add3DBadge() {
        remove3DBadge();
        const badge = document.createElement("div");
        badge.className = "threejs-mode-badge";
        badge.id = "threejs-mode-badge";
        badge.innerHTML = '<div class="dot-3d"></div> Interactive 3D · Drag to rotate';
        document.getElementById("render-viewport").appendChild(badge);
    }
    function remove3DBadge() {
        const b = document.getElementById("threejs-mode-badge");
        if (b) b.remove();
    }

    // ===================================================================
    //  RENDER — Load STL into Three.js 3D Viewer
    // ===================================================================

    renderBtn.addEventListener("click", async () => {
        const stlFile = stlSelect.value;
        if (!stlFile) { alert("Please select an STL model first."); return; }

        renderBtn.disabled = true;
        loadingOverlay.style.display = "flex";
        renderInfo.textContent = "";
        clearSelection();

        // Yield to let the spinner actually render before heavy work
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

        const startTime = performance.now();

        try {
            // Create viewer if needed
            if (!viewer3d) {
                let attempts = 0;
                while (!window.Viewer3D && attempts < 50) {
                    await new Promise(r => setTimeout(r, 100));
                    attempts++;
                }
                if (!window.Viewer3D) throw new Error("Three.js viewer failed to load");
                threejsContainer.style.display = "block";
                viewer3d = new window.Viewer3D(threejsContainer);
            }

            let partsInfo;

            if (separationMode === 'blender') {
                // ===== BLENDER GLB FLOW =====
                // Convert STL → GLB via Blender (server-side), then load with GLTFLoader
                renderInfo.textContent = '⏳ Converting with Blender… (10-30 sec)';

                const res = await fetch('/api/convert-to-glb', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ stl_file: stlFile }),
                });
                const data = await res.json();

                if (data.error) throw new Error(data.error);
                if (!data.success || !data.glb_url) throw new Error('GLB conversion failed');

                console.log(`[App] GLB ready: ${data.glb_url}, loading with GLTFLoader...`);
                partsInfo = await viewer3d.loadGLB(data.glb_url);
                currentJewelryGlbUrl = data.glb_url;
                console.log(`[App] GLB loaded: ${partsInfo.length} parts`);
            } else {
                // ===== STL FLOW (Auto / Height) =====
                const stlUrl = `/stl-files/${encodeURIComponent(stlFile)}`;
                console.log(`[App] Loading STL with separation mode: ${separationMode}`);
                partsInfo = await viewer3d.loadSTL(stlUrl, materialSelect.value, true, separationMode);
                currentJewelryGlbUrl = null; // STL mode — no GLB URL to recall
                console.log(`[App] Loaded ${partsInfo.length} parts`);
            }

            has3DModel = true;

            // Setup part selection callback
            viewer3d.onPartSelected = (part) => {
                if (part) {
                    selectedPart3D = part;
                    syncPartSelection(part.userData.partIndex);
                    syncPartsStripSelection(part.userData.partIndex);
                    showColorPickerPopup(part);
                } else {
                    selectedPart3D = null;
                    syncPartSelection(null);
                    syncPartsStripSelection(-1);
                    hideColorPickerPopup();
                }
            };

            // Build parts manager panel
            if (partsInfo && partsInfo.length > 0) {
                buildPartsList(partsInfo);
                partsManager.style.display = 'block';
            }

            // Set camera from sliders
            viewer3d.setCameraFromAngles(
                parseFloat(angleSlider.value),
                parseFloat(pitchSlider.value)
            );

            // Apply size from slider
            viewer3d.setScale(parseFloat(sizeSlider.value) / 100);

            // Pre-detected stone-seat anchors so users can snap diamonds into the
            // exact sockets in the geometry. Markers stay hidden until the user
            // enters diamond placement mode.
            fetchAndApplySeats(stlFile);

            switchTo3D();

            // Build parts strip for Blender-separated models
            if (separationMode === 'blender' && partsInfo && partsInfo.length > 1) {
                buildPartsStrip(partsInfo);
            } else {
                hidePartsStrip();
            }

            const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);
            const pc = partsInfo ? partsInfo.length : 0;
            const modeNames = { auto: 'Auto', height: 'Height', blender: 'Blender GLB' };
            renderInfo.textContent = `Loaded in ${elapsed}s · ${pc} parts (${modeNames[separationMode]}) · Click any part to color it!`;
        } catch (err) {
            console.error('[App] Load error:', err);
            renderInfo.textContent = `Error: ${err.message}`;
            switchToPlaceholder();
        } finally {
            loadingOverlay.style.display = "none";
            renderBtn.disabled = false;
        }
    });

    // ===================================================================
    //  PARTS STRIP — Dual View (individual parts at top, assembled below)
    // ===================================================================

    const partsStripContainer = document.getElementById('parts-strip-container');
    const partsStripScroll = document.getElementById('parts-strip-scroll');
    const partsStripCount = document.getElementById('parts-strip-count');
    const partsStripToggle = document.getElementById('parts-strip-toggle');
    let partsStripCards = []; // Track card elements for syncing

    // Toggle collapse/expand
    if (partsStripToggle) {
        partsStripToggle.addEventListener('click', () => {
            partsStripScroll.classList.toggle('collapsed');
            partsStripToggle.classList.toggle('collapsed');
        });
    }

    function buildPartsStrip(partsInfo) {
        if (!partsStripContainer || !partsStripScroll || !viewer3d) return;

        partsStripScroll.innerHTML = '';
        partsStripCards = [];
        partsStripCount.textContent = partsInfo.length;

        // Wait a frame for rendering to be ready, then capture thumbnails
        requestAnimationFrame(() => {
            partsInfo.forEach((info, idx) => {
                const card = document.createElement('div');
                card.className = 'part-card';
                card.dataset.partIndex = idx;

                // Capture thumbnail of this individual part
                let thumbSrc = '';
                try {
                    thumbSrc = viewer3d.capturePartThumbnail(idx, 256) || '';
                } catch (e) {
                    console.warn(`[PartsStrip] Could not capture thumbnail for part ${idx}:`, e);
                }

                // Get current color of the part
                const part = viewer3d.parts[idx];
                let hexColor = '#888888';
                if (part && part.material && part.material.color) {
                    const c = part.material.color;
                    const toHex = (v) => Math.round(v * 255).toString(16).padStart(2, '0');
                    hexColor = '#' + toHex(c.r) + toHex(c.g) + toHex(c.b);
                }

                card.innerHTML = `
                    <div class="part-card-thumbnail">
                        ${thumbSrc ? `<img src="${thumbSrc}" alt="${info.name}">` : '<span style="color:var(--text-muted);font-size:0.6rem">No preview</span>'}
                        <div class="part-card-swatch" style="background:${hexColor}"></div>
                    </div>
                    <div class="part-card-info">
                        <div class="part-card-name" title="${info.name}">${info.name.replace(/_/g, ' ')}</div>
                    </div>
                    <input type="color" class="part-card-color-input" value="${hexColor}">
                `;

                // Click card → select part in 3D + show color picker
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
                });

                // Double-click card → open color picker
                card.addEventListener('dblclick', () => {
                    const colorInput = card.querySelector('.part-card-color-input');
                    if (colorInput) colorInput.click();
                });

                // Color input change → update 3D part + card swatch
                const colorInput = card.querySelector('.part-card-color-input');
                if (colorInput) {
                    colorInput.addEventListener('input', (e) => {
                        const hex = e.target.value;
                        // Parse hex to r,g,b (0-1)
                        const r = parseInt(hex.slice(1, 3), 16) / 255;
                        const g = parseInt(hex.slice(3, 5), 16) / 255;
                        const b = parseInt(hex.slice(5, 7), 16) / 255;
                        if (viewer3d && viewer3d.parts[idx]) {
                            viewer3d.parts[idx].material.color.setRGB(r, g, b);
                            viewer3d.parts[idx].userData.originalColor = [r, g, b];
                        }
                        // Update swatch
                        const swatch = card.querySelector('.part-card-swatch');
                        if (swatch) swatch.style.background = hex;
                        // Re-capture thumbnail with new color
                        try {
                            const newThumb = viewer3d.capturePartThumbnail(idx, 256);
                            const img = card.querySelector('.part-card-thumbnail img');
                            if (img && newThumb) img.src = newThumb;
                        } catch (err) { /* non-critical */ }
                    });
                }

                partsStripScroll.appendChild(card);
                partsStripCards.push(card);
            });
        });

        // Show the strip
        partsStripContainer.style.display = 'block';
        partsStripScroll.classList.remove('collapsed');
        partsStripToggle.classList.remove('collapsed');
    }

    function hidePartsStrip() {
        if (partsStripContainer) partsStripContainer.style.display = 'none';
        partsStripCards = [];
    }

    /** Sync strip card selection when part is selected in 3D viewer */
    function syncPartsStripSelection(partIndex) {
        partsStripCards.forEach((card, i) => {
            card.classList.toggle('selected', i === partIndex);
            if (i === partIndex) {
                card.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
            }
        });
    }

    // ===================================================================
    //  3D COLOR PICKER POPUP — Instant color change on click
    // ===================================================================

    let _popupCreatedAt = 0; // Timestamp guard — prevents instant dismissal

    function showColorPickerPopup(part) {
        // Immediately remove old popup (no fade-out delay when replacing)
        if (colorPickerPopup && colorPickerPopup.parentNode) {
            colorPickerPopup.remove();
            colorPickerPopup = null;
        }

        _popupCreatedAt = Date.now();

        colorPickerPopup = document.createElement('div');
        colorPickerPopup.className = 'color-picker-popup';
        colorPickerPopup.innerHTML = `
            <div class="color-picker-header">
                <span class="color-picker-title">🎨 ${part.userData.partName || 'Part'}</span>
                <button class="color-picker-close">✕</button>
            </div>
            <div class="color-picker-swatches">
                <button class="color-swatch-3d" data-color="#FFD700" style="background: #FFD700" title="Gold"></button>
                <button class="color-swatch-3d" data-color="#C0C0C0" style="background: #C0C0C0" title="Silver"></button>
                <button class="color-swatch-3d" data-color="#B87333" style="background: #B87333" title="Copper"></button>
                <button class="color-swatch-3d" data-color="#E0115F" style="background: #E0115F" title="Ruby Red"></button>
                <button class="color-swatch-3d" data-color="#0F52BA" style="background: #0F52BA" title="Sapphire Blue"></button>
                <button class="color-swatch-3d" data-color="#50C878" style="background: #50C878" title="Emerald Green"></button>
                <button class="color-swatch-3d" data-color="#9966CC" style="background: #9966CC" title="Amethyst"></button>
                <button class="color-swatch-3d" data-color="#FF6B9D" style="background: #FF6B9D" title="Pink"></button>
                <button class="color-swatch-3d" data-color="#2C3E50" style="background: #2C3E50" title="Black"></button>
                <button class="color-swatch-3d" data-color="#ECF0F1" style="background: #ECF0F1" title="White"></button>
                <button class="color-swatch-3d" data-color="#E67E22" style="background: #E67E22" title="Orange"></button>
                <button class="color-swatch-3d" data-color="#1ABC9C" style="background: #1ABC9C" title="Teal"></button>
            </div>
            <div class="color-picker-custom">
                <label>Custom:</label>
                <input type="color" class="color-picker-input" value="#a78bfa">
                <button class="color-picker-apply">Apply</button>
            </div>
        `;

        // Prevent clicks inside popup from propagating to document handler
        colorPickerPopup.addEventListener('click', (e) => e.stopPropagation());

        document.body.appendChild(colorPickerPopup);

        // Animate in after a frame (CSS transition needs initial state first)
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                if (colorPickerPopup) {
                    colorPickerPopup.style.opacity = '1';
                    colorPickerPopup.style.transform = 'translate(-50%, -50%) scale(1)';
                }
            });
        });

        // Close button
        colorPickerPopup.querySelector('.color-picker-close').addEventListener('click', (e) => {
            e.stopPropagation();
            hideColorPickerPopup();
            if (viewer3d) viewer3d._deselectPart();
        });

        // Preset color swatches - instant change
        colorPickerPopup.querySelectorAll('.color-swatch-3d').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const color = btn.dataset.color;
                if (viewer3d && selectedPart3D) {
                    viewer3d.setPartColor(parseInt(color.replace('#', '0x')));
                    renderInfo.textContent = `✨ Changed ${selectedPart3D.userData.partName} to ${btn.title} instantly!`;
                    // Update parts list card color indicator
                    const idx = selectedPart3D.userData.partIndex;
                    const indicator = partsList.querySelector(`[data-part-index="${idx}"] .part-card-color-indicator`);
                    if (indicator) indicator.style.background = color;
                    // Update parts strip swatch
                    if (partsStripCards[idx]) {
                        const swatch = partsStripCards[idx].querySelector('.part-card-swatch');
                        if (swatch) swatch.style.background = color;
                    }
                }
            });
        });

        // Custom color picker
        const customInput = colorPickerPopup.querySelector('.color-picker-input');
        const applyBtn = colorPickerPopup.querySelector('.color-picker-apply');

        customInput.addEventListener('input', (e) => {
            e.stopPropagation();
            if (viewer3d && selectedPart3D) {
                viewer3d.setPartColor(parseInt(customInput.value.replace('#', '0x')));
            }
        });

        applyBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (viewer3d && selectedPart3D) {
                viewer3d.setPartColor(parseInt(customInput.value.replace('#', '0x')));
                renderInfo.textContent = `✨ Changed ${selectedPart3D.userData.partName} to ${customInput.value} instantly!`;
            }
        });
    }

    function hideColorPickerPopup() {
        if (colorPickerPopup) {
            const popup = colorPickerPopup;
            colorPickerPopup = null; // Clear ref immediately to prevent re-entry
            popup.style.opacity = '0';
            popup.style.transform = 'translate(-50%, -50%) scale(0.9)';
            setTimeout(() => {
                if (popup.parentNode) {
                    popup.remove();
                }
            }, 250);
        }
    }

    // Close popup when clicking outside
    // Uses a 300ms guard so the click that CREATED the popup doesn't immediately close it
    document.addEventListener('click', (e) => {
        if (!colorPickerPopup) return;
        // Guard: ignore clicks within 300ms of popup creation (same event cycle)
        if (Date.now() - _popupCreatedAt < 300) return;
        const inPopup = colorPickerPopup.contains(e.target);
        const in3D = threejsContainer.contains(e.target);
        const inStrip = partsStripContainer && partsStripContainer.contains(e.target);
        const inManager = partsManager && partsManager.contains(e.target);
        if (!inPopup && !in3D && !inStrip && !inManager) {
            hideColorPickerPopup();
            if (viewer3d) viewer3d._deselectPart();
        }
    });

    // ===================================================================
    //  CAPTURE — Snapshot 3D view to 2D canvas for AI editing
    // ===================================================================

    captureBtn.addEventListener("click", () => {
        if (!viewer3d || viewMode !== '3d') return;

        hideColorPickerPopup();
        if (viewer3d) viewer3d._deselectPart();

        const dataUrl = viewer3d.captureImage();
        currentImageData = dataUrl;

        const img = new Image();
        img.onload = () => {
            renderCanvas.width = img.naturalWidth;
            renderCanvas.height = img.naturalHeight;
            overlayCanvas.width = img.naturalWidth;
            overlayCanvas.height = img.naturalHeight;
            renderCtx.drawImage(img, 0, 0);

            switchTo2D();
            renderInfo.textContent = `Captured ${img.naturalWidth}×${img.naturalHeight} — Draw a circle around the area you want to edit`;
        };
        img.src = dataUrl;
    });

    // ===================================================================
    //  BACK TO 3D
    // ===================================================================

    backTo3dBtn.addEventListener("click", () => {
        if (!has3DModel) return;
        clearSelection();
        switchTo3D();
        renderInfo.textContent = "Back to 3D view · Drag to rotate, scroll to zoom";
    });

    // ===================================================================
    //  6 POSES — Capture 6 camera angles and display in a modal
    // ===================================================================

    const sixPosesBtn = document.getElementById("six-poses-btn");
    const sixPosesModal = document.getElementById("six-poses-modal");
    const sixPosesGrid = document.getElementById("six-poses-grid");
    const sixPosesClose = document.getElementById("six-poses-close");
    const sixPosesBackdrop = sixPosesModal.querySelector(".six-poses-modal-backdrop");
    const sixPosesDownloadAll = document.getElementById("six-poses-download-all");

    const SIX_POSES = [
        { name: "Front", icon: "🔲", angle: 0, pitch: 0 },
        { name: "Back", icon: "🔳", angle: 180, pitch: 0 },
        { name: "Right", icon: "▶️", angle: 270, pitch: 0 },
        { name: "Left", icon: "◀️", angle: 90, pitch: 0 },
        { name: "Perspective", icon: "🔷", angle: 45, pitch: 30 },
        { name: "Top", icon: "🔝", angle: 0, pitch: 89 },
    ];

    let capturedPoses = []; // { name, dataUrl }

    sixPosesBtn.addEventListener("click", () => {
        if (!viewer3d || viewMode !== '3d' || !has3DModel) return;

        // Show modal with loading state
        sixPosesModal.classList.add("open");
        sixPosesGrid.innerHTML = `
            <div class="poses-loading">
                <div class="spinner"></div>
                <p>Capturing 6 poses…</p>
            </div>
        `;

        // Use requestAnimationFrame to let the modal render first
        requestAnimationFrame(() => {
            capturedPoses = [];

            // Capture each pose
            SIX_POSES.forEach(pose => {
                const dataUrl = viewer3d.captureFromAngle(pose.angle, pose.pitch);
                capturedPoses.push({ name: pose.name, dataUrl });
            });

            // Build the grid cards
            sixPosesGrid.innerHTML = "";
            SIX_POSES.forEach((pose, i) => {
                const card = document.createElement("div");
                card.className = "pose-card";
                card.innerHTML = `
                    <img class="pose-card-image" src="${capturedPoses[i].dataUrl}" alt="${pose.name} view" />
                    <div class="pose-card-footer">
                        <span class="pose-card-label">
                            <span class="pose-icon">${pose.icon}</span>${pose.name}
                        </span>
                        <button class="pose-card-download" title="Download ${pose.name}">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                                stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" />
                                <polyline points="7 10 12 15 17 10" />
                                <line x1="12" y1="15" x2="12" y2="3" />
                            </svg>
                        </button>
                    </div>
                `;
                // Per-card download
                card.querySelector(".pose-card-download").addEventListener("click", () => {
                    downloadPoseImage(capturedPoses[i].dataUrl, pose.name);
                });
                sixPosesGrid.appendChild(card);
            });

            renderInfo.textContent = "6-pose views captured successfully!";
        });
    });

    function downloadPoseImage(dataUrl, poseName) {
        const stlName = stlSelect.value ? stlSelect.value.replace(/\.[^.]+$/, "") : "model";
        const a = document.createElement("a");
        a.href = dataUrl;
        a.download = `${stlName}_${poseName.toLowerCase()}_${Date.now()}.png`;
        a.click();
    }

    // Download all 6 poses
    sixPosesDownloadAll.addEventListener("click", () => {
        if (capturedPoses.length === 0) return;
        capturedPoses.forEach(p => downloadPoseImage(p.dataUrl, p.name));
    });

    // Close modal
    function closePosesModal() {
        sixPosesModal.classList.remove("open");
    }
    sixPosesClose.addEventListener("click", closePosesModal);
    sixPosesBackdrop.addEventListener("click", closePosesModal);
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && sixPosesModal.classList.contains("open")) {
            closePosesModal();
        }
    });

    // ===================================================================
    //  PRESET VIEWS — also update 3D camera in real-time
    // ===================================================================
    // The preset buttons are created in init(). We need to add 3D camera
    // update to their click handler. We override via a delegated listener.
    presetGrid.addEventListener("click", (e) => {
        const btn = e.target.closest(".preset-btn");
        if (!btn || !viewer3d || viewMode !== '3d') return;
        viewer3d.setCameraFromAngles(
            parseFloat(btn.dataset.angle),
            parseFloat(btn.dataset.pitch)
        );
    });

    // --- Download (works in both 3D and 2D modes, respects size slider) ---
    downloadBtn.addEventListener("click", () => {
        let dataUrl;
        if (viewMode === '3d' && viewer3d) {
            dataUrl = viewer3d.captureImage();
        } else if (viewMode === '2d' && currentImageData) {
            // Apply size scaling to the exported image
            const scaleFactor = parseFloat(sizeSlider.value) / 100;
            if (Math.abs(scaleFactor - 1.0) > 0.01) {
                const tmpCanvas = document.createElement('canvas');
                const sw = renderCanvas.width;
                const sh = renderCanvas.height;
                tmpCanvas.width = Math.round(sw * scaleFactor);
                tmpCanvas.height = Math.round(sh * scaleFactor);
                const tmpCtx = tmpCanvas.getContext('2d');
                tmpCtx.drawImage(renderCanvas, 0, 0, tmpCanvas.width, tmpCanvas.height);
                dataUrl = tmpCanvas.toDataURL('image/png');
            } else {
                dataUrl = currentImageData;
            }
        } else {
            dataUrl = currentImageData;
        }
        if (!dataUrl) return;
        const a = document.createElement("a");
        a.href = dataUrl;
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

    const openImageBtn = document.getElementById("open-image-btn");
    const openImageInput = document.getElementById("open-image-input");
    const openImageName = document.getElementById("open-image-name");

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
                renderCanvas.width = img.naturalWidth;
                renderCanvas.height = img.naturalHeight;
                overlayCanvas.width = img.naturalWidth;
                overlayCanvas.height = img.naturalHeight;
                renderCtx.drawImage(img, 0, 0);

                currentImageData = dataUrl;

                // Switch to 2D mode (hide 3D if active)
                switchTo2D();
                // Don't show back-to-3D for opened images
                backTo3dBtn.style.display = "none";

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

    /**
     * Downscale a canvas to maxDim and return a JPEG data URL.
     * This reduces payload size dramatically for the AI API.
     */
    function downscaleCanvasForAI(sourceCanvas, maxDim = 1024) {
        const sw = sourceCanvas.width;
        const sh = sourceCanvas.height;
        if (sw <= maxDim && sh <= maxDim) {
            // Already small enough — just convert to JPEG
            return sourceCanvas.toDataURL("image/jpeg", 0.85);
        }
        const scale = maxDim / Math.max(sw, sh);
        const dw = Math.round(sw * scale);
        const dh = Math.round(sh * scale);
        const tmpCanvas = document.createElement("canvas");
        tmpCanvas.width = dw;
        tmpCanvas.height = dh;
        const tmpCtx = tmpCanvas.getContext("2d");
        tmpCtx.drawImage(sourceCanvas, 0, 0, dw, dh);
        return tmpCanvas.toDataURL("image/jpeg", 0.85);
    }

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
        // Deselect any stone when a color is picked
        selectedStone = null;
        document.querySelectorAll(".stone-swatch").forEach(s => s.classList.remove("selected"));
        applyEditBtn.disabled = false;
    });

    customColorInput.addEventListener("input", () => {
        const hex = customColorInput.value;
        colorHexLabel.textContent = hex;
        colorPresets.querySelectorAll(".color-swatch").forEach(s => s.classList.remove("selected"));
        selectedColor = { hex, name: hex };
        // Deselect any stone when a custom color is picked
        selectedStone = null;
        document.querySelectorAll(".stone-swatch").forEach(s => s.classList.remove("selected"));
        applyEditBtn.disabled = false;
    });


    // ===================================================================
    //  STONE SELECTION
    // ===================================================================

    const stonePresets = document.getElementById("stone-presets");
    const stoneBrowseBtn = document.getElementById("stone-browse-btn");
    const stoneUploadInput = document.getElementById("stone-upload-input");
    const stoneUploadPreview = document.getElementById("stone-upload-preview");
    const stoneUploadThumb = document.getElementById("stone-upload-thumb");
    const stoneUploadName = document.getElementById("stone-upload-name");
    const stoneUploadRemove = document.getElementById("stone-upload-remove");

    // Preset stone click
    stonePresets.addEventListener("click", (e) => {
        const swatch = e.target.closest(".stone-swatch");
        if (!swatch) return;
        stonePresets.querySelectorAll(".stone-swatch").forEach(s => s.classList.remove("selected"));
        swatch.classList.add("selected");
        selectedStone = { name: swatch.dataset.stone };
        // Deselect color when a stone is picked
        selectedColor = null;
        colorPresets.querySelectorAll(".color-swatch").forEach(s => s.classList.remove("selected"));
        // Clear custom stone preview if any
        customStoneB64 = null;
        stoneUploadPreview.style.display = "none";
        applyEditBtn.disabled = false;
    });

    // Browse custom stone image
    stoneBrowseBtn.addEventListener("click", () => stoneUploadInput.click());

    stoneUploadInput.addEventListener("change", () => {
        const file = stoneUploadInput.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (e) => {
            customStoneB64 = e.target.result;
            selectedStone = { name: "custom", imageB64: customStoneB64 };

            // Deselect color & preset stones
            selectedColor = null;
            colorPresets.querySelectorAll(".color-swatch").forEach(s => s.classList.remove("selected"));
            stonePresets.querySelectorAll(".stone-swatch").forEach(s => s.classList.remove("selected"));

            // Show preview
            stoneUploadThumb.src = customStoneB64;
            stoneUploadName.textContent = file.name;
            stoneUploadPreview.style.display = "flex";
            applyEditBtn.disabled = false;
        };
        reader.readAsDataURL(file);
        stoneUploadInput.value = "";
    });

    // Remove custom stone
    stoneUploadRemove.addEventListener("click", () => {
        customStoneB64 = null;
        if (selectedStone && selectedStone.name === "custom") {
            selectedStone = null;
            applyEditBtn.disabled = true;
        }
        stoneUploadPreview.style.display = "none";
    });


    // ===================================================================
    //  APPLY EDIT — Send ONE image (original + outline) to Gemini
    // ===================================================================

    applyEditBtn.addEventListener("click", async () => {
        if (!hasSelection || (!selectedColor && !selectedStone) || !currentImageData) return;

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

            // Downscale + JPEG compress for faster API transfer & processing
            const outlinedImageB64 = downscaleCanvasForAI(outlineCanvas, 1024);

            let res;
            if (selectedStone) {
                // --- Stone replacement mode ---
                const payload = {
                    image_base64: outlinedImageB64,
                    stone_name: selectedStone.name,
                    outline_color: outlineColor,
                };
                if (selectedStone.imageB64) {
                    payload.stone_image_base64 = selectedStone.imageB64;
                }
                res = await fetch("/api/edit-stone", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(payload),
                });
            } else {
                // --- Color change mode ---
                res = await fetch("/api/edit-region", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        image_base64: outlinedImageB64,
                        target_color_hex: selectedColor.hex,
                        target_color_name: selectedColor.name,
                        outline_color: outlineColor,
                    }),
                });
            }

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
                    const label = selectedStone ? `stone → ${selectedStone.name}` : `color → ${selectedColor.name}`;
                    renderInfo.textContent = `✨ Changed ${label} successfully!`;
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
        selectedStone = null;
        customStoneB64 = null;
        stopMarchingAnts();
        overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
        editPanel.style.display = "none";
        colorPresets.querySelectorAll(".color-swatch").forEach(s => s.classList.remove("selected"));
        document.querySelectorAll(".stone-swatch").forEach(s => s.classList.remove("selected"));
        if (stoneUploadPreview) stoneUploadPreview.style.display = "none";
        applyEditBtn.disabled = true;
        if (currentImageData) {
            drawModeBadge.classList.add("visible");
            renderInfo.textContent = "Draw a circle around the area you want to edit";
        }
    }

    // ===================================================================
    //  DIAMOND STUDIO — 3D Diamond Gallery + Placement
    // ===================================================================

    const diamondGallery = document.getElementById('diamond-gallery');
    const diamondPreview = document.getElementById('diamond-preview');
    const diamondPreviewImg = document.getElementById('diamond-preview-img');
    const diamondPreviewLabel = document.getElementById('diamond-preview-label');
    const placeDiamondBtn = document.getElementById('place-diamond-btn');
    const diamondPlacementStatus = document.getElementById('diamond-placement-status');
    const diamondPlacementText = document.getElementById('diamond-placement-text');
    const diamondResizePanel = document.getElementById('diamond-resize-panel');
    const diamondSizeSlider = document.getElementById('diamond-size-slider');
    const diamondSizeValue = document.getElementById('diamond-size-value');
    const diamondRemoveBtn = document.getElementById('diamond-remove-btn');
    const diamondDoneBtn = document.getElementById('diamond-done-btn');
    const diamondColorSwatches = document.getElementById('diamond-color-swatches');
    const diamondColorCustom = document.getElementById('diamond-color-custom');
    const diamondRotateX = document.getElementById('diamond-rotate-x');
    const diamondRotateY = document.getElementById('diamond-rotate-y');
    const diamondRotateZ = document.getElementById('diamond-rotate-z');
    const diamondRotateXValue = document.getElementById('diamond-rotate-x-value');
    const diamondRotateYValue = document.getElementById('diamond-rotate-y-value');
    const diamondRotateZValue = document.getElementById('diamond-rotate-z-value');
    const diamondRotateReset = document.getElementById('diamond-rotate-reset');

    // GLB Upload elements
    const diamondGlbInput = document.getElementById('diamond-glb-input');
    const diamondGlbUploadBtn = document.getElementById('diamond-glb-upload-btn');
    const diamondGlbPreview = document.getElementById('diamond-glb-preview');
    const diamondGlbName = document.getElementById('diamond-glb-name');
    const diamondGlbRemove = document.getElementById('diamond-glb-remove');
    const diamondGlbViewBtn = document.getElementById('diamond-glb-view-btn');
    const diamondGlbPlaceBtn = document.getElementById('diamond-glb-place-btn');

    let selectedDiamondImageUrl = null;
    let diamondPlacementMode = false;
    let diamondPlacementHandler = null;
    let uploadedDiamondGlbUrl = null;

    // Load diamond gallery from API
    async function loadDiamondGallery() {
        try {
            const res = await fetch('/api/diamonds');
            const diamonds = await res.json();

            if (!diamondGallery) return;
            diamondGallery.innerHTML = '';

            diamonds.forEach((diamond, idx) => {
                const card = document.createElement('div');
                card.className = 'diamond-gallery-card';
                card.dataset.diamondId = diamond.id;
                card.dataset.imageUrl = diamond.image_url;
                card.title = diamond.description;

                card.innerHTML = `
                    <img class="diamond-gallery-img"
                         src="${diamond.image_url}"
                         alt="${diamond.name}"
                         loading="lazy">
                    <div class="diamond-gallery-info">
                        <span class="diamond-gallery-name">${diamond.name}</span>
                        <span class="diamond-gallery-color">${diamond.color}</span>
                    </div>
                `;

                // Click to select this diamond
                card.addEventListener('click', () => {
                    // Toggle selection
                    const wasSelected = card.classList.contains('selected');

                    // Deselect all
                    diamondGallery.querySelectorAll('.diamond-gallery-card').forEach(c =>
                        c.classList.remove('selected')
                    );

                    if (wasSelected) {
                        // Deselect
                        selectedDiamondImageUrl = null;
                        diamondPreview.style.display = 'none';
                    } else {
                        // Select
                        card.classList.add('selected');
                        selectedDiamondImageUrl = diamond.image_url;

                        // Show preview
                        diamondPreviewImg.src = diamond.image_url;
                        diamondPreviewLabel.textContent = `${diamond.name} · ${diamond.color}`;
                        diamondPreview.style.display = 'block';
                        renderInfo.textContent = `💎 Selected: ${diamond.name} — Click "Place on Jewelry" to add it.`;
                    }
                });

                diamondGallery.appendChild(card);
            });
        } catch (err) {
            console.error('[Diamond Gallery] Load error:', err);
            if (diamondGallery) {
                diamondGallery.innerHTML = '<div class="diamond-gallery-loading"><span>Failed to load diamonds</span></div>';
            }
        }
    }

    // Load gallery on init
    loadDiamondGallery();

    // Place Diamond on Jewelry
    if (placeDiamondBtn) {
        placeDiamondBtn.addEventListener('click', () => {
            if (!viewer3d || !has3DModel) {
                alert('Please load a 3D model first before placing diamonds.');
                return;
            }
            if (!selectedDiamondImageUrl) {
                alert('Please select a diamond from the gallery first.');
                return;
            }

            if (diamondPlacementMode) {
                // Cancel placement mode
                exitDiamondPlacementMode();
            } else {
                // Enter placement mode
                enterDiamondPlacementMode();
            }
        });
    }

    function enterDiamondPlacementMode() {
        diamondPlacementMode = true;
        placeDiamondBtn.innerHTML = `
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
            <span>Cancel Placement</span>
        `;
        placeDiamondBtn.style.background = 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)';

        diamondPlacementStatus.style.display = 'flex';
        diamondPlacementText.textContent = 'Click on a part — or click into a gap to drop the diamond there.';
        renderInfo.textContent = '💎 PLACEMENT MODE — Hover a part, then click to place';

        wireDiamondPlacedCallback();
        viewer3d.enterPlacementMode({
            kind: 'parametric',
            imageUrl: selectedDiamondImageUrl,
        });
    }

    function exitDiamondPlacementMode() {
        diamondPlacementMode = false;
        placeDiamondBtn.innerHTML = `
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
                stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 2L2 7l10 5 10-5-10-5z" />
                <path d="M2 17l10 5 10-5" />
                <path d="M2 12l10 5 10-5" />
            </svg>
            <span>Place on Jewelry</span>
        `;
        placeDiamondBtn.style.background = '';

        diamondPlacementStatus.style.display = 'none';
        if (diamondResizePanel) diamondResizePanel.style.display = 'none';
        renderInfo.textContent = '💎 Diamond placement complete!';

        if (viewer3d) viewer3d.exitPlacementMode();
    }

    // ===================================================================
    //  DIAMOND GLB UPLOAD — Upload & View/Place Diamond GLB Files
    // ===================================================================

    // Upload button triggers file input
    if (diamondGlbUploadBtn && diamondGlbInput) {
        diamondGlbUploadBtn.addEventListener('click', () => {
            diamondGlbInput.click();
        });

        diamondGlbInput.addEventListener('change', async (e) => {
            const file = e.target.files[0];
            if (!file) return;

            const ext = file.name.split('.').pop().toLowerCase();
            if (!['glb', 'gltf'].includes(ext)) {
                alert('Only .glb and .gltf files are allowed.');
                return;
            }

            renderInfo.textContent = `⏳ Uploading ${file.name}…`;
            diamondGlbUploadBtn.disabled = true;

            try {
                const formData = new FormData();
                formData.append('file', file);

                const res = await fetch('/api/upload-diamond-glb', {
                    method: 'POST',
                    body: formData,
                });

                const data = await res.json();
                if (data.error) throw new Error(data.error);

                if (data.success) {
                    uploadedDiamondGlbUrl = data.url;
                    diamondGlbName.textContent = data.name;
                    diamondGlbPreview.style.display = 'block';
                    renderInfo.textContent = `💎 Diamond "${data.name}" uploaded (${data.size_kb}KB). View or place it!`;
                }
            } catch (err) {
                console.error('[Diamond GLB] Upload error:', err);
                renderInfo.textContent = `❌ Upload failed: ${err.message}`;
            } finally {
                diamondGlbUploadBtn.disabled = false;
                diamondGlbInput.value = '';
            }
        });
    }

    // Remove uploaded GLB
    if (diamondGlbRemove) {
        diamondGlbRemove.addEventListener('click', () => {
            uploadedDiamondGlbUrl = null;
            diamondGlbPreview.style.display = 'none';
            renderInfo.textContent = 'Diamond removed.';
        });
    }

    // View in 3D — Load the diamond GLB as main model in the viewer
    if (diamondGlbViewBtn) {
        diamondGlbViewBtn.addEventListener('click', () => {
            if (!uploadedDiamondGlbUrl) {
                alert('No diamond GLB uploaded.');
                return;
            }

            renderInfo.textContent = '💎 Loading diamond in 3D viewer…';

            // Load as a GLB model in the viewer
            if (viewer3d) {
                viewer3d.loadGLB(uploadedDiamondGlbUrl);
                has3DModel = true;
                // Note: don't overwrite currentJewelryGlbUrl here - diamond is temporary view
                renderInfo.textContent = '💎 Diamond loaded in 3D viewer!';
            } else {
                alert('3D viewer not initialized. Please upload or select an STL file first.');
            }
        });
    }

    // Place uploaded GLB diamond on jewelry
    if (diamondGlbPlaceBtn) {
        diamondGlbPlaceBtn.addEventListener('click', async () => {
            if (!viewer3d || !has3DModel) {
                alert('Please load a 3D jewelry model first.');
                return;
            }
            if (!uploadedDiamondGlbUrl) {
                alert('No diamond GLB uploaded.');
                return;
            }

            if (diamondPlacementMode) {
                exitGlbDiamondPlacement();
            } else {
                // If we were viewing the diamond, reload the jewelry first
                if (currentJewelryGlbUrl) {
                    renderInfo.textContent = '⏳ Reloading jewelry model…';
                    try {
                        await viewer3d.loadGLB(currentJewelryGlbUrl);
                        has3DModel = true;
                        renderInfo.textContent = '💎 Jewelry loaded. Click on it to place diamond!';
                    } catch (err) {
                        renderInfo.textContent = `❌ Failed to reload jewelry: ${err.message}`;
                        return;
                    }
                }
                enterGlbDiamondPlacement();
            }
        });
    }

    function enterGlbDiamondPlacement() {
        diamondPlacementMode = true;
        diamondGlbPlaceBtn.innerHTML = `
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
            <span>Cancel</span>
        `;
        diamondGlbPlaceBtn.style.background = 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)';

        diamondPlacementStatus.style.display = 'flex';
        diamondPlacementText.textContent = 'Hover any part — click to place the diamond model.';
        renderInfo.textContent = '💎 PLACEMENT MODE — Hover a part, then click to place';

        wireDiamondPlacedCallback();
        viewer3d.enterPlacementMode({
            kind: 'glb',
            url: uploadedDiamondGlbUrl,
        });
    }

    function exitGlbDiamondPlacement() {
        diamondPlacementMode = false;
        diamondGlbPlaceBtn.innerHTML = `
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M12 2L2 7l10 5 10-5-10-5z" />
                <path d="M2 17l10 5 10-5" />
            </svg>
            <span>Place on Jewelry</span>
        `;
        diamondGlbPlaceBtn.style.background = '';

        diamondPlacementStatus.style.display = 'none';
        if (diamondResizePanel) diamondResizePanel.style.display = 'none';
        renderInfo.textContent = '💎 Placement complete!';

        if (viewer3d) viewer3d.exitPlacementMode();
    }

    /* Wire the post-placement callback once viewer3d exists; harmless to re-assign. */
    function wireDiamondPlacedCallback() {
        if (!viewer3d) return;
        viewer3d.onDiamondPlaced = ({ partName }) => {
            diamondPlacementText.textContent = `✅ Placed on "${partName}". Resize or recolor below.`;
            renderInfo.textContent = `💎 Placed on "${partName}" — adjust size/color, click again, or finish.`;
            if (!diamondResizePanel) return;
            diamondResizePanel.style.display = 'flex';
            diamondSizeSlider.value = '1.0';
            diamondSizeValue.textContent = '1.00×';
            // Clear the "active" indicator on swatches — fresh diamond uses default color
            if (diamondColorSwatches) {
                diamondColorSwatches.querySelectorAll('.diamond-swatch.is-active').forEach((el) => {
                    el.classList.remove('is-active');
                });
            }
            // Reset rotation sliders to 0 — newly placed diamond uses its base orientation
            if (diamondRotateX) diamondRotateX.value = '0';
            if (diamondRotateY) diamondRotateY.value = '0';
            if (diamondRotateZ) diamondRotateZ.value = '0';
            if (diamondRotateXValue) diamondRotateXValue.textContent = '0°';
            if (diamondRotateYValue) diamondRotateYValue.textContent = '0°';
            if (diamondRotateZValue) diamondRotateZValue.textContent = '0°';
        };
    }

    /* Resize slider — controls the most recently placed diamond. */
    if (diamondSizeSlider) {
        diamondSizeSlider.addEventListener('input', () => {
            const v = parseFloat(diamondSizeSlider.value);
            diamondSizeValue.textContent = v.toFixed(2) + '×';
            if (viewer3d) viewer3d.setDiamondScale(v);
        });
    }

    if (diamondRemoveBtn) {
        diamondRemoveBtn.addEventListener('click', () => {
            if (!viewer3d) return;
            viewer3d.removeActiveDiamond();
            diamondResizePanel.style.display = 'none';
            diamondPlacementText.textContent = 'Click on a part — or click into a gap to drop the diamond there.';
        });
    }

    /* Color swatches — recolor the active diamond live. */
    function applyDiamondColor(hex, sourceEl) {
        if (!viewer3d) return;
        viewer3d.setDiamondColor(hex);
        if (!diamondColorSwatches) return;
        diamondColorSwatches.querySelectorAll('.diamond-swatch').forEach((el) => {
            el.classList.toggle('is-active', el === sourceEl);
        });
    }

    if (diamondColorSwatches) {
        diamondColorSwatches.querySelectorAll('button.diamond-swatch').forEach((btn) => {
            btn.addEventListener('click', () => applyDiamondColor(btn.dataset.color, btn));
        });
    }

    if (diamondColorCustom) {
        diamondColorCustom.addEventListener('input', () => {
            applyDiamondColor(diamondColorCustom.value, diamondColorCustom);
        });
    }

    /* Rotation sliders — rotate the active diamond around its placement axes. */
    function pushDiamondRotation() {
        if (!viewer3d) return;
        const x = diamondRotateX ? parseFloat(diamondRotateX.value) : 0;
        const y = diamondRotateY ? parseFloat(diamondRotateY.value) : 0;
        const z = diamondRotateZ ? parseFloat(diamondRotateZ.value) : 0;
        if (diamondRotateXValue) diamondRotateXValue.textContent = `${Math.round(x)}°`;
        if (diamondRotateYValue) diamondRotateYValue.textContent = `${Math.round(y)}°`;
        if (diamondRotateZValue) diamondRotateZValue.textContent = `${Math.round(z)}°`;
        viewer3d.setDiamondRotation(x, y, z);
    }

    [diamondRotateX, diamondRotateY, diamondRotateZ].forEach((el) => {
        if (el) el.addEventListener('input', pushDiamondRotation);
    });

    if (diamondRotateReset) {
        diamondRotateReset.addEventListener('click', () => {
            if (diamondRotateX) diamondRotateX.value = '0';
            if (diamondRotateY) diamondRotateY.value = '0';
            if (diamondRotateZ) diamondRotateZ.value = '0';
            pushDiamondRotation();
        });
    }

    if (diamondDoneBtn) {
        diamondDoneBtn.addEventListener('click', () => {
            // Exit whichever placement mode is active
            if (placeDiamondBtn && placeDiamondBtn.textContent.includes('Cancel')) {
                exitDiamondPlacementMode();
            } else if (diamondGlbPlaceBtn && diamondGlbPlaceBtn.textContent.trim() === 'Cancel') {
                exitGlbDiamondPlacement();
            } else {
                if (viewer3d) viewer3d.exitPlacementMode();
                diamondPlacementMode = false;
                diamondPlacementStatus.style.display = 'none';
                diamondResizePanel.style.display = 'none';
            }
        });
    }

    // --- Boot ---
    init();
});
