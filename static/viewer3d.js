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

    /* ========== Click Handler for Part Selection ========== */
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

            // Only trigger selection if mouse didn't move much (not a drag)
            const dx = event.clientX - mouseDownPos.x;
            const dy = event.clientY - mouseDownPos.y;
            if (Math.sqrt(dx * dx + dy * dy) > 5) return;

            const rect = this.renderer.domElement.getBoundingClientRect();
            this.mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
            this.mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

            this.raycaster.setFromCamera(this.mouse, this.camera);
            const intersects = this.raycaster.intersectObjects(this.parts, false);

            if (intersects.length > 0) {
                const clickedPart = intersects[0].object;
                this._selectPart(clickedPart);
            } else {
                this._deselectPart();
            }
        });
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

    /* ========== Place Diamond on Jewelry ========== */
    placeDiamond(intersectPoint, intersectNormal, diamondImageUrl = null, diamondScale = 1.0) {
        /*
         * Places a 3D diamond at the given intersection point on the jewelry model.
         * The diamond is oriented so its table faces outward along the surface normal.
         */
        if (!this.diamonds) this.diamonds = [];

        const geometry = this.createDiamondGeometry(this.meshRadius * 0.08 * diamondScale);

        // Diamond material — glass-like with refraction
        const diamondColor = new THREE.Color(0.95, 0.95, 1.0);
        const mat = new THREE.MeshPhysicalMaterial({
            color: diamondColor,
            metalness: 0.0,
            roughness: 0.0,
            transmission: 0.92,
            ior: 2.42,          // Diamond's real IOR
            thickness: 0.5,
            envMapIntensity: 3.0,
            clearcoat: 1.0,
            clearcoatRoughness: 0.0,
            specularIntensity: 1.0,
            specularColor: new THREE.Color(1, 1, 1),
            transparent: true,
            opacity: 0.95,
        });

        // If diamond image provided, use as env map / texture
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

        // Position at intersection point, slightly offset along normal
        const offset = intersectNormal.clone().multiplyScalar(this.meshRadius * 0.02);
        diamondMesh.position.copy(intersectPoint).add(offset);

        // Orient the diamond: its Y-axis should align with the surface normal
        const up = new THREE.Vector3(0, 1, 0);
        const quaternion = new THREE.Quaternion();
        quaternion.setFromUnitVectors(up, intersectNormal.clone().normalize());
        diamondMesh.quaternion.copy(quaternion);

        diamondMesh.userData.isDiamond = true;
        diamondMesh.userData.diamondIndex = this.diamonds.length;

        // Add sparkle light near the diamond
        const sparkleLight = new THREE.PointLight(0xaaccff, 0.5, this.meshRadius * 0.5);
        sparkleLight.position.copy(diamondMesh.position).add(
            intersectNormal.clone().multiplyScalar(this.meshRadius * 0.05)
        );
        this.scene.add(sparkleLight);

        this.scene.add(diamondMesh);
        this.diamonds.push({ mesh: diamondMesh, light: sparkleLight });

        return diamondMesh;
    }

    /* ========== Place Diamond at Click Position ========== */
    placeDiamondAtClick(event, diamondImageUrl, diamondScale = 1.0) {
        const rect = this.renderer.domElement.getBoundingClientRect();
        const mouse = new THREE.Vector2(
            ((event.clientX - rect.left) / rect.width) * 2 - 1,
            -((event.clientY - rect.top) / rect.height) * 2 + 1
        );

        const raycaster = new THREE.Raycaster();
        raycaster.setFromCamera(mouse, this.camera);
        const intersects = raycaster.intersectObjects(this.parts, false);

        if (intersects.length > 0) {
            const hit = intersects[0];
            const diamond = this.placeDiamond(hit.point, hit.face.normal, diamondImageUrl, diamondScale);
            return {
                success: true,
                position: hit.point,
                partName: hit.object.userData.partName || 'Unknown',
                diamond: diamond,
            };
        }

        return { success: false };
    }

    /* ========== Remove All Diamonds ========== */
    removeDiamonds() {
        if (!this.diamonds) return;
        this.diamonds.forEach(({ mesh, light }) => {
            this.scene.remove(mesh);
            mesh.geometry.dispose();
            mesh.material.dispose();
            if (light) this.scene.remove(light);
        });
        this.diamonds = [];
    }
}

/* ---------- Expose to non-module scripts ---------- */
window.Viewer3D = Viewer3D;
