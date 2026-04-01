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
    const renderedImage  = document.getElementById("rendered-image");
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
        renderedImage.style.display = "none";
        loadingOverlay.style.display = "flex";
        renderInfo.textContent = "";
        downloadBtn.style.display = "none";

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
            renderedImage.src = data.image;
            renderedImage.style.display = "block";
            downloadBtn.style.display = "flex";

            const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);
            renderInfo.textContent = `Rendered in ${elapsed}s · ${resSelect.value}×${resSelect.value} · ${materialSelect.value}`;
        } catch (err) {
            renderInfo.textContent = `Error: ${err.message}`;
            placeholder.style.display = "flex";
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

    // --- Boot ---
    init();
});
