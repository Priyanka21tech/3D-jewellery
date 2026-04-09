/**
 * viewer3d.js — Three.js STL Viewer Module
 * Provides interactive 3D rendering with PBR materials and capture-to-2D.
 */

import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/* Max face count before we skip part-separation (avoids freezing on large models) */
const MAX_FACES_FOR_SEPARATION = 100_000;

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
        this.renderer.domElement.addEventListener('click', (event) => {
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
            this.selectedPart.userData.originalEmissive = this.selectedPart.userData.originalEmissive || 0x000000;
            this.selectedPart.material.emissive.setHex(this.selectedPart.userData.originalEmissive);
        }

        // Select new part
        this.selectedPart = part;
        if (!this.selectedPart.userData.originalEmissive) {
            this.selectedPart.userData.originalEmissive = this.selectedPart.material.emissive.getHex();
        }
        this.selectedPart.material.emissive.setHex(0x444444); // Highlight

        // Trigger callback
        if (this.onPartSelected) {
            this.onPartSelected(part);
        }
    }

    _deselectPart() {
        if (this.selectedPart) {
            this.selectedPart.material.emissive.setHex(this.selectedPart.userData.originalEmissive || 0x000000);
            this.selectedPart = null;
            if (this.onPartSelected) {
                this.onPartSelected(null);
            }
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
    async loadSTL(url, materialName, separateParts = true) {
        const geometry = await new Promise((resolve, reject) => {
            const loader = new STLLoader();
            loader.load(url, resolve, undefined, reject);
        });

        // Remove existing mesh and parts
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
        const makeMaterial = () => new THREE.MeshPhysicalMaterial({
            color: new THREE.Color(def.color[0], def.color[1], def.color[2]),
            metalness: def.metalness,
            roughness: def.roughness,
            envMapIntensity: 1.5,
            clearcoat: def.metalness > 0.8 ? 0.3 : 0,
            clearcoatRoughness: 0.2,
        });

        if (doSeparate) {
            const partGeoms = this._separateGeometryIntoParts(geometry);
            console.log(`Separated into ${partGeoms.length} parts`);

            partGeoms.forEach((partGeom, idx) => {
                const partMesh = new THREE.Mesh(partGeom, makeMaterial());
                partMesh.userData.partIndex = idx;
                partMesh.userData.partName = `Part ${idx + 1}`;
                this.scene.add(partMesh);
                this.parts.push(partMesh);
            });
        } else {
            // Single mesh — fast path
            this.mesh = new THREE.Mesh(geometry, makeMaterial());
            this.scene.add(this.mesh);
            this.parts = [this.mesh];
        }

        this.currentMaterialName = materialName;

        // Fit camera to model
        this._fitCamera(45, 30);
        this.controls.target.copy(this.meshCenter);
        this.controls.update();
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
        const hasNormals = !!geometry.attributes.normal;
        const srcPos = position.array;
        const srcNorm = hasNormals ? geometry.attributes.normal.array : null;

        const results = [];
        for (const faceIndices of groups.values()) {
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

    /* ========== Set Material ========== */
    setMaterial(name) {
        const def = MATERIAL_DEFS[name] || MATERIAL_DEFS["Default Gray"];
        this.parts.forEach(part => {
            part.material.color.setRGB(def.color[0], def.color[1], def.color[2]);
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
        this.parts.forEach(part => {
            this.scene.remove(part);
            part.geometry.dispose();
            part.material.dispose();
        });
        this.parts = [];
        this.renderer.dispose();
        this.controls.dispose();
        if (this.envMap) this.envMap.dispose();
    }
}

/* ---------- Expose to non-module scripts ---------- */
window.Viewer3D = Viewer3D;
