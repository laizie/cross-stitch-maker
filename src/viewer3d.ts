import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Part } from './export3d';

export class Viewer {
  private renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(35, 1, 1, 5000);
  private controls: OrbitControls;
  private group = new THREE.Group();
  private framed = '';

  constructor(private host: HTMLElement) {
    host.append(this.renderer.domElement);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.addEventListener('change', () => this.render());
    const sun = new THREE.DirectionalLight('#FFFFFF', 2.2);
    sun.position.set(-0.6, -0.8, 1.6);
    this.scene.add(new THREE.HemisphereLight('#FFFFFF', '#7FA39D', 1.7), sun, this.group);
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
  }

  show(parts: Part[], size: { x: number; y: number; z: number }) {
    for (const child of this.group.children as THREE.Mesh[]) {
      child.geometry.dispose();
      (child.material as THREE.Material).dispose();
    }
    this.group.clear();
    for (const part of parts) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(part.mesh.positions, 3));
      geometry.setIndex(part.mesh.indices);
      this.group.add(new THREE.Mesh(geometry,
        new THREE.MeshStandardMaterial({ color: part.hex, roughness: 0.75, flatShading: true })));
    }
    this.group.position.set(-size.x / 2, -size.y / 2, 0);
    // Keep the user's angle unless the model changed size.
    const key = `${size.x.toFixed(1)},${size.y.toFixed(1)}`;
    if (key !== this.framed) {
      this.framed = key;
      this.frame(size);
    }
    this.render();
  }

  private frame(size: { x: number; y: number }) {
    const tan = Math.tan((this.camera.fov * Math.PI) / 360);
    const d = Math.max(size.y / 2 / tan, size.x / 2 / tan / this.camera.aspect) * 1.15;
    this.camera.position.set(0, -d * 0.5, d * 0.9);
    this.camera.near = d / 100;
    this.camera.far = d * 10;
    this.camera.updateProjectionMatrix();
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.render();
  }

  private render() {
    this.renderer.render(this.scene, this.camera);
  }
}
