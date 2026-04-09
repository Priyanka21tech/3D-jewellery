/**
 * viewer3d.js — Three.js STL Viewer Module
 * Provides interactive 3D rendering with PBR materials and capture-to-2D.
 */

import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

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
    async loadSTL(url, materialName) {
        return new Promise((resolve, reject) => {
            const loader = new STLLoader();
            loader.load(
                url,
                (geometry) => {
                    // Remove existing mesh
                    if (this.mesh) {
                        this.scene.remove(this.mesh);
                        this.mesh.geometry.dispose();
                        this.mesh.material.dispose();
                    }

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

                    // Create PBR material
                    const def = MATERIAL_DEFS[materialName] || MATERIAL_DEFS["Default Gray"];
                    const material = new THREE.MeshPhysicalMaterial({
                        color: new THREE.Color(def.color[0], def.color[1], def.color[2]),
                        metalness: def.metalness,
                        roughness: def.roughness,
                        envMapIntensity: 1.5,
                        clearcoat: def.metalness > 0.8 ? 0.3 : 0,
                        clearcoatRoughness: 0.2,
                    });

                    this.mesh = new THREE.Mesh(geometry, material);
                    this.scene.add(this.mesh);
                    this.currentMaterialName = materialName;

                    // Fit camera to model
                    this._fitCamera(45, 30);
                    this.controls.target.copy(this.meshCenter);
                    this.controls.update();

                    resolve();
                },
                undefined,
                (err) => reject(err)
            );
        });
    }

    /* ========== Set Material ========== */
    setMaterial(name) {
        if (!this.mesh) return;
        const def = MATERIAL_DEFS[name] || MATERIAL_DEFS["Default Gray"];
        this.mesh.material.color.setRGB(def.color[0], def.color[1], def.color[2]);
        this.mesh.material.metalness = def.metalness;
        this.mesh.material.roughness = def.roughness;
        this.mesh.material.clearcoat = def.metalness > 0.8 ? 0.3 : 0;
        this.mesh.material.needsUpdate = true;
        this.currentMaterialName = name;
    }

    /* ========== Set Scale (Size) ========== */
    setScale(factor) {
        if (!this.mesh) return;
        this.mesh.scale.setScalar(factor);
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
        if (this.mesh) {
            this.scene.remove(this.mesh);
            this.mesh.geometry.dispose();
            this.mesh.material.dispose();
        }
        this.renderer.dispose();
        this.controls.dispose();
        if (this.envMap) this.envMap.dispose();
    }
}

/* ---------- Expose to non-module scripts ---------- */
window.Viewer3D = Viewer3D;
