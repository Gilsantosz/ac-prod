import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { explodedPosition } from '@/lib/pieceAssemblyModel.mjs';
import { normalizeTechnicalDocument, technicalAppearance, technicalFacePoint, technicalModelSignature, technicalTextureMapping } from '@/lib/pieceTechnicalModel.mjs';
import { buildPieceTechnicalGeometry } from '@/lib/pieceTechnicalGeometry';
import { generateSurfaceTexture, generatedTextureMapping } from '@/lib/pieceSurfaceTexture.mjs';
import { grainLabel } from '@/lib/pieceCutPlanSource.mjs';
import { Button } from '@/components/ui/button';
const faces=['X+','X-','Y+','Y-','A','B','core'];
const directions={A:[0,0,1],B:[0,0,-1],'X+':[1,0,0],'X-':[-1,0,0],'Y+':[0,1,0],'Y-':[0,-1,0],dimensions:[0,0,1]};
const finite=n=>typeof n==='number'&&Number.isFinite(n);
// Machining conventions as in the Dinabox drilling interface: face holes are filled red
// circles, edge (topo) holes grey dashed outlines, slots green rectangles, openings grey
// with a green border. All drawn at their real size on the face plane, never enlarged.
const OP_COLORS={faceHole:0xdc2626,faceHoleLine:0x991b1b,edgeHole:0x6b7280,slot:0x16a34a,opening:0x9ca3af};
function faceShape(op,dimensions){
  const at=(x,y)=>technicalFacePoint(op.face,dimensions,x,y,-.06),onEdge=!['A','B'].includes(op.face);
  if(op.type==='hole'&&finite(op.x)&&finite(op.y)&&finite(op.diameter)&&op.diameter>0){
    const r=op.diameter/2,ring=Array.from({length:48},(_,i)=>{const a=i/48*Math.PI*2;return [op.x+Math.cos(a)*r,op.y+Math.sin(a)*r];});
    return {kind:onEdge?'edgeHole':'faceHole',outline:ring,fill:onEdge?null:ring,at};
  }
  if(Array.isArray(op.path)&&op.path.length===2&&finite(op.width)&&op.width>0){
    const [a,b]=op.path,angle=Math.atan2(b[1]-a[1],b[0]-a[0]),nx=-Math.sin(angle)*op.width/2,ny=Math.cos(angle)*op.width/2;
    const rect=[[a[0]+nx,a[1]+ny],[b[0]+nx,b[1]+ny],[b[0]-nx,b[1]-ny],[a[0]-nx,a[1]-ny]];
    return {kind:'slot',outline:rect,fill:rect,at};
  }
  if(Array.isArray(op.path)&&op.path.length>=3&&op.path.every(p=>Array.isArray(p)&&p.every(finite)))return {kind:'opening',outline:op.path,fill:op.path,at};
  return null;
}
function operationVisual(op,dimensions,resources){
  const shape=faceShape(op,dimensions);if(!shape)return null;
  const group=new THREE.Group(),color=OP_COLORS[shape.kind];
  const ring=[...shape.outline,shape.outline[0]].map(p=>shape.at(...p)).filter(p=>p?.every(Number.isFinite)).map(p=>new THREE.Vector3(...p));
  if(ring.length<3)return null;
  const lineGeometry=new THREE.BufferGeometry().setFromPoints(ring);
  const lineMaterial=shape.kind==='edgeHole'?new THREE.LineDashedMaterial({color,dashSize:Math.max(op.diameter/6,.4),gapSize:Math.max(op.diameter/10,.3),depthWrite:false}):new THREE.LineBasicMaterial({color:shape.kind==='faceHole'?OP_COLORS.faceHoleLine:shape.kind==='opening'?OP_COLORS.slot:color,depthWrite:false});
  const line=new THREE.Line(lineGeometry,lineMaterial);if(shape.kind==='edgeHole')line.computeLineDistances();line.renderOrder=5;group.add(line);resources.push(lineGeometry,lineMaterial);
  if(shape.fill){
    const contour=shape.fill.map(([x,y])=>new THREE.Vector2(x,y)),triangles=THREE.ShapeUtils.triangulateShape(contour,[]);
    const vertices=shape.fill.map(p=>shape.at(...p));
    if(vertices.every(v=>v?.every(Number.isFinite))&&triangles.length){
      const fillGeometry=new THREE.BufferGeometry().setFromPoints(triangles.flat().map(i=>new THREE.Vector3(...vertices[i])));
      const fillMaterial=new THREE.MeshBasicMaterial({color,transparent:true,opacity:shape.kind==='faceHole'?.9:.55,side:THREE.DoubleSide,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2});
      const fill=new THREE.Mesh(fillGeometry,fillMaterial);fill.renderOrder=4;group.add(fill);resources.push(fillGeometry,fillMaterial);
    }
  }
  group.userData={operation:op};group.traverse(child=>{child.userData.operation=op;});
  return group;
}
const VIEWS=[['perspective','Perspectiva 3D'],['A','Face A · frente (+Z)'],['B','Face B · verso (−Z)'],['Y+','Topo superior (Y+)'],['Y-','Topo inferior (Y−)'],['X-','Topo esquerdo (X−)'],['X+','Topo direito (X+)'],['dimensions','Vista das medidas']];
const OP_LABEL={hole:'Furo',slot:'Rasgo',pocket:'Rebaixo',profile:'Contorno'};
const mm=v=>finite(v)?v.toLocaleString('pt-BR',{maximumFractionDigits:2}):'—';

