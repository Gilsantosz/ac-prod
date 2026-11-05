import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { pieceBoxDimensions, explodedPosition } from '@/lib/pieceAssemblyModel.mjs';
import { Button } from '@/components/ui/button';

export default function PieceScene({ parts, selectedId, onSelect, isolated = false, transparent = false, separation = 0 }) {
  const container = useRef(null);
  const api = useRef(null);
  const selection = useRef(onSelect);
  selection.current = onSelect;
  const [error, setError] = useState('');
  useEffect(() => {
    const host = container.current;
    setError('');
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' }); }
    catch { setError('Este aparelho não disponibilizou o 3D. Volte a Detalhes para consultar o desenho e as medidas.'); return undefined; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.setAttribute('aria-label', 'Modelo 3D. Arraste para girar e use dois dedos para aproximar.');
    host.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 1000000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = false;
    const render = () => { if (!document.hidden && !renderer.getContext().isContextLost()) renderer.render(scene, camera); };
    controls.addEventListener('change', render);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x64748b, 2.8));
    const light = new THREE.DirectionalLight(0xffffff, 2);
    light.position.set(1000, 2000, 3000); scene.add(light);
    const group = new THREE.Group(); scene.add(group);
    const meshes = [];
    const geometries = new Map();
    const resources = [];
    const centers = parts.map(part => part.position || [0, 0, 0]);
    const center = [0, 1, 2].map(axis => centers.reduce((sum, pos) => sum + pos[axis], 0) / Math.max(centers.length, 1));
    parts.forEach((part, index) => {
      const dimensions = pieceBoxDimensions(part.piece);
      if (!dimensions) return;
      const key = dimensions.join(':');
      if (!geometries.has(key)) geometries.set(key, new THREE.BoxGeometry(...dimensions));
      const chosen = part.piece.id === selectedId;
      const material = new THREE.MeshStandardMaterial({ color: 0xd9c9a8, roughness: 0.88,
        transparent: transparent && !chosen, opacity: transparent && !chosen ? 0.13 : 1, depthWrite: !transparent || chosen });
      resources.push(material);
      const mesh = new THREE.Mesh(geometries.get(key), material);
      mesh.userData.pieceId = part.piece.id;
      mesh.position.fromArray(explodedPosition(part.position || [0, 0, 0], center, separation, index));
      mesh.rotation.set(...(part.rotation || [0, 0, 0]).map(THREE.MathUtils.degToRad));
      mesh.visible = !isolated || chosen;
      const edges = new THREE.EdgesGeometry(mesh.geometry);
      const outline = new THREE.LineBasicMaterial({ color: chosen ? 0x087fff : 0x786950 });
      resources.push(edges, outline);
      mesh.add(new THREE.LineSegments(edges, outline));
      group.add(mesh); meshes.push(mesh);
    });
    function frame(focus) {
      const chosen = meshes.find(mesh => mesh.userData.pieceId === selectedId);
      const box = new THREE.Box3().setFromObject(focus && chosen ? chosen : group);
      const size = box.getSize(new THREE.Vector3());
      const middle = box.getCenter(new THREE.Vector3());
      const distance = Math.max(size.x, size.y, size.z, 100) * 2.1;
      camera.position.copy(middle).add(new THREE.Vector3(distance, distance * 0.6, distance));
      controls.target.copy(middle); controls.minDistance = 1; controls.maxDistance = distance * 20;
      camera.far = Math.max(distance * 100, 100000); camera.updateProjectionMatrix(); controls.update(); render();
    }
    const resize = new ResizeObserver(() => {
      renderer.setSize(host.clientWidth, host.clientHeight);
      camera.aspect = host.clientWidth / Math.max(host.clientHeight, 1); camera.updateProjectionMatrix(); render();
    });
    resize.observe(host);
    const raycaster = new THREE.Raycaster(); const point = new THREE.Vector2();
    let pointer;
    const down = event => { pointer = [event.clientX, event.clientY]; };
    const pick = event => {
      if (!pointer || Math.hypot(event.clientX - pointer[0], event.clientY - pointer[1]) > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      point.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
      raycaster.setFromCamera(point, camera);
      const hit = raycaster.intersectObjects(meshes.filter(mesh => mesh.visible), false)[0];
      if (hit) selection.current?.(hit.object.userData.pieceId);
    };
    const lost = event => { event.preventDefault(); setError('O 3D foi interrompido pelo aparelho. Volte a Detalhes e abra o 3D novamente.'); };
    renderer.domElement.addEventListener('pointerdown', down);
    renderer.domElement.addEventListener('pointerup', pick);
    renderer.domElement.addEventListener('webglcontextlost', lost);
    document.addEventListener('visibilitychange', render);
    frame(false);
    api.current = { frame, zoom: factor => { camera.position.sub(controls.target).multiplyScalar(factor).add(controls.target); controls.update(); render(); } };
    return () => {
      api.current = null; resize.disconnect(); controls.removeEventListener('change', render); controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', down); renderer.domElement.removeEventListener('pointerup', pick);
      renderer.domElement.removeEventListener('webglcontextlost', lost); document.removeEventListener('visibilitychange', render);
      resources.forEach(resource => resource.dispose()); geometries.forEach(geometry => geometry.dispose());
      renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove();
    };
  }, [parts, selectedId, isolated, transparent, separation]);
  return <div className="space-y-2 min-w-0">
    <div className="flex flex-wrap gap-2" aria-label="Câmera 3D">
      <Button size="sm" variant="outline" onClick={() => api.current?.zoom(0.8)}>Aproximar</Button>
      <Button size="sm" variant="outline" onClick={() => api.current?.zoom(1.25)}>Afastar</Button>
      <Button size="sm" variant="outline" onClick={() => api.current?.frame(true)}>Focar peça</Button>
      <Button size="sm" variant="outline" onClick={() => api.current?.frame(false)}>Restaurar câmera</Button>
    </div>
    {error && <p role="alert" className="rounded-lg border border-amber-500/30 p-3 text-sm">{error}</p>}
    <div ref={container} className="h-[340px] min-w-0 overflow-hidden rounded-xl border border-border bg-secondary/30 sm:h-[470px] [&>canvas]:max-w-full" />
    <p className="text-xs text-muted-foreground">Arraste para girar · Dois dedos para zoom · Contorno azul indica a peça selecionada · Material aproximado</p>
  </div>;
}
