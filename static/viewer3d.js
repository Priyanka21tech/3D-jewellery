/**
 * viewer3d.js — Three.js STL/GLB Viewer Module
 * Provides interactive 3D rendering with PBR materials, smart part separation,
 * Blender GLB integration, and per-part coloring.
 */

import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/* Max face count before we skip part-separation (avoids freezing on large models) */
const MAX_FACES_FOR_SEPARATION = 100_000;

/* Jhumka part names based on vertical position (top to bottom) */
const JHUMKA_ZONE_NAMES = [
    "Hook / Ear Wire",
    "Top Cap",
    "Upper Dome",
    "Mid Body",
    "Bell / Skirt",
    "Lower Band",
    "Danglers",
    "Base Pendants",
];

/* Neutral color for all parts initially - users click to assign colors */
const NEUTRAL_COLOR = [0.75, 0.75, 0.75]; // Silver gray

/* Distinct part colors (used only for Randomize feature) */
const PART_COLORS = [
    [1.0, 0.85, 0.52],   // Gold
    [0.98, 0.98, 1.0],   // Silver
    [1.0, 0.72, 0.62],   // Rose Gold
    [0.88, 0.06, 0.37],  // Ruby
    [0.06, 0.32, 0.73],  // Sapphire
    [0.31, 0.78, 0.47],  // Emerald
    [0.60, 0.40, 0.80],  // Amethyst
    [0.95, 0.64, 0.37],  // Copper
    [0.73, 0.78, 0.84],  // Platinum
    [1.0, 0.78, 0.49],   // Topaz
    [0.50, 1.0, 0.83],   // Aquamarine
    [0.45, 0.21, 0.21],  // Garnet
];

/* ---------- Material Definitions (mirrors server-side) ---------- */
const MATERIAL_DEFS = {
    "Polished Gold": { color: [1.0, 0.85, 0.52], metalness: 1.0, roughness: 0.06 },
    "Rose Gold": { color: [1.0, 0.72, 0.62], metalness: 1.0, roughness: 0.10 },
    "Sterling Silver": { color: [0.98, 0.98, 1.0], metalness: 1.0, roughness: 0.30 },
    "Matte Black": { color: [0.08, 0.08, 0.08], metalness: 0.9, roughness: 0.6 },
    "Copper": { color: [0.95, 0.64, 0.37], metalness: 1.0, roughness: 0.15 },
    "Default Gray": { color: [0.6, 0.6, 0.6], metalness: 0.5, roughness: 0.4 },
};
// ─── Stone materials (MeshPhysicalMaterial) ──────────────────────────────
const STONE_MATERIAL_DEFS = {
    diamond: { color: 0xffffff, transmission: 0.95, ior: 2.42, roughness: 0.0, thickness: 2.0 },
    ruby: { color: 0xcc0011, transmission: 0.55, ior: 1.77, roughness: 0.05, thickness: 1.5 },
    sapphire: { color: 0x1133cc, transmission: 0.60, ior: 1.77, roughness: 0.04, thickness: 1.5 },
    emerald: { color: 0x00aa33, transmission: 0.50, ior: 1.58, roughness: 0.08, thickness: 1.5 },
    amethyst: { color: 0x8833cc, transmission: 0.55, ior: 1.54, roughness: 0.06, thickness: 1.2 },
    topaz: { color: 0xffaa33, transmission: 0.60, ior: 1.62, roughness: 0.05, thickness: 1.2 },
    aquamarine: { color: 0x33bbcc, transmission: 0.65, ior: 1.57, roughness: 0.05, thickness: 1.2 },
};

function createStoneMaterial(stoneType) {
    const def = STONE_MATERIAL_DEFS[stoneType] || STONE_MATERIAL_DEFS['diamond'];
    const mat = new THREE.MeshPhysicalMaterial({
        color: def.color,
        transmission: def.transmission,   // light andar se guzarta hai
        ior: def.ior,            // refraction index
        roughness: def.roughness,
        metalness: 0.0,
        thickness: def.thickness,
        reflectivity: 1.0,
        envMapIntensity: 2.5,
        transparent: true,
    });
    return mat;
}

class Viewer3D {
    constructor(container) {
        this.container = container;
        this.currentMaterialName = "Default Gray";
        this.parts = []; // Array of mesh parts
        this.selectedPart = null; // Currently selected part
        this.onPartSelected = null; // Callback when part is selected
        this.useDistinctColors = false; // Whether to use distinct colors per part

        /* ---- Scene ---- */
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0xffffff);

        /* ---- Camera ---- */
        this.camera = new THREE.PerspectiveCamera(
            45,
            container.clientWidth / container.clientHeight,
            0.01, 2000
        );
        this.camera.position.set(0, 0, 5);

        /* ---- Renderer ---- */
        this.renderer = new THREE.WebGLRenderer({
            antialias: true,
            preserveDrawingBuffer: true,
            alpha: false,
        });
        this.renderer.setSize(container.clientWidth, container.clientHeight);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.2;
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        container.appendChild(this.renderer.domElement);

        /* ---- OrbitControls ---- */
        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.08;
        this.controls.rotateSpeed = 0.8;
        this.controls.zoomSpeed = 1.0;
        this.controls.panSpeed = 0.5;
        this.controls.minDistance = 0.5;
        this.controls.maxDistance = 200;

        /* ---- Mesh state ---- */
        this.mesh = null;
        this.meshCenter = new THREE.Vector3();
        this.meshRadius = 1;

        /* ---- Selection outline helpers ---- */
        this.selectionOutline = null;

        /* ---- Diamond placement state ---- */
        this.diamonds = [];           // [{ mesh, light, baseScale }]
        this.activeDiamond = null;    // last placed (resize target)
        this.placementMode = false;
        this.placementSource = null;  // { kind: 'parametric'|'glb', url?, imageUrl? }
        this.hoveredPart = null;
        this.hoverOutline = null;     // separate outline so it doesn't collide with selection
        this.onDiamondPlaced = null;  // callback fired after a diamond is placed

        /* ---- Stone-seat anchors (pre-detected server-side) ---- */
        this.seats = [];           // raw {center, normal, radius, depth} from /api/seats
        this.seatMarkers = [];     // visible ring meshes for each seat
        this.hoveredSeat = null;
        this.seatsVisible = false;

        /* ---- Raycaster for click detection ---- */
        this.raycaster = new THREE.Raycaster();
        this.mouse = new THREE.Vector2();
        this._setupClickHandler();

        /* ---- Environment & Lights ---- */
        this._setupEnvironment();
        this._setupLights();

        /* ---- Animation loop ---- */
        this._animating = true;
        this._animate();