export default function PieceScene({parts,selectedId,onSelect,isolated=false,transparent=false,separation=0,technicalByPiece,onOperationSelect}) {
  const container=useRef(null),shell=useRef(null),api=useRef(null),selection=useRef(onSelect),operationSelection=useRef(onOperationSelect);
  selection.current=onSelect;operationSelection.current=onOperationSelect;
  const [error,setError]=useState(''),[projection,setProjection]=useState('perspective'),[markers,setMarkers]=useState(true),[preview,setPreview]=useState(true),[displayMode,setDisplayMode]=useState('real'),[notices,setNotices]=useState([]);
  const selectedPart=parts.find(part=>part.piece.id===selectedId)||parts[0];
  const selectedDocument=selectedPart&&normalizeTechnicalDocument(selectedPart.piece,technicalByPiece?.[selectedPart.piece.id]||selectedPart.piece.technical||selectedPart.technical);
  // Face and edge views depend only on the structured measures, so they are always available.
  const effectiveProjection=projection;
  useEffect(()=>{
    const host=container.current;setError('');setNotices([]);let renderer;
    try{renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,powerPreference:'low-power'});}
    catch{setError('Este aparelho não disponibilizou o 3D. Volte a Detalhes para consultar o desenho e as medidas.');return undefined;}
    let disposed=false;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,window.matchMedia('(max-width: 600px)').matches?1:1.5));
    renderer.setClearColor(0x000000,0);renderer.outputColorSpace=THREE.SRGBColorSpace;
    renderer.domElement.setAttribute('aria-label','Modelo 3D. Arraste para girar e use dois dedos para aproximar.');host.appendChild(renderer.domElement);
    const scene=new THREE.Scene(),perspective=new THREE.PerspectiveCamera(42,1,.01,1000000),orthographic=new THREE.OrthographicCamera(-1000,1000,1000,-1000,.01,1000000);
    const camera=effectiveProjection==='perspective'?perspective:orthographic,controls=new OrbitControls(camera,renderer.domElement);
    controls.enableDamping=false;controls.enableRotate=effectiveProjection==='perspective';
    const render=()=>{if(!disposed&&!document.hidden&&!renderer.getContext().isContextLost())renderer.render(scene,camera);};controls.addEventListener('change',render);
    scene.add(new THREE.HemisphereLight(0xffffff,0xd2d6da,2.3));const light=new THREE.DirectionalLight(0xffffff,2);light.position.set(1000,2000,3000);scene.add(light);
    const group=new THREE.Group();scene.add(group);
    const meshes=[],markerObjects=[],geometries=new Map(),resources=[],textures=new Set(),generatedTextures=new Map(),sceneNotices=[];
    const centers=parts.map(part=>part.position||[0,0,0]),center=[0,1,2].map(axis=>centers.reduce((sum,p)=>sum+p[axis],0)/Math.max(centers.length,1));
    const configureTexture=(texture,appearance,width,height,axis=0)=>{
      const mapping=technicalTextureMapping(appearance,{width,height,axis});
      texture.wrapS=texture.wrapT=THREE.RepeatWrapping;texture.colorSpace=THREE.SRGBColorSpace;texture.repeat.fromArray(mapping.repeat);
      texture.rotation=mapping.rotation_radians;texture.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());texture.needsUpdate=true;textures.add(texture);return texture;
    };
    parts.forEach((part,index)=>{
      const source=technicalByPiece?.[part.piece.id]||part.piece.technical||part.technical,chosen=part.piece.id===selectedId,simplified=parts.length>24&&!chosen;
      const renderSource=simplified?{...source,validation:{validated:false}}:source;
      if(renderSource!==source&&source?.operations?.length)sceneNotices.push('No conjunto com mais de 24 peças, usinagens das demais ocorrências são simplificadas. Selecione uma peça para conferir suas operações.');
      const signature=technicalModelSignature(part.piece,renderSource);
      if(!geometries.has(signature))geometries.set(signature,buildPieceTechnicalGeometry(part.piece,renderSource));
      const result=geometries.get(signature),doc=normalizeTechnicalDocument(part.piece,renderSource),dimensions=doc.dimensions;if(!result.geometry||!dimensions)return;
      sceneNotices.push(...result.issues);const appearance=doc.appearance;
      const materials=(simplified?['A']:faces).map(face=>{
        const edge=doc.edges.find(e=>e.side===face),faceSource=appearance.faces[face],override=faceSource?.base_color||edge?.material?.base_color;
        const faceAppearance=faceSource?technicalAppearance(part.piece,{...source,material:{...source?.material,...faceSource},grain:source?.grain}):appearance;
        const technicalMode=displayMode==='technical',isEdge=!['A','B','core'].includes(face);
        const realColor=/^#[\da-f]{6}$/i.test(override||'')?override:face==='A'||face==='B'?faceAppearance.baseColor:appearance.coreColor;
        // Technical mode (Dinabox style): neutral panel, banded edges in blue.
        const color=technicalMode?(isEdge&&(edge||appearance.edgeBanded)?(edge?'#2563eb':'#93c5fd'):'#e5e7eb'):realColor;
        const seeThrough=(transparent&&!chosen)||(displayMode==='transparent'&&chosen);
        const material=new THREE.MeshStandardMaterial({color,roughness:faceAppearance.roughness,metalness:0,transparent:seeThrough,opacity:transparent&&!chosen?.13:displayMode==='transparent'&&chosen?.35:1,depthWrite:!seeThrough});resources.push(material);
        if(!simplified&&!technicalMode&&(face==='A'||face==='B'||faceSource)){
          if(faceAppearance.textureEnabled){
            const texture=new THREE.TextureLoader().load(faceAppearance.texture.url,loaded=>{
              if(disposed){loaded.dispose();return;}configureTexture(loaded,faceAppearance,faceAppearance.texture.width,faceAppearance.texture.height,faceAppearance.texture.axis);render();
            },undefined,()=>{if(!disposed){material.map=null;material.color.set(color);material.needsUpdate=true;setNotices(current=>[...new Set([...current,'Amostra indisponível; exibida a cor de base.'])]);render();}});
            textures.add(texture);material.map=texture;material.color.set(0xffffff);
          }else if(faceAppearance.generated){
            // Generated from the CSV pattern at physical scale; grain follows column S.
            const generated=faceAppearance.generated,cacheKey=JSON.stringify([generated.surface,generated.colors,generated.key]);
            let texture=generatedTextures.get(cacheKey);
            if(!texture){const surface=generateSurfaceTexture(generated);texture=new THREE.DataTexture(surface.data,surface.width,surface.height,THREE.RGBAFormat);texture.userData.tileMm=surface.tileMm;generatedTextures.set(cacheKey,texture);textures.add(texture);}
            const mapped=texture.clone();mapped.userData.tileMm=texture.userData.tileMm;
            const mapping=generatedTextureMapping(faceAppearance.grain,mapped.userData.tileMm);
            mapped.wrapS=mapped.wrapT=THREE.RepeatWrapping;mapped.colorSpace=THREE.SRGBColorSpace;mapped.repeat.fromArray(mapping.repeat);mapped.rotation=mapping.rotation_radians;
            mapped.magFilter=THREE.LinearFilter;mapped.minFilter=THREE.LinearMipmapLinearFilter;mapped.generateMipmaps=true;mapped.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());mapped.needsUpdate=true;textures.add(mapped);
            material.map=mapped;material.color.set(0xffffff);
          }
        }
        return material;
      });
      const mesh=new THREE.Mesh(result.geometry,simplified?materials[0]:materials);mesh.userData.pieceId=part.piece.id;
      mesh.position.fromArray(explodedPosition(part.position||[0,0,0],center,separation,index));mesh.rotation.set(...(part.rotation||[0,0,0]).map(THREE.MathUtils.degToRad));mesh.visible=!isolated||chosen;
      // The selected piece keeps its real colours; it is highlighted by an outline drawn over the other pieces.
      const edges=new THREE.EdgesGeometry(mesh.geometry),outline=new THREE.LineBasicMaterial({color:chosen?0x087fff:0x4b5157,depthTest:!(chosen&&parts.length>1),transparent:chosen&&parts.length>1});resources.push(edges,outline);const outlineSegments=new THREE.LineSegments(edges,outline);if(chosen&&parts.length>1)outlineSegments.renderOrder=10;mesh.add(outlineSegments);
      if(markers&&chosen&&doc.frameConfirmed)for(const op of [...doc.operations.filter(op=>op.type!=='profile'),...doc.annotations]){
        const x=Number.isFinite(op.x)?op.x:op.path?.[0]?.[0],y=Number.isFinite(op.y)?op.y:op.path?.[0]?.[1],point=technicalFacePoint(op.face,dimensions,x,y,-.03);
        if(!point?.every(Number.isFinite))continue;
        const geometry=new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...point)]),material=new THREE.PointsMaterial({color:doc.operations.some(p=>p.id===op.id)?0x087fff:0xf59e0b,size:6,sizeAttenuation:false,depthTest:true,depthWrite:false});
        const marker=new THREE.Points(geometry,material);marker.renderOrder=3;marker.userData={operation:op,pieceId:part.piece.id};resources.push(geometry,material);mesh.add(marker);markerObjects.push(marker);
        if(Array.isArray(op.path)&&op.path.length>1){const points=op.path.map(p=>technicalFacePoint(op.face,dimensions,p[0],p[1],-.03)).filter(p=>p?.every(Number.isFinite));
          if(points.length>1){const path=new THREE.BufferGeometry().setFromPoints(points.map(p=>new THREE.Vector3(...p))),lineMaterial=new THREE.LineDashedMaterial({color:0xf59e0b,dashSize:Math.max(dimensions[0],dimensions[1])/100,gapSize:Math.max(dimensions[0],dimensions[1])/180,depthTest:true,depthWrite:false});const line=new THREE.Line(path,lineMaterial);line.computeLineDistances();line.renderOrder=2;resources.push(path,lineMaterial);mesh.add(line);}
        }
      }
      if(chosen){
        // Dinabox-style operation drawing at real size: validated operations (also carved) and,
        // when enabled, program operations still pending review (never carved).
        const pending=preview?doc.pendingOperations.filter(op=>['A','B','X+','X-','Y+','Y-'].includes(op.face)):[];
        const visible=[...(markers?doc.operations.filter(op=>op.type!=='profile'):[]),...pending];
        let drawn=0;
        for(const op of visible){const visual=operationVisual(op,dimensions,resources);if(!visual)continue;visual.traverse(child=>{child.userData.pieceId=part.piece.id;if(child.isMesh)markerObjects.push(child);});mesh.add(visual);drawn++;}
        if(pending.length&&drawn)sceneNotices.push(`${pending.length} usinagem(ns) dos programas em tamanho real, pendente(s) de conferência de face e referencial; a peça só é escavada após a validação.`);
        if(parts.length===1||isolated){
          // Axes as in the drilling interface: X red (comprimento), Y green (largura), Z blue (espessura), at the face A origin.
          const axes=new THREE.AxesHelper(Math.max(...dimensions)*.18);axes.position.set(-dimensions[0]/2,-dimensions[1]/2,dimensions[2]/2);axes.renderOrder=6;axes.material.depthTest=false;resources.push(axes.geometry,axes.material);mesh.add(axes);
        }
      }
      group.add(mesh);meshes.push(mesh);
    });
    setNotices([...new Set(sceneNotices)]);
    function frame(focus){
      const chosen=meshes.find(mesh=>mesh.userData.pieceId===selectedId),faceView=!['perspective','dimensions'].includes(effectiveProjection);
      const target=(focus||isolated||faceView)&&chosen?chosen:group,box=new THREE.Box3().setFromObject(target);if(box.isEmpty())return;
      const size=box.getSize(new THREE.Vector3()),middle=box.getCenter(new THREE.Vector3()),aspect=host.clientWidth/Math.max(host.clientHeight,1),direction=new THREE.Vector3(...(directions[effectiveProjection]||[1,.65,1])).normalize();
      const up=Math.abs(direction.y)>.95?new THREE.Vector3(0,0,-1):new THREE.Vector3(0,1,0);
      if(faceView&&chosen){const rotation=chosen.getWorldQuaternion(new THREE.Quaternion());direction.applyQuaternion(rotation);up.applyQuaternion(rotation);}
      const right=new THREE.Vector3().crossVectors(up,direction).normalize(),realUp=new THREE.Vector3().crossVectors(direction,right).normalize();
      const halfWidth=(Math.abs(right.x)*size.x+Math.abs(right.y)*size.y+Math.abs(right.z)*size.z)/2,halfHeight=(Math.abs(realUp.x)*size.x+Math.abs(realUp.y)*size.y+Math.abs(realUp.z)*size.z)/2,halfDepth=(Math.abs(direction.x)*size.x+Math.abs(direction.y)*size.y+Math.abs(direction.z)*size.z)/2;
      const distance=Math.max(halfHeight,halfWidth/Math.max(aspect,.01),1)/Math.tan(THREE.MathUtils.degToRad(42)/2)*1.16+halfDepth;
      camera.up.copy(up);camera.position.copy(middle).addScaledVector(direction,distance);controls.target.copy(middle);controls.minDistance=.1;controls.maxDistance=distance*20;camera.far=Math.max(distance*100,100000);
      if(camera.isOrthographicCamera){const extent=Math.max(halfHeight,halfWidth/aspect,1)*1.16;camera.left=-extent*aspect;camera.right=extent*aspect;camera.top=extent;camera.bottom=-extent;camera.zoom=1;}else camera.aspect=aspect;
      camera.updateProjectionMatrix();controls.update();render();
    }
    const resize=new ResizeObserver(()=>{renderer.setSize(host.clientWidth,host.clientHeight);frame(false);});resize.observe(host);
    const raycaster=new THREE.Raycaster(),point=new THREE.Vector2();let pointer;
    const down=event=>{pointer=[event.clientX,event.clientY];};
    const pick=event=>{
      if(!pointer||Math.hypot(event.clientX-pointer[0],event.clientY-pointer[1])>6)return;
      const rect=renderer.domElement.getBoundingClientRect();point.set((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);raycaster.setFromCamera(point,camera);raycaster.params.Points.threshold=Math.max(...(selectedDocument?.dimensions||[100]))*.008;
      const hit=raycaster.intersectObjects(meshes.filter(mesh=>mesh.visible),false)[0];
      const marker=raycaster.intersectObjects(markerObjects.filter(o=>o.parent.visible),false).find(candidate=>!hit||candidate.distance<=hit.distance+.05);
      if(marker){operationSelection.current?.(marker.object.userData.operation);return;}if(hit)selection.current?.(hit.object.userData.pieceId);
    };
    const lost=event=>{event.preventDefault();setError('O 3D foi interrompido pelo aparelho. Volte a Detalhes e abra o 3D novamente.');};
    renderer.domElement.addEventListener('pointerdown',down);renderer.domElement.addEventListener('pointerup',pick);renderer.domElement.addEventListener('webglcontextlost',lost);document.addEventListener('visibilitychange',render);
    renderer.setSize(host.clientWidth,host.clientHeight);frame(false);
    api.current={frame,zoom:factor=>{if(camera.isOrthographicCamera){camera.zoom=Math.max(.05,Math.min(100,camera.zoom/factor));camera.updateProjectionMatrix();}else camera.position.sub(controls.target).multiplyScalar(factor).add(controls.target);controls.update();render();}};
    return()=>{disposed=true;api.current=null;resize.disconnect();controls.removeEventListener('change',render);controls.dispose();renderer.domElement.removeEventListener('pointerdown',down);renderer.domElement.removeEventListener('pointerup',pick);renderer.domElement.removeEventListener('webglcontextlost',lost);document.removeEventListener('visibilitychange',render);resources.forEach(resource=>resource.dispose());geometries.forEach(result=>result.geometry?.dispose());textures.forEach(texture=>texture.dispose());renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();};
    // Source prop changes replace all renderer resources; selectedDocument is derived from them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[parts,selectedId,isolated,transparent,separation,technicalByPiece,effectiveProjection,markers,preview,displayMode]);
  return <div ref={shell} className="space-y-2 min-w-0 bg-background [&:fullscreen]:flex [&:fullscreen]:h-dvh [&:fullscreen]:flex-col [&:fullscreen]:p-3 [&:fullscreen>div[data-scene-host]]:h-auto [&:fullscreen>div[data-scene-host]]:min-h-0 [&:fullscreen>div[data-scene-host]]:flex-1">
    <div className="flex flex-wrap gap-2" aria-label="Câmera 3D">
      <Button size="sm" variant="outline" onClick={()=>api.current?.zoom(.8)}>Aproximar</Button><Button size="sm" variant="outline" onClick={()=>api.current?.zoom(1.25)}>Afastar</Button>
      <Button size="sm" variant="outline" onClick={()=>api.current?.frame(true)}>Focar peça</Button><Button size="sm" variant="outline" onClick={()=>api.current?.frame(false)}>Restaurar câmera</Button>
      <Button size="sm" variant="outline" onClick={async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await shell.current?.requestFullscreen();}catch{setNotices(current=>[...new Set([...current,'Tela cheia indisponível neste aparelho.'])]);}}}>Tela cheia</Button>
      <select aria-label="Vista da peça" className="rounded-md border border-border bg-background px-2 text-sm" value={effectiveProjection} onChange={e=>setProjection(e.target.value)}>{VIEWS.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select>
      <select aria-label="Modo de visualização" className="rounded-md border border-border bg-background px-2 text-sm" value={displayMode} onChange={e=>setDisplayMode(e.target.value)}><option value="real">Aparência real</option><option value="technical">Técnico (furação)</option><option value="transparent">Transparente</option></select>
    </div>
    {selectedDocument?.frameConfirmed&&<label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={markers} onChange={e=>setMarkers(e.target.checked)}/>Usinagens validadas · tamanho real</label>}
    {selectedDocument?.pendingOperations?.length>0&&<label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={preview} onChange={e=>setPreview(e.target.checked)}/>Prévia das usinagens dos programas em tamanho real · pendente de conferência</label>}
    {error&&<p role="alert" className="rounded-lg border border-amber-500/30 p-3 text-sm">{error}</p>}{notices.map(notice=><p key={notice} role="status" className="text-xs text-amber-700 dark:text-amber-300">{notice}</p>)}
    <div ref={container} data-scene-host className="h-[340px] min-w-0 overflow-hidden rounded-xl border border-border bg-secondary/30 sm:h-[470px] [&>canvas]:max-w-full" />
    <p className="text-xs text-muted-foreground">Arraste para girar · Dois dedos para zoom · Contorno azul indica a peça selecionada · {selectedDocument?.appearance.label||'Material aproximado'} · {grainLabel(selectedDocument?.grain)}</p>
    <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-label="Legenda"><span><span className="text-red-600">●</span> furo de face</span><span><span className="text-gray-500">◌</span> furo de topo</span><span><span className="text-green-600">▬</span> rasgo</span><span><span className="text-gray-400">■</span> abertura</span><span><span className="text-blue-600">▮</span> fita de borda (modo técnico)</span><span><span className="text-red-600">X</span>/<span className="text-green-600">Y</span>/<span className="text-blue-600">Z</span> comprimento/largura/espessura</span></p>
    {(()=>{const all=[...(selectedDocument?.operations||[]).filter(op=>op.type!=='profile').map(op=>({...op,_state:'Validada'})),...(selectedDocument?.pendingOperations||[]).map(op=>({...op,_state:'Pendente'}))];
      const face=['A','B','X+','X-','Y+','Y-'].includes(effectiveProjection)?effectiveProjection:null,list=face?all.filter(op=>op.face===face):all;
      if(!all.length)return <p className="text-xs text-muted-foreground">Nenhuma usinagem cadastrada para esta peça. Envie os programas da máquina na Biblioteca de referências para exibi-las.</p>;
      return <div className="overflow-x-auto rounded-lg border border-border"><table className="w-full text-xs"><caption className="p-2 text-left font-semibold">Operações {face?`da face ${face}`:'da peça'} · {list.length}</caption><thead><tr className="text-left text-muted-foreground"><th className="px-2">Tipo</th><th className="px-2">Face</th><th className="px-2">X</th><th className="px-2">Y</th><th className="px-2">Ø / largura</th><th className="px-2">Prof.</th><th className="px-2">Estado</th></tr></thead>
        <tbody>{list.map((op,index)=><tr key={op.id||index} className="cursor-pointer border-t border-border hover:bg-secondary/50" onClick={()=>operationSelection.current?.(op)}><td className="px-2 py-1">{OP_LABEL[op.type]||op.type}</td><td className="px-2">{op.face||'—'}</td><td className="px-2">{mm(op.x??op.path?.[0]?.[0])}</td><td className="px-2">{mm(op.y??op.path?.[0]?.[1])}</td><td className="px-2">{mm(op.diameter??op.width)}</td><td className="px-2">{mm(op.depth)}</td><td className="px-2">{op._state}</td></tr>)}</tbody></table></div>;})()}
  </div>;
}