        /* ---- Responsive ---- */
        this._resizeObserver = new ResizeObserver(() => this.resize());
        this._resizeObserver.observe(container);
    }
    /* ========== Click + Hover Handlers ========== */
    _setupClickHandler() {
        let isMouseDown = false;
        let mouseDownPos = { x: 0, y: 0 };

        this.renderer.domElement.addEventListener('mousedown', (event) => {
            isMouseDown = true;
            mouseDownPos = { x: event.clientX, y: event.clientY };
        });

        this.renderer.domElement.addEventListener('mouseup', (event) => {
            if (!isMouseDown) return;
            isMouseDown = false;

            // Only trigger if mouse didn't move much (not a drag)
            const dx = event.clientX - mouseDownPos.x;
            const dy = event.clientY - mouseDownPos.y;
            if (Math.sqrt(dx * dx + dy * dy) > 5) return;

            if (this.placementMode) {
                this._handlePlacementMouseUp(event);
                return;
            }

            const intersects = this._raycastParts(event);
            if (intersects.length > 0) {
                this._selectPart(intersects[0].object);
            } else {
                this._deselectPart();
            }
        });

        // Hover highlight — only active during placement mode. Seats take precedence
        // over part hover so the user gets a clear "click here to set a stone" cue.
        this.renderer.domElement.addEventListener('mousemove', (event) => {
            if (!this.placementMode) return;
            const seatMarker = this._raycastSeats(event);
            if (seatMarker) {
                this._setHoveredSeat(seatMarker);
                this._setHoveredPart(null);
                this.renderer.domElement.style.cursor = 'pointer';
                return;
            }
            this._setHoveredSeat(null);
            const intersects = this._raycastParts(event);
            const hit = intersects.length > 0 ? intersects[0].object : null;
            this._setHoveredPart(hit);
            this.renderer.domElement.style.cursor = 'crosshair';
        });

        this.renderer.domElement.addEventListener('mouseleave', () => {
            if (this.placementMode) {
                this._setHoveredPart(null);
                this._setHoveredSeat(null);
            }
        });
    }

    _raycastParts(event) {
        const rect = this.renderer.domElement.getBoundingClientRect();
        this.mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        this.mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
        this.raycaster.setFromCamera(this.mouse, this.camera);
        return this.raycaster.intersectObjects(this.parts, false);
    }

    _raycastSeats(event) {
        if (!this.seatsVisible || this.seatMarkers.length === 0) return null;
        const rect = this.renderer.domElement.getBoundingClientRect();
        this.mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        this.mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
        this.raycaster.setFromCamera(this.mouse, this.camera);
        const hits = this.raycaster.intersectObjects(this.seatMarkers, false);
        return hits.length > 0 ? hits[0].object : null;
    }

    _placementFromSeat(seatData) {
        // Prefer the rim_center (a point on the bowl's rim plane) over the
        // cluster centroid (which sits at the bottom of the bowl). Older
        // detections only return `center`; fall back gracefully.
        const rim = Array.isArray(seatData.rim_center) ? seatData.rim_center : seatData.center;
        const point = new THREE.Vector3().fromArray(rim);
        const normal = new THREE.Vector3().fromArray(seatData.normal).normalize();
        // The averaged vertex normal of a concave cluster already points out of
        // the bowl (the direction the stone sits). Trust it — flipping to face
        // the camera was wrong for multi-stone pieces where seats face every
        // which way.
        return {
            point,
            normal,
            partName: 'Stone seat',
            radius: seatData.radius,
            seat: true,
        };
    }

    _setHoveredSeat(marker) {
        if (this.hoveredSeat === marker) return;
        if (this.hoveredSeat) {
            this.hoveredSeat.material.opacity = 0.55;
            this.hoveredSeat.material.color.setHex(0x00d4ff);
            this.hoveredSeat.scale.setScalar(1.0);
        }
        this.hoveredSeat = marker;
        if (marker) {
            marker.material.opacity = 0.95;
            marker.material.color.setHex(0x66f0ff);
            marker.scale.setScalar(1.18);
        }
    }

    /* ========== Stone-Seat Markers ========== */
    /* Render a clickable ring at every detected seat. Markers stay hidden until
     * placement mode is entered, then pop into view as snap targets. */
    loadSeats(seats) {
        this.clearSeats();
        if (!Array.isArray(seats) || seats.length === 0) return;
        this.seats = seats;

        const upZ = new THREE.Vector3(0, 0, 1);
        const offset = this.meshRadius * 0.003;
        for (let i = 0; i < seats.length; i++) {
            const s = seats[i];
            if (!s || !Array.isArray(s.center) || !Array.isArray(s.normal)) continue;
            const r = Math.max(s.radius || 0, this.meshRadius * 0.005);
            const geom = new THREE.RingGeometry(r * 0.85, r * 1.15, 32);
            const mat = new THREE.MeshBasicMaterial({
                color: 0x00d4ff,
                transparent: true,
                opacity: 0.55,
                side: THREE.DoubleSide,
                depthTest: false, // marker shows even when behind metal
            });
            const ring = new THREE.Mesh(geom, mat);

            // RingGeometry lies in XY plane (normal = +Z). Rotate so its normal == seat normal.
            const n = new THREE.Vector3().fromArray(s.normal).normalize();
            const q = new THREE.Quaternion().setFromUnitVectors(upZ, n);
            ring.quaternion.copy(q);
            // Draw the marker at the rim plane (where the stone will sit), not the
            // bowl-bottom centroid. Older detections without rim_center fall back
            // to `center`.
            const ringPos = Array.isArray(s.rim_center) ? s.rim_center : s.center;
            ring.position.set(ringPos[0], ringPos[1], ringPos[2])
                .add(n.clone().multiplyScalar(offset));
            ring.renderOrder = 1000;
            ring.visible = this.seatsVisible;
            ring.userData.isSeat = true;
            ring.userData.seatIndex = i;
            ring.userData.seatData = s;

            this.scene.add(ring);
            this.seatMarkers.push(ring);
        }
    }

    clearSeats() {
        this.seatMarkers.forEach(m => {
            this.scene.remove(m);
            m.geometry.dispose();
            m.material.dispose();
        });
        this.seatMarkers = [];
        this.seats = [];
        this.hoveredSeat = null;
    }

    setSeatsVisible(visible) {
        this.seatsVisible = !!visible;
        this.seatMarkers.forEach(m => { m.visible = this.seatsVisible; });
        if (!this.seatsVisible) this._setHoveredSeat(null);
    }

    _setHoveredPart(part) {
        if (this.hoveredPart === part) return;
        // Clear old hover outline. We share each part's geometry (not a clone), so
        // only dispose the material — never the geometry.
        if (this.hoverOutline) {
            this.scene.remove(this.hoverOutline);
            this.hoverOutline.material.dispose();
            this.hoverOutline = null;
        }
        this.hoveredPart = part;
        if (!part) return;

        // Translucent purple wireframe outline that follows the part's geometry.
        const outlineMat = new THREE.MeshBasicMaterial({
            color: 0xa78bfa,
            wireframe: true,
            transparent: true,
            opacity: 0.55,
            depthTest: true,
        });
        this.hoverOutline = new THREE.Mesh(part.geometry, outlineMat);
        this.hoverOutline.position.copy(part.position);
        this.hoverOutline.rotation.copy(part.rotation);
        this.hoverOutline.scale.copy(part.scale);
        this.hoverOutline.renderOrder = 998;
        this.scene.add(this.hoverOutline);
    }

    _selectPart(part) {
        // Deselect previous
        if (this.selectedPart && this.selectedPart !== part) {
            this._removeSelectionHighlight(this.selectedPart);
        }

        // Select new part
        this.selectedPart = part;
        this._applySelectionHighlight(part);

        // Trigger callback
        if (this.onPartSelected) {
            this.onPartSelected(part);
        }
    }

    _deselectPart() {
        if (this.selectedPart) {
            this._removeSelectionHighlight(this.selectedPart);
            this.selectedPart = null;
            if (this.onPartSelected) {
                this.onPartSelected(null);
            }
        }
    }

    _applySelectionHighlight(part) {
        // Remove existing outline
        this._removeSelectionOutline();

        // Apply emissive highlight
        if (!part.userData.originalEmissive) {
            part.userData.originalEmissive = part.material.emissive.getHex();
        }
        part.material.emissive.setHex(0x333333);

        // Create wireframe outline
        const outlineGeom = part.geometry.clone();
        const outlineMat = new THREE.MeshBasicMaterial({
            color: 0xa78bfa,
            wireframe: true,
            transparent: true,
            opacity: 0.4,
            depthTest: true,
        });
        this.selectionOutline = new THREE.Mesh(outlineGeom, outlineMat);
        this.selectionOutline.position.copy(part.position);
        this.selectionOutline.rotation.copy(part.rotation);
        this.selectionOutline.scale.copy(part.scale);
        this.selectionOutline.renderOrder = 999;
        this.scene.add(this.selectionOutline);
    }

    _removeSelectionHighlight(part) {
        if (part && part.userData.originalEmissive !== undefined) {
            part.material.emissive.setHex(part.userData.originalEmissive);
        }
        this._removeSelectionOutline();
    }

    _removeSelectionOutline() {
        if (this.selectionOutline) {
            this.scene.remove(this.selectionOutline);
            this.selectionOutline.geometry.dispose();
            this.selectionOutline.material.dispose();
            this.selectionOutline = null;
        }
    }

    /* ========== Environment Map (for metallic reflections) ========== */
    _setupEnvironment() {
        const pmrem = new THREE.PMREMGenerator(this.renderer);
        pmrem.compileCubemapShader();

        // Build a tiny studio-like env scene
        const envScene = new THREE.Scene();
        envScene.background = new THREE.Color(0x888888);

        const makePlane = (color, w, h, pos) => {
            const m = new THREE.Mesh(
                new THREE.PlaneGeometry(w, h),
                new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })
            );
            m.position.copy(pos);
            m.lookAt(0, 0, 0);
            return m;
        };

        envScene.add(makePlane(0xffffff, 20, 20, new THREE.Vector3(0, 8, 0)));
        envScene.add(makePlane(0xccddff, 10, 10, new THREE.Vector3(6, 4, 6)));
        envScene.add(makePlane(0xffeedd, 10, 10, new THREE.Vector3(-6, 4, -4)));
        envScene.add(makePlane(0xe0e0e0, 14, 14, new THREE.Vector3(0, -6, 0)));

        this.envMap = pmrem.fromScene(envScene, 0.04).texture;
        this.scene.environment = this.envMap;
        pmrem.dispose();
    }

    /* ========== Lights ========== */
    _setupLights() {
        const key = new THREE.DirectionalLight(0xffffff, 3);
        key.position.set(5, 5, 5);
        this.scene.add(key);

        const fill = new THREE.DirectionalLight(0xffffff, 1.5);
        fill.position.set(-5, 3, -3);
        this.scene.add(fill);

        const rim = new THREE.DirectionalLight(0xaaccff, 1);
        rim.position.set(0, -3, -5);
        this.scene.add(rim);

        this.scene.add(new THREE.AmbientLight(0x606068, 0.6));
    }

    /* ========== Animation ========== */
    _animate() {
        if (!this._animating) return;
        requestAnimationFrame(() => this._animate());
        this.controls.update();
        this.renderer.render(this.scene, this.camera);
    }

    /* ========== Load STL ========== */
    async loadSTL(url, materialName, separateParts = true, separationMode = 'auto') {
        const geometry = await new Promise((resolve, reject) => {
            const loader = new STLLoader();
            loader.load(url, resolve, undefined, reject);
        });

        // Remove existing mesh and parts
        this._clearScene();

        // Center geometry
        geometry.computeBoundingBox();
        const center = new THREE.Vector3();
        geometry.boundingBox.getCenter(center);
        geometry.translate(-center.x, -center.y, -center.z);

        // Smooth normals
        geometry.computeVertexNormals();
        geometry.computeBoundingSphere();

        this.meshCenter.set(0, 0, 0);
        this.meshRadius = geometry.boundingSphere.radius;

        const index = geometry.index;
        const vertexCount = geometry.attributes.position.count;
        const faceCount = index ? index.count / 3 : vertexCount / 3;

        // Auto-skip separation for large models to avoid freezing
        const doSeparate = separateParts && faceCount <= MAX_FACES_FOR_SEPARATION;
        if (separateParts && faceCount > MAX_FACES_FOR_SEPARATION) {
            console.warn(
                `[Viewer3D] Model has ${faceCount.toLocaleString()} faces — skipping part separation for performance (limit: ${MAX_FACES_FOR_SEPARATION.toLocaleString()})`
            );
        }

        const def = MATERIAL_DEFS[materialName] || MATERIAL_DEFS["Default Gray"];

        const MIN_DESIRED_PARTS = 6; // We want at least this many selectable parts

        if (doSeparate) {
            let partGeoms;
            let usedHeightZones = false;

            if (separationMode === 'height') {
                // Force height-zone separation on the whole model
                console.log('[Viewer3D] Using height-zone separation (user selected)');
                partGeoms = this._separateByHeightZones(geometry, 8);
                usedHeightZones = true;
                console.log(`[Viewer3D] Height separation created ${partGeoms.length} zones`);
            } else {
                // Auto mode: try union-find first
                partGeoms = this._separateGeometryIntoParts(geometry);
                usedHeightZones = false;
                console.log(`[Viewer3D] Union-find found ${partGeoms.length} loose parts`);

                // If too few parts, subdivide each large part using height zones
                if (partGeoms.length < MIN_DESIRED_PARTS) {
                    console.log(`[Viewer3D] Only ${partGeoms.length} parts (< ${MIN_DESIRED_PARTS}) — subdividing each part with height zones`);
                    const subdivided = [];

                    // Calculate how many zones per part to reach our target
                    const zonesPerPart = Math.max(2, Math.ceil(MIN_DESIRED_PARTS / partGeoms.length));

                    for (let p = 0; p < partGeoms.length; p++) {
                        const partGeom = partGeoms[p];
                        const partFaceCount = partGeom.index
                            ? partGeom.index.count / 3
                            : partGeom.attributes.position.count / 3;

                        // Only subdivide parts with enough faces (> 50 faces)
                        if (partFaceCount > 50) {
                            const subParts = this._separateByHeightZones(partGeom, zonesPerPart);
                            console.log(`[Viewer3D]   Part ${p} (${partFaceCount} faces) → ${subParts.length} sub-zones`);
                            subdivided.push(...subParts);
                        } else {
                            // Small part — keep as-is (beads, hooks, etc.)
                            console.log(`[Viewer3D]   Part ${p} (${partFaceCount} faces) → kept as-is (too small)`);
                            subdivided.push(partGeom);
                        }
                    }

                    partGeoms = subdivided;
                    usedHeightZones = true;
                }
            }

            console.log(`[Viewer3D] Separated into ${partGeoms.length} parts${usedHeightZones ? ' (height zones)' : ' (loose parts)'}`);

            partGeoms.forEach((partGeom, idx) => {
                // Use neutral color - users click to assign colors
                const partColor = NEUTRAL_COLOR;

                console.log(`[Viewer3D] Part ${idx}: neutral color (click to change)`);

                const mat = new THREE.MeshPhysicalMaterial({
                    color: new THREE.Color(partColor[0], partColor[1], partColor[2]),
                    metalness: def.metalness,
                    roughness: def.roughness,
                    envMapIntensity: 1.5,
                    clearcoat: def.metalness > 0.8 ? 0.3 : 0,
                    clearcoatRoughness: 0.2,
                });

                const partMesh = new THREE.Mesh(partGeom, mat);
                partMesh.userData.partIndex = idx;
                partMesh.userData.partName = this._getPartName(idx, partGeoms.length, partGeom, usedHeightZones);
                partMesh.userData.originalColor = [...partColor];
                this.scene.add(partMesh);
                this.parts.push(partMesh);
            });
        } else {
            // Single mesh — fast path
            const mat = new THREE.MeshPhysicalMaterial({
                color: new THREE.Color(def.color[0], def.color[1], def.color[2]),
                metalness: def.metalness,
                roughness: def.roughness,
                envMapIntensity: 1.5,
                clearcoat: def.metalness > 0.8 ? 0.3 : 0,
                clearcoatRoughness: 0.2,
            });
            this.mesh = new THREE.Mesh(geometry, mat);
            this.mesh.userData.partIndex = 0;
            this.mesh.userData.partName = "Full Model";
            this.mesh.userData.originalColor = [def.color[0], def.color[1], def.color[2]];
            this.scene.add(this.mesh);
            this.parts = [this.mesh];
        }

        this.currentMaterialName = materialName;

        // Fit camera to model
        this._fitCamera(45, 30);
        this.controls.target.copy(this.meshCenter);
        this.controls.update();

        return this.getPartsInfo();
    }

    /* ========== Load GLB File (Blender-converted, with named parts) ========== */
    async loadGLB(url) {
        this._clearScene();

        const gltf = await new Promise((resolve, reject) => {
            const loader = new GLTFLoader();
            loader.load(url, resolve, undefined, reject);
        });

        console.log('[Viewer3D] GLB loaded, traversing scene...');

        // Collect all mesh objects from the GLB
        const meshes = [];
        gltf.scene.traverse((child) => {
            if (child.isMesh) {
                meshes.push(child);
            }
        });

        console.log(`[Viewer3D] Found ${meshes.length} mesh parts in GLB`);

        // Compute overall bounding box for centering
        const overallBox = new THREE.Box3();
        meshes.forEach(m => {
            m.geometry.computeBoundingBox();
            const box = m.geometry.boundingBox.clone();
            box.applyMatrix4(m.matrixWorld);
            overallBox.union(box);
        });

        const center = new THREE.Vector3();
        overallBox.getCenter(center);
        const sphere = overallBox.getBoundingSphere(new THREE.Sphere());
        this.meshRadius = sphere.radius;
        this.meshCenter.set(0, 0, 0);

        // Add each mesh as a selectable part
        meshes.forEach((mesh, idx) => {
            // Clone geometry and apply world transform so positions are absolute
            const geom = mesh.geometry.clone();
            geom.applyMatrix4(mesh.matrixWorld);
            // Center it
            geom.translate(-center.x, -center.y, -center.z);
            geom.computeVertexNormals();

            // Use neutral color for all parts - users click to assign colors
            const partColor = [...NEUTRAL_COLOR];

            const mat = new THREE.MeshPhysicalMaterial({
                color: new THREE.Color(partColor[0], partColor[1], partColor[2]),
                metalness: 0.85,
                roughness: 0.15,
                envMapIntensity: 1.5,
                clearcoat: 0.3,
                clearcoatRoughness: 0.2,
            });

            const partMesh = new THREE.Mesh(geom, mat);
            partMesh.userData.partIndex = idx;
            partMesh.userData.partName = mesh.name || `Part ${idx + 1}`;
            partMesh.userData.originalColor = partColor;

            console.log(`[Viewer3D]   Part ${idx}: "${partMesh.userData.partName}" neutral color (${geom.attributes.position.count} verts)`);

            this.scene.add(partMesh);
            this.parts.push(partMesh);
        });

        this.useDistinctColors = true;

        // Fit camera
        this._fitCamera(45, 30);
        this.controls.target.copy(this.meshCenter);
        this.controls.update();

        return this.getPartsInfo();
    }

    /* ========== Load Multiple STL Files as Separate Parts (Blender) ========== */
    async loadSeparatedParts(partData, materialName) {
        // partData = [{ url, name }, ...]
        this._clearScene();

        const loader = new STLLoader();
        const def = MATERIAL_DEFS[materialName] || MATERIAL_DEFS["Default Gray"];
        const allPositions = [];

        for (let idx = 0; idx < partData.length; idx++) {
            const { url, name } = partData[idx];
            const geometry = await new Promise((resolve, reject) => {
                loader.load(url, resolve, undefined, reject);
            });

            // Collect positions for centering
            const pos = geometry.attributes.position;
            for (let i = 0; i < pos.count; i++) {
                allPositions.push(new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)));
            }

            geometry.computeVertexNormals();

            const partColor = [...NEUTRAL_COLOR];
            const mat = new THREE.MeshPhysicalMaterial({
                color: new THREE.Color(partColor[0], partColor[1], partColor[2]),
                metalness: def.metalness,
                roughness: def.roughness,
                envMapIntensity: 1.5,
                clearcoat: def.metalness > 0.8 ? 0.3 : 0,
                clearcoatRoughness: 0.2,
            });

            const mesh = new THREE.Mesh(geometry, mat);
            mesh.userData.partIndex = idx;
            mesh.userData.partName = name || `Part ${idx + 1}`;
            mesh.userData.originalColor = partColor;
            this.scene.add(mesh);
            this.parts.push(mesh);
        }

        // Center all parts
        if (allPositions.length > 0) {
            const box = new THREE.Box3().setFromPoints(allPositions);
            const center = new THREE.Vector3();
            box.getCenter(center);

            this.parts.forEach(part => {
                part.geometry.translate(-center.x, -center.y, -center.z);
            });

            this.meshCenter.set(0, 0, 0);
            const sphere = box.getBoundingSphere(new THREE.Sphere());
            this.meshRadius = sphere.radius;
        }

        this.useDistinctColors = true;
        this.currentMaterialName = materialName;

        this._fitCamera(45, 30);
        this.controls.target.copy(this.meshCenter);
        this.controls.update();

        return this.getPartsInfo();
    }

    /* ========== Clear Scene ========== */
    _clearScene() {
        if (this.mesh) {
            this.scene.remove(this.mesh);
            this.mesh.geometry.dispose();
            this.mesh.material.dispose();
            this.mesh = null;
        }
        this.parts.forEach(part => {
            this.scene.remove(part);
            part.geometry.dispose();
            part.material.dispose();
        });
        this.parts = [];
        this.selectedPart = null;
        this._removeSelectionOutline();
        // Drop any placed diamonds and reset hover/placement state
        this.removeDiamonds();
        this._setHoveredPart(null);
        // Detected seats are model-specific — drop them on scene reload.
        this.clearSeats();
    }

    /* ========== Generate Part Name Based on Position ========== */
    _getPartName(idx, totalParts, geometry, isHeightZone) {
        if (isHeightZone) {
            // Name based on position in the jhumka
            if (totalParts <= JHUMKA_ZONE_NAMES.length) {
                // Map zones to distributed names
                const nameIdx = Math.floor(idx * JHUMKA_ZONE_NAMES.length / totalParts);
                return JHUMKA_ZONE_NAMES[Math.min(nameIdx, JHUMKA_ZONE_NAMES.length - 1)];
            }
            return `Zone ${idx + 1}`;
        }

        // For loose parts, compute bounding box to guess name
        geometry.computeBoundingBox();
        const bbox = geometry.boundingBox;
        const sizeY = bbox.max.y - bbox.min.y;
        const sizeX = bbox.max.x - bbox.min.x;
        const volume = (bbox.max.x - bbox.min.x) * (bbox.max.y - bbox.min.y) * (bbox.max.z - bbox.min.z);

        const vertCount = geometry.attributes.position.count;
        if (vertCount < 100) return `Detail ${idx + 1}`;
        if (vertCount < 500) return `Small Part ${idx + 1}`;

        return `Part ${idx + 1}`;
    }

    /* ========== Separate Geometry into Parts (Union-Find, typed arrays) ========== */
    _separateGeometryIntoParts(geometry) {
        const position = geometry.attributes.position;
        const index = geometry.index;
        const vertexCount = position.count;
        const faceCount = index ? index.count / 3 : vertexCount / 3;

        /*
         * Union-Find on FACES: two faces are connected if they share a vertex.
         * We map every vertex to the first face that used it, then union all
         * faces that share a vertex. This is O(V + F · α(F)) ≈ linear.
         */
        const parent = new Int32Array(faceCount);
        const rank = new Uint8Array(faceCount);
        for (let i = 0; i < faceCount; i++) parent[i] = i;

        function find(x) {
            while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
            return x;
        }
        function union(a, b) {
            a = find(a); b = find(b);
            if (a === b) return;
            if (rank[a] < rank[b]) { const t = a; a = b; b = t; }
            parent[b] = a;
            if (rank[a] === rank[b]) rank[a]++;
        }

        // vertexOwner[v] = first face that used vertex v  (-1 = unseen)
        const vertexOwner = new Int32Array(vertexCount).fill(-1);

        for (let f = 0; f < faceCount; f++) {
            for (let j = 0; j < 3; j++) {
                const vi = index ? index.getX(f * 3 + j) : f * 3 + j;
                if (vertexOwner[vi] === -1) {
                    vertexOwner[vi] = f;
                } else {
                    union(f, vertexOwner[vi]);
                }
            }
        }

        // Group faces by root
        const groups = new Map();
        for (let f = 0; f < faceCount; f++) {
            const root = find(f);
            if (!groups.has(root)) groups.set(root, []);
            groups.get(root).push(f);
        }

        // If only 1 component, skip rebuilding — just return original
        if (groups.size <= 1) return [geometry];

        // Build separate BufferGeometries
        return this._buildGeometriesFromFaceGroups(geometry, groups);
    }

    /* ========== Height-Zone Separation (for single connected meshes) ========== */
    _separateByHeightZones(geometry, numZones = 8) {
        const position = geometry.attributes.position;
        const index = geometry.index;
        const faceCount = index ? index.count / 3 : position.count / 3;
        const vertexCount = position.count;

        // Auto-detect tallest axis (X=0, Y=1, Z=2)
        let mins = [Infinity, Infinity, Infinity];
        let maxs = [-Infinity, -Infinity, -Infinity];
        for (let v = 0; v < vertexCount; v++) {
            const x = position.getX(v), y = position.getY(v), z = position.getZ(v);
            if (x < mins[0]) mins[0] = x; if (x > maxs[0]) maxs[0] = x;
            if (y < mins[1]) mins[1] = y; if (y > maxs[1]) maxs[1] = y;
            if (z < mins[2]) mins[2] = z; if (z > maxs[2]) maxs[2] = z;
        }
        const extents = [maxs[0] - mins[0], maxs[1] - mins[1], maxs[2] - mins[2]];
        const upAxis = extents.indexOf(Math.max(...extents)); // tallest axis = "up"
        const getAxisVal = (vi) => {
            if (upAxis === 0) return position.getX(vi);
            if (upAxis === 1) return position.getY(vi);
            return position.getZ(vi);
        };
        console.log(`[Viewer3D] Height separation using axis ${['X', 'Y', 'Z'][upAxis]} (extents: ${extents.map(e => e.toFixed(2)).join(', ')}), requesting ${numZones} zones`);

        // Compute centroid along up-axis for each face
        const faceData = new Array(faceCount);
        let minH = Infinity, maxH = -Infinity;

        for (let f = 0; f < faceCount; f++) {
            let sumH = 0;
            for (let j = 0; j < 3; j++) {
                const vi = index ? index.getX(f * 3 + j) : f * 3 + j;
                sumH += getAxisVal(vi);
            }
            const centroid = sumH / 3;
            faceData[f] = { faceIdx: f, h: centroid };
            minH = Math.min(minH, centroid);
            maxH = Math.max(maxH, centroid);
        }

        const range = maxH - minH;
        if (range < 0.001) return [geometry]; // Flat model

        // ===== QUANTILE-BASED SEPARATION =====
        // Sort all faces by height, then split into N equal-sized groups.
        // This GUARANTEES exactly numZones parts regardless of face distribution.
        faceData.sort((a, b) => a.h - b.h);

        const facesPerZone = Math.floor(faceCount / numZones);
        const remainder = faceCount % numZones;

        const groups = new Map();
        let faceOffset = 0;

        for (let z = 0; z < numZones; z++) {
            // Distribute remainder faces across first few zones
            const zoneSize = facesPerZone + (z < remainder ? 1 : 0);
            const zoneFaces = [];

            for (let i = 0; i < zoneSize && faceOffset < faceCount; i++) {
                zoneFaces.push(faceData[faceOffset].faceIdx);
                faceOffset++;
            }

            if (zoneFaces.length > 0) {
                groups.set(z, zoneFaces);
            }
        }

        console.log(`[Viewer3D] Quantile separation: ${groups.size} zones, ~${facesPerZone} faces each`);

        // Log zone height ranges for debugging
        for (const [zoneIdx, faces] of groups) {
            const heights = faces.map(f => {
                let sumH = 0;
                for (let j = 0; j < 3; j++) {
                    const vi = index ? index.getX(f * 3 + j) : f * 3 + j;
                    sumH += getAxisVal(vi);
                }
                return sumH / 3;
            });
            const zMin = Math.min(...heights);
            const zMax = Math.max(...heights);
            console.log(`[Viewer3D]   Zone ${zoneIdx}: ${faces.length} faces, height ${zMin.toFixed(3)} → ${zMax.toFixed(3)}`);
        }

        // Build geometries
        return this._buildGeometriesFromFaceGroups(geometry, groups);
    }

    /* ========== Build Geometries from Face Groups ========== */
    _buildGeometriesFromFaceGroups(geometry, groups) {
        const position = geometry.attributes.position;
        const index = geometry.index;
        const hasNormals = !!geometry.attributes.normal;
        const srcPos = position.array;
        const srcNorm = hasNormals ? geometry.attributes.normal.array : null;

        const results = [];
        // Sort groups by key to maintain consistent ordering
        const sortedKeys = [...groups.keys()].sort((a, b) => a - b);

        for (const key of sortedKeys) {
            const faceIndices = groups.get(key);
            if (faceIndices.length === 0) continue;

            const triCount = faceIndices.length;
            const pos = new Float32Array(triCount * 9);
            const nrm = hasNormals ? new Float32Array(triCount * 9) : null;
            let offset = 0;

            for (let t = 0; t < triCount; t++) {
                const fi = faceIndices[t];
                for (let j = 0; j < 3; j++) {
                    const vi = index ? index.getX(fi * 3 + j) : fi * 3 + j;
                    const vi3 = vi * 3;
                    pos[offset] = srcPos[vi3];
                    pos[offset + 1] = srcPos[vi3 + 1];
                    pos[offset + 2] = srcPos[vi3 + 2];
                    if (nrm) {
                        nrm[offset] = srcNorm[vi3];
                        nrm[offset + 1] = srcNorm[vi3 + 1];
                        nrm[offset + 2] = srcNorm[vi3 + 2];
                    }
                    offset += 3;
                }
            }

            const newGeom = new THREE.BufferGeometry();
            newGeom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
            if (nrm) {
                newGeom.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
            } else {
                newGeom.computeVertexNormals();
            }
            results.push(newGeom);
        }

        return results;
    }

    /* ========== Get Parts Info (for UI) ========== */
    getPartsInfo() {
        return this.parts.map((part, idx) => {
            const color = part.material.color;
            return {
                index: idx,
                name: part.userData.partName || `Part ${idx + 1}`,
                color: '#' + color.getHexString(),
                vertexCount: part.geometry.attributes.position.count,
                metalness: part.material.metalness,
                roughness: part.material.roughness,
            };
        });
    }

    /* ========== Public: select part by index ========== */
    selectPart(index) {
        if (index >= 0 && index < this.parts.length) {
            this._selectPart(this.parts[index]);
        }
    }

    /* ========== Select Part by Index (from UI panel) ========== */
    selectPartByIndex(index) {
        if (index >= 0 && index < this.parts.length) {
            this._selectPart(this.parts[index]);
        } else {
            this._deselectPart();
        }
    }

    /* ========== Set Material ========== */
    setMaterial(name) {
        const def = MATERIAL_DEFS[name] || MATERIAL_DEFS["Default Gray"];
        this.parts.forEach((part, idx) => {
            if (!this.useDistinctColors) {
                part.material.color.setRGB(def.color[0], def.color[1], def.color[2]);
            }
            part.material.metalness = def.metalness;
            part.material.roughness = def.roughness;
            part.material.clearcoat = def.metalness > 0.8 ? 0.3 : 0;
            part.material.needsUpdate = true;
        });
        this.currentMaterialName = name;
    }

    /* ========== Change Color of Selected Part ========== */
    setPartColor(hexColor) {
        if (!this.selectedPart) return;
        this.selectedPart.material.color.setHex(hexColor);
        this.selectedPart.material.needsUpdate = true;
    }

    /* ========== Change Color of Specific Part by Index ========== */
    setPartColorByIndex(index, hexColor) {
        if (index >= 0 && index < this.parts.length) {
            this.parts[index].material.color.setHex(hexColor);
            this.parts[index].material.needsUpdate = true;
        }
    }

    /* ========== Set Part Material Properties by Index ========== */
    setPartMaterialProps(index, props) {
        if (index < 0 || index >= this.parts.length) return;
        const mat = this.parts[index].material;

        if (props.color !== undefined) {
            mat.color.setHex(typeof props.color === 'string' ? parseInt(props.color.replace('#', '0x')) : props.color);
        }
        if (props.metalness !== undefined) mat.metalness = props.metalness;
        if (props.roughness !== undefined) mat.roughness = props.roughness;
        if (props.clearcoat !== undefined) mat.clearcoat = props.clearcoat;
        mat.needsUpdate = true;
    }

    /* ========== Apply Material Preset to a Part ========== */
    applyMaterialPresetToPart(index, presetName) {
        const def = MATERIAL_DEFS[presetName];
        if (!def || index < 0 || index >= this.parts.length) return;
        const mat = this.parts[index].material;
        mat.color.setRGB(def.color[0], def.color[1], def.color[2]);
        mat.metalness = def.metalness;
        mat.roughness = def.roughness;
        mat.clearcoat = def.metalness > 0.8 ? 0.3 : 0;
        mat.needsUpdate = true;
    }

    /* ========== Set Scale (Size) ========== */
    setScale(factor) {
        this.parts.forEach(part => {
            part.scale.setScalar(factor);
        });
    }

    /* ========== Camera ========== */
    setCameraFromAngles(angleDeg, pitchDeg) {
        this._fitCamera(angleDeg, pitchDeg);
    }

    _fitCamera(angleDeg, pitchDeg) {
        const a = THREE.MathUtils.degToRad(angleDeg);
        const p = THREE.MathUtils.degToRad(pitchDeg);
        const d = this.meshRadius * 2.8;

        this.camera.position.set(
            d * Math.cos(p) * Math.sin(a),
            d * Math.sin(p),
            d * Math.cos(p) * Math.cos(a),
        );
        this.camera.lookAt(this.meshCenter);
        this.controls.target.copy(this.meshCenter);
        this.controls.update();
    }

    /* ========== Capture to Data URL ========== */
    captureImage() {
        this.renderer.render(this.scene, this.camera);
        return this.renderer.domElement.toDataURL('image/png');
    }

    /* ========== Capture from a Specific Angle ========== */
    captureFromAngle(angleDeg, pitchDeg) {
        // Save current camera state
        const savedPos = this.camera.position.clone();
        const savedTarget = this.controls.target.clone();

        // Move camera to the requested pose
        this._fitCamera(angleDeg, pitchDeg);

        // Render and capture
        this.renderer.render(this.scene, this.camera);
        const dataUrl = this.renderer.domElement.toDataURL('image/png');

        // Restore original camera position
        this.camera.position.copy(savedPos);
        this.controls.target.copy(savedTarget);
        this.camera.lookAt(savedTarget);
        this.controls.update();

        return dataUrl;
    }

    /* ========== Capture a Single Part Thumbnail ========== */
    capturePartThumbnail(partIndex, size = 256) {
        if (partIndex < 0 || partIndex >= this.parts.length) return null;
        const savedVisibility = this.parts.map(p => p.visible);
        const savedPos = this.camera.position.clone();
        const savedTarget = this.controls.target.clone();
        const savedAspect = this.camera.aspect;
        const savedBg = this.scene.background.clone();

        // Use dark background for better contrast with silver/gray parts
        this.scene.background = new THREE.Color(0x1a1c28);

        this.parts.forEach((p, i) => { p.visible = (i === partIndex); });
        const part = this.parts[partIndex];
        part.geometry.computeBoundingBox();
        const box = part.geometry.boundingBox;
        const partCenter = new THREE.Vector3();
        box.getCenter(partCenter);
        const partSphere = box.getBoundingSphere(new THREE.Sphere());
        const partRadius = partSphere.radius;
        this.camera.aspect = 1;
        this.camera.updateProjectionMatrix();
        const dist = partRadius * 2.8;
        this.camera.position.set(
            partCenter.x + dist * 0.6,
            partCenter.y + dist * 0.3,
            partCenter.z + dist * 0.8
        );
        this.camera.lookAt(partCenter);
        const rt = new THREE.WebGLRenderTarget(size, size);
        this.renderer.setRenderTarget(rt);
        this.renderer.render(this.scene, this.camera);
        this.renderer.setRenderTarget(null);
        const pixels = new Uint8Array(size * size * 4);
        this.renderer.readRenderTargetPixels(rt, 0, 0, size, size, pixels);
        rt.dispose();
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const imageData = ctx.createImageData(size, size);
        for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
                const srcIdx = ((size - 1 - y) * size + x) * 4;
                const dstIdx = (y * size + x) * 4;
                imageData.data[dstIdx] = pixels[srcIdx];
                imageData.data[dstIdx + 1] = pixels[srcIdx + 1];
                imageData.data[dstIdx + 2] = pixels[srcIdx + 2];
                imageData.data[dstIdx + 3] = pixels[srcIdx + 3];
            }
        }
        ctx.putImageData(imageData, 0, 0);
        this.parts.forEach((p, i) => { p.visible = savedVisibility[i]; });
        this.scene.background = savedBg; // Restore original background
        this.camera.aspect = savedAspect;
        this.camera.updateProjectionMatrix();
        this.camera.position.copy(savedPos);
        this.controls.target.copy(savedTarget);
        this.camera.lookAt(savedTarget);
        this.controls.update();
        return canvas.toDataURL('image/png');
    }

    /* ========== Resize ========== */
    resize() {
        const w = this.container.clientWidth;
        const h = this.container.clientHeight;
        if (w === 0 || h === 0) return;
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(w, h);
    }

    /* ========== Cleanup ========== */
    dispose() {
        this._animating = false;
        this._resizeObserver.disconnect();
        this._clearScene();
        this.renderer.dispose();
        this.controls.dispose();
        if (this.envMap) this.envMap.dispose();
    }

    /* ========== Diamond 3D Geometry — Parametric Brilliant Cut ========== */
    createDiamondGeometry(scale = 1.0) {

        /*
         * Creates a brilliant-cut diamond geometry.
         * Crown (top): table + star facets + bezel facets + upper girdle facets
         * Pavilion (bottom): main pavilion facets converging to culet
         * 
         * We use a simplified but visually accurate approach:
         * - Octagonal crown with table
         * - Octagonal pavilion cone
         */
        const segments = 8;
        const crownHeight = 0.35 * scale;
        const pavilionDepth = 0.65 * scale;
        const girdleRadius = 0.5 * scale;
        const tableRadius = 0.32 * scale;
        const culetRadius = 0.01 * scale;

        const vertices = [];
        const indices = [];

        // Generate girdle vertices (ring at the widest point)
        const girdleVerts = [];
        for (let i = 0; i < segments; i++) {
            const angle = (i / segments) * Math.PI * 2;
            girdleVerts.push(
                Math.cos(angle) * girdleRadius,
                0,
                Math.sin(angle) * girdleRadius
            );
        }

        // Table vertices (smaller ring at top)
        const tableVerts = [];
        for (let i = 0; i < segments; i++) {
            const angle = (i / segments) * Math.PI * 2 + Math.PI / segments;
            tableVerts.push(
                Math.cos(angle) * tableRadius,
                crownHeight,
                Math.sin(angle) * tableRadius
            );
        }

        // Build vertices array
        // 0..segments-1: girdle
        // segments..2*segments-1: table ring
        // 2*segments: crown center (table center)
        // 2*segments+1: culet (bottom point)
        for (let i = 0; i < segments; i++) {
            vertices.push(girdleVerts[i * 3], girdleVerts[i * 3 + 1], girdleVerts[i * 3 + 2]);
        }
        for (let i = 0; i < segments; i++) {
            vertices.push(tableVerts[i * 3], tableVerts[i * 3 + 1], tableVerts[i * 3 + 2]);
        }
        // Crown center
        vertices.push(0, crownHeight, 0);
        // Culet
        vertices.push(0, -pavilionDepth, 0);

        const crownCenter = segments * 2;
        const culet = segments * 2 + 1;

        // Crown faces: table polygon (fan from center)
        for (let i = 0; i < segments; i++) {
            const next = (i + 1) % segments;
            indices.push(crownCenter, segments + i, segments + next);
        }

        // Crown star facets: triangles from table to girdle
        for (let i = 0; i < segments; i++) {
            const next = (i + 1) % segments;
            // From girdle point up to two adjacent table points
            indices.push(i, segments + i, segments + ((i + segments - 1) % segments));
            // From table point down to two adjacent girdle points
            indices.push(segments + i, next, i);
        }

        // Pavilion faces: fan from culet to girdle
        for (let i = 0; i < segments; i++) {
            const next = (i + 1) % segments;
            indices.push(culet, next, i);
        }

        // Build BufferGeometry
        const posArray = new Float32Array(vertices);
        const idxArray = new Uint16Array(indices);

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(posArray, 3));
        geometry.setIndex(new THREE.BufferAttribute(idxArray, 1));
        geometry.computeVertexNormals();

        return geometry;
    }

    /* ========== Click → Local Patch → Seat → Stone ==========
     * Click-routing for placement mode. Goal: every click within reason
     * places a stone — surface clicks AND gap/hole clicks. Order of
     * preference:
     *   1. Click landed on a pre-detected seat marker (/api/seats) →
     *      snap to that, perfect fit.
     *   2. Click hits a part → seed = ray-hit point + face normal.
     *   3. Click missed every part → try rim-ray detection first; if
     *      that fails, seed = closest-point-on-ray-to-any-part. The
     *      seed is treated as a "gap click" (seat: true) because the
     *      user clicked into empty space inside the model.
     *
     * In cases 2 and 3 we then ALWAYS send the seed to /detect_socket
     * for server-side patch refinement (Blender edit-mode style). The
     * server picks the nearest mesh vertex, walks the surface to
     * gather a small patch, and returns center+normal+radius+depth.
     * This is what makes hole clicks "snap" to the rim of the gap
     * even when client-side rim ray detection couldn't find one.
     *
     * Everything funnels into _handlePlacementClick(placement), which
     * runs _placeParametricDiamond / _placeGlbDiamond + _positionDiamond
     * — the single code path that orients the stone along the seat
     * normal and drops its girdle plane onto the rim.
     */
    _handlePlacementMouseUp(event) {
        // 1. Pre-detected seat under cursor wins.
        const seatMarker = this._raycastSeats(event);
        if (seatMarker && seatMarker.userData.seatData) {
            this._setHoveredSeat(seatMarker);
            this._handlePlacementClick(this._placementFromSeat(seatMarker.userData.seatData));
            return;
        }

        // 2. Build a seed placement from the click.
        let seed;
        let seedKind;  // 'surface' | 'rim' | 'gap'
        const intersects = this._raycastParts(event);
        if (intersects.length > 0) {
            seed = this._placementFromIntersection(intersects[0]);
            seedKind = 'surface';
        } else {
            // Click missed every part — could be a hole/gap or background.
            const rim = this._placementFromRim(event);
            if (rim) {
                // Rim detection succeeded — already a complete seat. Skip
                // the server round-trip for this happy path.
                this._handlePlacementClick(rim);
                return;
            }
            // Rim detection couldn't find enough metal around the click.
            // Fall back to the closest-point-on-ray-to-any-part approximation
            // and let the server's patch detector turn it into a seat.
            seed = this._placementFromGap(event);
            if (!seed) return;  // nothing to anchor against
            seed.seat = true;   // gap click → treat as seat by default
            seedKind = 'gap';
        }

        // 3. Try server-side patch refinement.
        const stlFile = window.currentStlFile || '';
        if (!stlFile) {
            this._handlePlacementClick(seed);
            return;
        }

        fetch('/detect_socket', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                point: [seed.point.x, seed.point.y, seed.point.z],
                normal: [seed.normal.x, seed.normal.y, seed.normal.z],
                stl_file: stlFile,
                patch_radius: this.meshRadius * 0.06,
            }),
        })
            .then((res) => res.ok ? res.json() : null)
            .then((seat) => {
                if (!seat || seat.error) {
                    if (seat && seat.error) console.warn('[Viewer3D] /detect_socket:', seat.error);
                    this._handlePlacementClick(seed);
                    return;
                }
                const center = new THREE.Vector3().fromArray(seat.center);
                const normal = new THREE.Vector3().fromArray(seat.normal).normalize();
                // Server flips toward the face-normal hint, but double-check
                // against the camera so the diamond's table never points away.
                const toCam = this.camera.position.clone().sub(center);
                if (normal.dot(toCam) < 0) normal.negate();
                this._handlePlacementClick({
                    point: center,
                    normal,
                    partName: `${seed.partName} (${seedKind === 'gap' ? 'gap seat' : 'seat'})`,
                    radius: seat.radius,
                    depth: seat.depth,
                    seat: true,
                });
            })
            .catch((err) => {
                console.error('[Viewer3D] Seat detection failed, using seed:', err);
                this._handlePlacementClick(seed);
            });
    }

    /* ========== Placement Mode (entered from app.js) ========== */
    enterPlacementMode(source) {
        // source: { kind: 'parametric', imageUrl?: string } | { kind: 'glb', url: string }
        this.placementMode = true;
        this.placementSource = source || { kind: 'parametric' };
        this.renderer.domElement.style.cursor = 'crosshair';
        this.setSeatsVisible(true);
    }

    exitPlacementMode() {
        this.placementMode = false;
        this.placementSource = null;
        this._setHoveredPart(null);
        this._setHoveredSeat(null);
        this.renderer.domElement.style.cursor = '';
        this.setSeatsVisible(false);
    }

    /* Build a placement {point, normal, partName} from a ray-part intersection. */
    _placementFromIntersection(intersection) {
        const normal = intersection.face.normal.clone();
        const normalMatrix = new THREE.Matrix3().getNormalMatrix(intersection.object.matrixWorld);
        normal.applyMatrix3(normalMatrix).normalize();
        return {
            point: intersection.point.clone(),
            normal,
            partName: intersection.object.userData.partName || 'Unknown',
            seat: false,
        };
    }

    /* Ring-ray rim detection. When the central click misses all parts (a gap),
     * fan rays around the click in screen space at growing radii. The first ring
     * where most rays hit metal defines the seat opening: those hit points form
     * an approximate rim loop. We fit a plane (Newell's method on the polygon)
     * to get the seat normal, take the centroid as the seat center, and use the
     * mean rim distance to scale the diamond so its girdle fits the opening. */
    _placementFromRim(event) {
        if (this.parts.length === 0) return null;
        const rect = this.renderer.domElement.getBoundingClientRect();
        const cx = event.clientX - rect.left;
        const cy = event.clientY - rect.top;

        const RADII_PX = [6, 12, 24, 48, 96];
        const RAYS = 12;
        const MIN_HITS_FRAC = 0.66;

        const rc = new THREE.Raycaster();
        const m = new THREE.Vector2();
        let ringHits = null;

        for (const r of RADII_PX) {
            const hits = [];
            for (let i = 0; i < RAYS; i++) {
                const theta = (i / RAYS) * Math.PI * 2;
                const px = cx + Math.cos(theta) * r;
                const py = cy + Math.sin(theta) * r;
                if (px < 0 || py < 0 || px > rect.width || py > rect.height) continue;
                m.x = (px / rect.width) * 2 - 1;
                m.y = -(py / rect.height) * 2 + 1;
                rc.setFromCamera(m, this.camera);
                const xs = rc.intersectObjects(this.parts, false);
                if (xs.length > 0) {
                    hits.push({ angle: theta, point: xs[0].point.clone(), part: xs[0].object });
                }
            }
            if (hits.length >= RAYS * MIN_HITS_FRAC) {
                ringHits = hits;
                break;
            }
        }

        if (!ringHits || ringHits.length < 3) return null;

        // Reject outliers (other features picked up by stray rays): keep points
        // whose distance to the centroid is within 2x the median distance.
        const centroid = new THREE.Vector3();
        ringHits.forEach(h => centroid.add(h.point));
        centroid.multiplyScalar(1 / ringHits.length);

        const dists = ringHits.map(h => h.point.distanceTo(centroid));
        const sorted = [...dists].sort((a, b) => a - b);
        const median = sorted[Math.floor(sorted.length / 2)] || 1e-6;
        const filtered = ringHits.filter((_, i) => dists[i] <= median * 2.0);
        if (filtered.length < 3) return null;

        // Re-centroid after filtering, then sort by screen angle for clean traversal.
        centroid.set(0, 0, 0);
        filtered.forEach(h => centroid.add(h.point));
        centroid.multiplyScalar(1 / filtered.length);
        filtered.sort((a, b) => a.angle - b.angle);

        // Newell's method: stable plane normal from a closed polygon of rim points.
        const normal = new THREE.Vector3();
        for (let i = 0; i < filtered.length; i++) {
            const p = filtered[i].point;
            const q = filtered[(i + 1) % filtered.length].point;
            normal.x += (p.y - q.y) * (p.z + q.z);
            normal.y += (p.z - q.z) * (p.x + q.x);
            normal.z += (p.x - q.x) * (p.y + q.y);
        }
        if (normal.lengthSq() < 1e-12) return null;
        normal.normalize();
        // Flip to camera-facing so the diamond's table is visible.
        const toCam = this.camera.position.clone().sub(centroid);
        if (normal.dot(toCam) < 0) normal.negate();

        // Mean rim distance, slightly inset so the diamond fits inside the rim
        // rather than being coplanar with the metal.
        let rimR = 0;
        filtered.forEach(h => { rimR += h.point.distanceTo(centroid); });
        rimR = (rimR / filtered.length) * 0.95;

        // Label: most common part name among the rim hits.
        const counts = new Map();
        filtered.forEach(h => {
            const n = h.part.userData.partName || 'Part';
            counts.set(n, (counts.get(n) || 0) + 1);
        });
        let partName = 'Gap';
        let max = 0;
        for (const [n, c] of counts) {
            if (c > max) { max = c; partName = n; }
        }

        return {
            point: centroid,
            normal,
            partName: `${partName} (seat)`,
            radius: rimR,
            seat: true,
        };
    }

    /* Fallback when the click misses every part — typically through a gap or
     * socket. First try rim detection (proper seat fit); if that fails (e.g.
     * click was outside the model entirely), drop to nearest-part-on-ray. */
    _placementFromGap(event) {
        const rim = this._placementFromRim(event);
        if (rim) return rim;

        if (this.parts.length === 0) return null;
        const rect = this.renderer.domElement.getBoundingClientRect();
        this.mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        this.mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
        this.raycaster.setFromCamera(this.mouse, this.camera);
        const ray = this.raycaster.ray;

        let bestDist = Infinity;
        let bestPoint = null;
        let bestPart = null;
        const tmp = new THREE.Vector3();
        for (const part of this.parts) {
            if (!part.geometry.boundingSphere) part.geometry.computeBoundingSphere();
            const sphere = part.geometry.boundingSphere;
            if (!sphere) continue;
            const centerWorld = sphere.center.clone().applyMatrix4(part.matrixWorld);
            ray.closestPointToPoint(centerWorld, tmp);
            const d = tmp.distanceTo(centerWorld);
            if (d < bestDist) {
                bestDist = d;
                bestPoint = tmp.clone();
                bestPart = part;
            }
        }
        if (!bestPoint) return null;

        const normal = this.camera.position.clone().sub(bestPoint).normalize();
        const partName = bestPart && bestPart.userData.partName
            ? `${bestPart.userData.partName} (gap)`
            : 'Gap';
        return { point: bestPoint, normal, partName, seat: false };
    }

    /* Build a stone at a placement {point, normal, radius?, seat?} via the
     * standard parametric/GLB pipeline. _positionDiamond reads opts.seat and,
     * when true, drops the diamond's girdle plane onto the rim and lets the
     * pavilion sit inside the seat — i.e. proper alignment + fit. */
    _handlePlacementClick(placement) {
        const { point, normal, partName, radius, seat } = placement;

        const opts = { targetRadius: radius || null, seat: !!seat };

        const placeAndNotify = (placedRoot) => {
            this.activeDiamond = placedRoot;
            if (this.onDiamondPlaced) {
                this.onDiamondPlaced({
                    mesh: placedRoot,
                    partName,
                    baseScale: placedRoot.userData.baseScale,
                });
            }
        };

        if (this.placementSource && this.placementSource.kind === 'glb') {
            this._placeGlbDiamond(point, normal, this.placementSource.url, opts)
                .then(placeAndNotify)
                .catch((err) => console.error('[Viewer3D] GLB diamond placement failed:', err));
        } else {
            const imageUrl = this.placementSource ? this.placementSource.imageUrl : null;
            const root = this._placeParametricDiamond(point, normal, imageUrl, opts);
            placeAndNotify(root);
        }
    }

    /* ========== Place Parametric Diamond ========== */
    _placeParametricDiamond(intersectPoint, intersectNormal, diamondImageUrl = null, opts = {}) {
        // Geometry's girdle radius == 0.5 * baseSize. To make girdle == targetRadius,
        // baseSize = targetRadius * 2.
        const baseSize = (opts.targetRadius && opts.targetRadius > 0)
            ? opts.targetRadius * 2
            : this.meshRadius * 0.08;
        const geometry = this.createDiamondGeometry(baseSize);

        // Diamond material — glass-like with refraction
        const mat = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color(0.95, 0.95, 1.0),
            metalness: 0.0,
            roughness: 0.0,
            transmission: 0.92,
            ior: 2.42,
            thickness: 0.5,
            envMapIntensity: 3.0,
            clearcoat: 1.0,
            clearcoatRoughness: 0.0,
            specularIntensity: 1.0,
            specularColor: new THREE.Color(1, 1, 1),
            transparent: true,
            opacity: 0.95,
        });

        // Optional env-map tint from gallery diamond image
        if (diamondImageUrl) {
            const textureLoader = new THREE.TextureLoader();
            textureLoader.load(diamondImageUrl, (texture) => {
                texture.mapping = THREE.EquirectangularReflectionMapping;
                mat.envMap = texture;
                mat.envMapIntensity = 2.0;
                mat.needsUpdate = true;
            });
        }

        const diamondMesh = new THREE.Mesh(geometry, mat);
        this._positionDiamond(diamondMesh, intersectPoint, intersectNormal, !!opts.seat);

        diamondMesh.userData.isDiamond = true;
        diamondMesh.userData.kind = 'parametric';
        diamondMesh.userData.baseScale = diamondMesh.scale.x; // 1.0; geometry already at baseSize

        const sparkle = this._addSparkleLight(diamondMesh.position, intersectNormal);
        this.scene.add(diamondMesh);
        this.diamonds.push({ root: diamondMesh, light: sparkle });
        return diamondMesh;
    }

    /* ========== Place GLB Diamond ========== */
    async _placeGlbDiamond(intersectPoint, intersectNormal, glbUrl, opts = {}) {
        const gltf = await new Promise((resolve, reject) => {
            const loader = new GLTFLoader();
            loader.load(glbUrl, resolve, undefined, reject);
        });

        const root = gltf.scene;

        // Center the GLB at its own origin so position+orientation work predictably
        const bbox = new THREE.Box3().setFromObject(root);
        const glbCenter = new THREE.Vector3();
        bbox.getCenter(glbCenter);
        root.position.sub(glbCenter); // move children-effective center to origin

        // Now wrap in a group so we can apply scale/position/rotation cleanly
        const wrapper = new THREE.Group();
        wrapper.add(root);

        // Normalize size: longest axis of bounding box -> meshRadius * 0.16 (≈ diameter,
        // matching the parametric diamond's visible size which has radius ~ meshRadius*0.08).
        // When the placement carries a measured rim radius, fit the GLB to that instead.
        const sphere = new THREE.Sphere();
        bbox.getBoundingSphere(sphere);
        if (sphere.radius > 0) {
            const fitRadius = (opts.targetRadius && opts.targetRadius > 0)
                ? opts.targetRadius
                : this.meshRadius * 0.08;
            const k = fitRadius / sphere.radius;
            wrapper.scale.setScalar(k);
        }

        this._positionDiamond(wrapper, intersectPoint, intersectNormal, !!opts.seat);

        wrapper.userData.isDiamond = true;
        wrapper.userData.kind = 'glb';
        wrapper.userData.baseScale = wrapper.scale.x;

        const sparkle = this._addSparkleLight(wrapper.position, intersectNormal);
        this.scene.add(wrapper);
        this.diamonds.push({ root: wrapper, light: sparkle });
        return wrapper;
    }

    _positionDiamond(object, intersectPoint, intersectNormal, seat = false) {
        const n = intersectNormal.clone().normalize();

        // Orient first — we need the world-space bounding box of the *rotated* diamond
        // to figure out how far it extends below the surface point along -n.
        const up = new THREE.Vector3(0, 1, 0);
        const q = new THREE.Quaternion().setFromUnitVectors(up, n);
        object.quaternion.copy(q);
        object.userData.baseQuaternion = q.clone();

        if (seat) {
            // Seat mode: the diamond's local origin (girdle plane for the parametric
            // brilliant cut, bbox center for GLBs) lands on the rim plane. Pavilion
            // sits inside the gap, crown rises above — i.e. how a real stone sets.
            object.position.copy(intersectPoint);
            return;
        }

        // Surface mode: bottom of the rotated bbox rests on the surface point along +n.
        object.position.set(0, 0, 0);
        object.updateMatrixWorld(true);
        const bbox = new THREE.Box3().setFromObject(object);

        // Default fallback: 2% of mesh radius (matches the previous behaviour).
        let minProjection = -this.meshRadius * 0.02;
        if (!bbox.isEmpty()) {
            const corners = [
                new THREE.Vector3(bbox.min.x, bbox.min.y, bbox.min.z),
                new THREE.Vector3(bbox.min.x, bbox.min.y, bbox.max.z),
                new THREE.Vector3(bbox.min.x, bbox.max.y, bbox.min.z),
                new THREE.Vector3(bbox.min.x, bbox.max.y, bbox.max.z),
                new THREE.Vector3(bbox.max.x, bbox.min.y, bbox.min.z),
                new THREE.Vector3(bbox.max.x, bbox.min.y, bbox.max.z),
                new THREE.Vector3(bbox.max.x, bbox.max.y, bbox.min.z),
                new THREE.Vector3(bbox.max.x, bbox.max.y, bbox.max.z),
            ];
            let m = Infinity;
            for (const c of corners) {
                const d = c.dot(n);
                if (d < m) m = d;
            }
            if (Number.isFinite(m)) minProjection = m;
        }

        // Push outward by the depth that would otherwise be buried, plus a small
        // safety margin so the gem sits on the surface rather than coplanar.
        const safety = this.meshRadius * 0.005;
        const offset = n.clone().multiplyScalar(-minProjection + safety);
        object.position.copy(intersectPoint).add(offset);
    }

    _addSparkleLight(position, normal) {
        const light = new THREE.PointLight(0xaaccff, 0.5, this.meshRadius * 0.5);
        light.position.copy(position).add(normal.clone().normalize().multiplyScalar(this.meshRadius * 0.05));
        this.scene.add(light);
        return light;
    }

    /* ========== Resize the Active (Most Recently Placed) Diamond ========== */
    setDiamondScale(scaleMultiplier) {
        if (!this.activeDiamond) return;
        const base = this.activeDiamond.userData.baseScale || 1;
        this.activeDiamond.scale.setScalar(base * scaleMultiplier);
    }

    /* ========== Rotate the Active Diamond ==========
     * Applies an Euler rotation in the diamond's LOCAL frame on top of its
     * placement orientation. Y spins around the placement normal (most common),
     * X/Z tilt the diamond off the normal.
     */
    setDiamondRotation(xDeg, yDeg, zDeg) {
        if (!this.activeDiamond) return;
        const base = this.activeDiamond.userData.baseQuaternion;
        if (!base) return;
        const local = new THREE.Quaternion().setFromEuler(new THREE.Euler(
            THREE.MathUtils.degToRad(xDeg || 0),
            THREE.MathUtils.degToRad(yDeg || 0),
            THREE.MathUtils.degToRad(zDeg || 0),
            'YXZ'
        ));
        this.activeDiamond.quaternion.copy(base).multiply(local);
    }

    /* ========== Recolor the Active Diamond ==========
     * Works for both parametric (single mesh) and GLB (Group with multiple meshes).
     *
     * The parametric diamond uses high transmission (transparent glass), so
     * tinting `material.color` alone barely registers — most of what the camera
     * sees is what's BEHIND the gem. For a saturated coloured stone we also:
     *   - tint `attenuationColor` so light passing through the volume picks up
     *     the colour (this is what makes a real ruby look red);
     *   - shorten `attenuationDistance` so absorption is strong;
     *   - drop `transmission` for non-clear colours so the surface tint is
     *     visible too. Materials that aren't transparent to begin with (e.g. a
     *     plain GLB with MeshStandardMaterial) keep their own transmission.
     */
    setDiamondColor(hex) {
        if (!this.activeDiamond) return;
        const color = new THREE.Color(hex);
        const isClear = color.r > 0.85 && color.g > 0.85 && color.b > 0.85;

        // Track that the active diamond was set up for transmission, even if we
        // turn transmission off when colouring it — so flipping back to clear
        // restores the glass look.
        if (this.activeDiamond.userData.canTransmit === undefined) {
            let any = false;
            this.activeDiamond.traverse((obj) => {
                const mats = obj.material
                    ? (Array.isArray(obj.material) ? obj.material : [obj.material])
                    : [];
                mats.forEach((m) => {
                    if (m.transmission !== undefined && m.transmission > 0) any = true;
                });
            });
            this.activeDiamond.userData.canTransmit = any;
        }
        const canTransmit = this.activeDiamond.userData.canTransmit;

        this.activeDiamond.traverse((obj) => {
            if (!obj.material) return;
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            mats.forEach((m) => {
                if (m.color) m.color.copy(color);

                // For materials originally set up as transparent gems: keep the
                // glass look on clear, switch to a polished opaque coloured stone
                // on every other colour. Critically, we also dial down the
                // mirror-like bling (env reflection, clearcoat, roughness) — with
                // the original `roughness: 0` and `envMapIntensity: 3`, a coloured
                // opaque gem rendered almost entirely as the studio reflection,
                // washing out the actual colour.
                if (canTransmit && m.transmission !== undefined) {
                    m.transmission = isClear ? 0.92 : 0;
                    m.opacity = isClear ? 0.95 : 1.0;
                    m.transparent = isClear;
                    if (m.attenuationColor) {
                        if (isClear) m.attenuationColor.set(0xffffff);
                        else m.attenuationColor.copy(color);
                    }
                    if (typeof m.attenuationDistance === 'number') {
                        m.attenuationDistance = isClear ? Infinity : 1.0;
                    }
                    if ('roughness' in m) m.roughness = isClear ? 0.0 : 0.18;
                    if ('envMapIntensity' in m) m.envMapIntensity = isClear ? 3.0 : 0.9;
                    if ('clearcoat' in m) m.clearcoat = isClear ? 1.0 : 0.25;
                    if ('clearcoatRoughness' in m) m.clearcoatRoughness = isClear ? 0.0 : 0.15;
                    if ('specularIntensity' in m) m.specularIntensity = isClear ? 1.0 : 0.5;
                }

                // Self-illumination boost so the colour reads even on facets
                // that face away from the key light.
                if (m.emissive) {
                    if (isClear) m.emissive.set(0x000000);
                    else m.emissive.copy(color).multiplyScalar(0.35);
                }

                m.needsUpdate = true;
            });
        });
    }

    /* ========== Remove the Active Diamond ========== */
    removeActiveDiamond() {
        if (!this.activeDiamond) return;
        const idx = this.diamonds.findIndex(d => d.root === this.activeDiamond);
        if (idx >= 0) {
            const entry = this.diamonds[idx];
            this._disposeDiamondEntry(entry);
            this.diamonds.splice(idx, 1);
        }
        this.activeDiamond = this.diamonds.length > 0
            ? this.diamonds[this.diamonds.length - 1].root
            : null;
    }

    /* ========== Remove All Diamonds ========== */
    removeDiamonds() {
        this.diamonds.forEach(entry => this._disposeDiamondEntry(entry));
        this.diamonds = [];
        this.activeDiamond = null;
    }

    _disposeDiamondEntry({ root, light }) {
        if (root) {
            this.scene.remove(root);
            root.traverse((obj) => {
                if (obj.geometry) obj.geometry.dispose();
                if (obj.material) {
                    if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose());
                    else obj.material.dispose();
                }
            });
        }
        if (light) this.scene.remove(light);
    }
}

/* ---------- Expose to non-module scripts ---------- */
window.Viewer3D = Viewer3D;
