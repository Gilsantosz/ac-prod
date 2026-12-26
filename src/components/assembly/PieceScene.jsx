import { useEffect, useId, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { explodedPosition } from '@/lib/pieceAssemblyModel.mjs';
import { normalizeTechnicalDocument, technicalAppearance, technicalFaceFrame, technicalFacePoint, technicalModelSignature, technicalTextureMapping } from '@/lib/pieceTechnicalModel.mjs';
import { TONE_COLORS, clipPlanes, dimensionGeometry, edgeName, fitDistance, perspectiveDirection, sceneViews, clearArea, interpretMachiningText, isFacing, layerSpread, operationKey, operationTone } from '@/lib/pieceSceneModel.mjs';
import { preparePieceMesh } from '@/lib/pieceReconstructionClient';
import PieceDrawingComparison from './PieceDrawingComparison';
import { generateSurfaceTexture, generatedTextureMapping } from '@/lib/pieceSurfaceTexture.mjs';
import { isLibraryOperation, withWoodworkingLibrary } from '@/lib/woodworkingLibrary.mjs';
import { describePiece, identityReferences, standsUp } from '@/lib/pieceIdentity.mjs';
import { buildReferenceMarks } from '@/lib/pieceReferenceMarks';
import { pieceShape, shapeLayerPositions } from '@/lib/pieceShape.mjs';
import { buildInfill, slabGeometryFor } from '@/lib/pieceShapeMeshes';
import { pieceOutline } from '@/lib/pieceOutline';
import './pieceViewer.css';
const faces=['X+','X-','Y+','Y-','A','B','core','handle','curve'];
const directions={A:[0,0,1],B:[0,0,-1],'X+':[1,0,0],'X-':[-1,0,0],'Y+':[0,1,0],'Y-':[0,-1,0]};
const finite=n=>typeof n==='number'&&Number.isFinite(n);
// Marca de centro redonda, como o furo no desenho (o ponto padrão do WebGL é quadrado).
let dotTexture=null;
function roundDot(){
  if(dotTexture)return dotTexture;
  const n=64,data=new Uint8Array(n*n*4);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){const i=(y*n+x)*4,edge=(1-Math.hypot(x+.5-n/2,y+.5-n/2)/(n/2))*n/4;data[i]=data[i+1]=data[i+2]=255;data[i+3]=Math.round(255*Math.min(1,Math.max(0,edge)));}
  dotTexture=new THREE.DataTexture(data,n,n,THREE.RGBAFormat);dotTexture.needsUpdate=true;return dotTexture;
}
// Peça sozinha na tela: a marca fica sobre a chapa (a superfície inclinada cortava o disco); marcas de faces de costas já somem.
const dotMaterial=(color,size,depthTest=true)=>new THREE.PointsMaterial({color,size,map:roundDot(),transparent:true,alphaTest:.05,sizeAttenuation:false,depthTest,depthWrite:false});
// Marcas de usinagem em tamanho real, na cor do estado: vermelho = passante, azul = cego,
// âmbar = pendente de conferência. Furos de topo ficam tracejados. Nunca são ampliadas.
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
function operationVisual(op,dimensions,resources,validated=true){
  const shape=faceShape(op,dimensions);if(!shape)return null;
  const group=new THREE.Group(),tone=operationTone(op,validated),color=TONE_COLORS[tone.tone];
  const ring=[...shape.outline,shape.outline[0]].map(p=>shape.at(...p)).filter(p=>p?.every(Number.isFinite)).map(p=>new THREE.Vector3(...p));
  if(ring.length<3)return null;
  const lineGeometry=new THREE.BufferGeometry().setFromPoints(ring);
  const lineMaterial=shape.kind==='edgeHole'||!validated?new THREE.LineDashedMaterial({color,dashSize:Math.max((op.diameter||op.width||6)/6,.4),gapSize:Math.max((op.diameter||op.width||6)/10,.3),depthWrite:false}):new THREE.LineBasicMaterial({color,depthWrite:false});
  const line=new THREE.Line(lineGeometry,lineMaterial);if(lineMaterial.isLineDashedMaterial)line.computeLineDistances();line.renderOrder=5;group.add(line);resources.push(lineGeometry,lineMaterial);
  if(shape.fill&&validated){
    const contour=shape.fill.map(([x,y])=>new THREE.Vector2(x,y)),triangles=THREE.ShapeUtils.triangulateShape(contour,[]);
    const vertices=shape.fill.map(p=>shape.at(...p));
    if(vertices.every(v=>v?.every(Number.isFinite))&&triangles.length){
      const fillGeometry=new THREE.BufferGeometry().setFromPoints(triangles.flat().map(i=>new THREE.Vector3(...vertices[i])));
      const fillMaterial=new THREE.MeshBasicMaterial({color,transparent:true,opacity:op.type==='hole'?.28:.5,side:THREE.DoubleSide,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2});
      const fill=new THREE.Mesh(fillGeometry,fillMaterial);fill.renderOrder=4;group.add(fill);resources.push(fillGeometry,fillMaterial);
    }
  }
  // Anel de destaque (verde-azulado), maior que a marca: aparece quando a linha da tabela ou a marca é escolhida.
  const centre=ring.reduce((sum,p)=>sum.add(p),new THREE.Vector3()).multiplyScalar(1/ring.length),grow=1.35;
  const haloPoints=ring.map(p=>centre.clone().add(p.clone().sub(centre).multiplyScalar(grow)).addScaledVector(new THREE.Vector3(...(technicalFaceFrame(op.face,dimensions)?.normal||[0,0,1])),.05));
  const haloGeometry=new THREE.BufferGeometry().setFromPoints(haloPoints),haloMaterial=new THREE.LineBasicMaterial({color:TONE_COLORS.active,depthWrite:false});
  const halo=new THREE.Line(haloGeometry,haloMaterial);halo.renderOrder=8;halo.visible=false;group.add(halo);resources.push(haloGeometry,haloMaterial);
  // Alvo de clique invisível no centro: a marca pode ser escolhida direto na peça.
  const hitGeometry=new THREE.BufferGeometry().setFromPoints([centre]),hitMaterial=new THREE.PointsMaterial({size:10,sizeAttenuation:false,transparent:true,opacity:0,depthWrite:false});
  group.add(new THREE.Points(hitGeometry,hitMaterial));resources.push(hitGeometry,hitMaterial);
  group.userData={operation:op,key:operationKey(op),halo,centre,normal:technicalFaceFrame(op.face,dimensions)?.normal,size:Math.max(op.diameter||op.width||12,12)};group.traverse(child=>{child.userData.operation=op;});
  return group;
}
const OP_LABEL={hole:'Furo',slot:'Rasgo',pocket:'Rebaixo',profile:'Contorno'};
// Unbanded MDF edge (raw core) when the drawing states which sides carry tape.
const RAW_EDGE_COLOR='#c8b089';
const PENDING_NAME={face:'face',diameter:'diâmetro',width:'largura',depth:'profundidade',through:'cego/passante',end_style:'extremidades',interpretation:'interpretação',section:'seção',path:'trajeto'};
// Folga ao enquadrar: as barras sobre a imagem não podem cobrir a peça.
const FRAME_MARGIN=1.1;
/** Distância em que todos os cantos cabem na área livre; ajusta `middle` para o conjunto ficar no centro da tela. */
function framePoints(meshes,chosen,room,{middle,direction,right,up,aspect,scale}){
  const points=meshes.flatMap(mesh=>{const box=mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);if(mesh===chosen&&room)box.expandByScalar(room);return [0,1,2,3,4,5,6,7].map(i=>new THREE.Vector3(i&1?box.max.x:box.min.x,i&2?box.max.y:box.min.y,i&4?box.max.z:box.min.z));});
  const tangent=Math.tan(THREE.MathUtils.degToRad(19)),flat=points.map(p=>[p.dot(right),p.dot(up),p.dot(direction)]);let distance=1;
  for(let turn=0;turn<4;turn++){
    const [cx,cy,cz]=[middle.dot(right),middle.dot(up),middle.dot(direction)];distance=1;
    for(const [x,y,z] of flat)distance=Math.max(distance,z-cz+Math.max(Math.abs(x-cx)/(tangent*aspect),Math.abs(y-cy)*scale/tangent));
    const seen=[[Infinity,-Infinity],[Infinity,-Infinity]];for(const [x,y,z] of flat){const depth=Math.max(1,distance-(z-cz));[(x-cx)/depth,(y-cy)/depth].forEach((v,i)=>{seen[i][0]=Math.min(seen[i][0],v);seen[i][1]=Math.max(seen[i][1],v);});}
    if(turn<3)middle.addScaledVector(right,(seen[0][0]+seen[0][1])/2*distance).addScaledVector(up,(seen[1][0]+seen[1][1])/2*distance);
  }
  return distance*FRAME_MARGIN;
}
// Acima disto as vizinhas entram só com a cor da chapa, sem textura: o ambiente inteiro abre sem travar.
const SIMPLIFIED_FROM=80;
const mm=v=>finite(v)?v.toLocaleString('pt-BR',{maximumFractionDigits:2}):'—';
const posText=op=>{const x=op.x??op.path?.[0]?.[0],y=op.y??op.path?.[0]?.[1];return finite(x)&&finite(y)?`${mm(x)} ; ${mm(y)}`:'—';};
const markTag=op=>op.type==='hole'?'Marca':op.type==='pocket'?'Perfil':'Traço';
const ease=k=>k<.5?2*k*k:1-Math.pow(-2*k+2,2)/2;
// Documento da peça para o 3D: sem operações cadastradas, a biblioteca da marcenaria lê a descrição e os furos do desenho.
const sourceFor=(part,byPiece)=>part&&withWoodworkingLibrary(part.piece,byPiece?.[part.piece.id]||part.piece.technical||part.technical);

export default function PieceScene({parts,selectedId,onSelect,isolated=false,transparent=false,separation=0,technicalByPiece,onOperationSelect,sidebarTop=null,onReview,overview=false}) {
  const container=useRef(null),shell=useRef(null),stage=useRef(null),side=useRef(null),api=useRef(null),selection=useRef(onSelect),operationSelection=useRef(onOperationSelect),ids=useId();
  selection.current=onSelect;operationSelection.current=onOperationSelect;
  const [error,setError]=useState(''),[projection,setProjection]=useState('perspective'),[notices,setNotices]=useState([]),[activeKey,setActiveKey]=useState(null);
  const [show,setShow]=useState({dims:true,marks:true,refs:true,band:true,xray:false}),[opacityPct,setOpacityPct]=useState(0),[explodePct,setExplodePct]=useState(0),[layerOff,setLayerOff]=useState([]),[solo,setSolo]=useState(null),[panelOn,setPanelOn]=useState(true);
  const [overrides,setOverrides]=useState({}),[text,setText]=useState(''),[textOut,setTextOut]=useState(null);
  const activeRef=useRef(null),dimEls=useRef([]),refEls=useRef([]),explodeAnimation=useRef(0),pendingFocus=useRef(null),[fullscreen,setFullscreen]=useState(false);activeRef.current=activeKey;
  const selectedPart=parts.find(part=>part.piece.id===selectedId)||parts[0];
  const selectedSource=sourceFor(selectedPart,technicalByPiece);
  const selectedDocument=useMemo(()=>selectedPart?normalizeTechnicalDocument(selectedPart.piece,selectedSource):null,[selectedPart?.piece,selectedSource]);
  const described=useMemo(()=>selectedDocument?.dimensions&&selectedPart?describePiece(selectedPart.piece,selectedDocument.dimensions,selectedDocument.operations):null,[selectedDocument,selectedPart?.piece]);
  // Forma do produto: corte da cava ou do chanfro, janela e camadas (tamburato, pivotante, engrossurado, Gallardo).
  const shape=useMemo(()=>described?pieceShape(described,selectedDocument.dimensions):null,[described,selectedDocument]),shapeRef=useRef(shape);shapeRef.current=shape;
  // Porta, frente e painel ripado abrem em pé; em conjunto montado vale a posição de cada peça.
  const standing=parts.length===1&&standsUp(described?.identity);
  const selectedLayers=shape?.layers||null,shapeKey=JSON.stringify(shape);
  const layersAvailable=Boolean(selectedLayers)&&!(selectedPart.piece.drawing_reconstruction?.profile?.path?.length>4)&&parts.length===1;
  // O que a peça é (descrição, rota e desenho) vira referência sobre o 3D: puxador ou cava, dobradiças, face de alinhamento e veio.
  const references=useMemo(()=>described?identityReferences(described,selectedDocument.dimensions,
    {grain:selectedDocument.grain,handleWidth:selectedPart.piece.drawing_reconstruction?.profile_side?.gap_mm,shape}):[],[described,shape,selectedDocument,selectedPart?.piece]);
  const referenceKey=JSON.stringify(references),referencesRef=useRef(references);referencesRef.current=references;
  const overrideKey=JSON.stringify(overrides),overridesRef=useRef(overrides);overridesRef.current=overrides;
  // Estado de exibição lido pela cena sem refazê-la: ligar cotas, marcas, fita ou raio-X não reconstrói a malha.
  const viewRef=useRef(null);viewRef.current={...show,dims:show.dims&&!overview,opacity:opacityPct,explode:explodePct,layerOff,solo,panelOn,separation};
  const meshInputs = useMemo(() => parts.filter(part => part.piece.id === selectedPart?.piece.id).map(part => {
    const source = sourceFor(part, technicalByPiece);
    const piece = { ...part.piece, drawing_vector: undefined, drawing_references: undefined,
      drawing_reference_evidence: undefined, drawing_dimensions: undefined,
      drawing_reconstruction: part.piece.drawing_reconstruction && { ...part.piece.drawing_reconstruction, dimension_crops: undefined } };
    return { piece, source, signature: technicalModelSignature(piece, source) };
  }), [parts, technicalByPiece, selectedPart?.piece.id]);
  const meshKey = meshInputs.map(input => input.signature).join('|');
  const meshInputsRef = useRef(meshInputs); meshInputsRef.current = meshInputs;
  const sceneInputs = useRef(null); sceneInputs.current = { parts, technicalByPiece, selectedDocument };
  const sceneKey = JSON.stringify(parts.map(part => [part.piece.id, part.position, part.rotation,
    technicalModelSignature(part.piece, sourceFor(part, technicalByPiece)),
    part.piece.drawing_edges, part.piece.drawing_reconstruction?.annotations || part.piece.drawing_holes?.holes, part.frame, part.fill, part.ghost?.thickness]));
  const [prepared, setPrepared] = useState(null);
  const meshCache = useRef(new Map());
  useEffect(() => {
    const controller = new AbortController();
    setPrepared(current => current?.key === meshKey ? current : null);
    Promise.all(meshInputsRef.current.map(async input => {
      const cache = meshCache.current;
      let result = cache.get(input.signature);
      if (!result) {
        result = await preparePieceMesh(input.piece, input.source, { signal: controller.signal });
        if (controller.signal.aborted) return null;
        cache.set(input.signature, result);
        while (cache.size > 8) cache.delete(cache.keys().next().value);
      }
      return [input.signature, result];
    })).then(entries => { if (!controller.signal.aborted) setPrepared({ key: meshKey, results: new Map(entries) }); })
      .catch(cause => { if (!controller.signal.aborted) setPrepared({ key: meshKey, error: cause.message }); });
    return () => controller.abort();
  }, [meshKey]);
  const selectedMesh = prepared?.key === meshKey && prepared.results?.get(technicalModelSignature(selectedPart?.piece, selectedSource));
  // Vistas de face e de topo dependem só das medidas estruturadas, por isso estão sempre disponíveis.
  const effectiveProjection=projection;
  useEffect(()=>{
    const { parts, technicalByPiece, selectedDocument } = sceneInputs.current;
    const host=container.current;setError('');setNotices([]);
    if (prepared?.key !== meshKey || !prepared.results) return undefined;
    let renderer;
    try{renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,powerPreference:'low-power'});}
    catch{setError('Este aparelho não disponibilizou o 3D. Volte a Detalhes para consultar o desenho e as medidas.');return undefined;}
    let disposed=false,tween=0,tweenState=null;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,window.matchMedia('(max-width: 600px)').matches?1:1.5));
    renderer.setClearColor(0x000000,0);renderer.outputColorSpace=THREE.SRGBColorSpace;
    renderer.domElement.setAttribute('aria-label','Modelo 3D. Arraste para girar e use dois dedos para aproximar.');renderer.domElement.style.cursor='grab';host.appendChild(renderer.domElement);
    const scene=new THREE.Scene(),perspective=new THREE.PerspectiveCamera(38,1,.01,1000000),orthographic=new THREE.OrthographicCamera(-1000,1000,1000,-1000,.01,1000000);
    const camera=effectiveProjection==='perspective'?perspective:orthographic,upright=standing?new THREE.Vector3(1,0,0):new THREE.Vector3(0,1,0);camera.up.copy(upright);const controls=new OrbitControls(camera,renderer.domElement);
    controls.enableDamping=false;controls.enableRotate=effectiveProjection==='perspective';controls.screenSpacePanning=true;
    const markItems=[],activeTargets=[],alone=parts.length===1||isolated;
    let dimsGroup=null,dimAnchors=null,anchorDims=()=>{},refsGroup=null,refAnchors=[],dimOffset=0,chosenMesh=null,slabs=null;const slabMeshes=[],fillings=[],chosenMaterials=[],bandMaterials=[];
    // Planos de corte proporcionais à distância: sem cintilação nem partes cortadas ao aproximar ou afastar.
    const fitClip=()=>{const {near,far}=clipPlanes(camera.position.distanceTo(controls.target));if(camera.near!==near||camera.far!==far){camera.near=near;camera.far=far;camera.updateProjectionMatrix();}};
    // A marca só aparece quando a face dela está virada para a câmera (não "atravessa" a peça); no raio-X aparece sempre.
    const updateMarks=()=>{const view=viewRef.current;for(const item of markItems){let visible=view.marks;
      if(visible&&item.normal&&!view.xray){const local=item.mesh.worldToLocal(camera.position.clone()),point=Array.isArray(item.point)?item.point:[item.point.x,item.point.y,item.point.z];visible=isFacing(item.normal,point,[local.x,local.y,local.z]);}
      item.object.visible=visible;}};
    const updateDimensions=()=>{
      const labels=dimEls.current;if(!dimAnchors)return;
      const size=host.getBoundingClientRect(),on=viewRef.current.dims;
      refAnchors.forEach((point,index)=>{const element=refEls.current[index];if(!element)return;const v=point.clone().project(camera);
        element.style.display=viewRef.current.refs&&viewRef.current.panelOn&&v.z<1?'block':'none';element.style.transform=`translate(${(v.x+1)/2*size.width}px,${(1-v.y)/2*size.height}px) translate(-50%,-50%)`;});
      dimAnchors.forEach((point,index)=>{const element=labels[index];if(!element)return;const v=point.clone().project(camera);
        element.style.display=on&&v.z<1?'block':'none';element.style.transform=`translate(${(v.x+1)/2*size.width}px,${(1-v.y)/2*size.height}px) translate(-50%,-50%)`;});
    };
    const render=()=>{if(disposed||document.hidden||renderer.getContext().isContextLost())return;fitClip();updateMarks();updateDimensions();renderer.render(scene,camera);};controls.addEventListener('change',render);
    // A luz vem de cima e da direita de quem olha: com a peça em pé, ela gira junto.
    const lit=(right,up,near)=>standing?[up,-right,near]:[right,up,near];
    const sky=new THREE.HemisphereLight(0xffffff,0x8a94a0,2.2);sky.position.copy(upright);scene.add(sky);const light=new THREE.DirectionalLight(0xffffff,2);light.position.set(...lit(600,900,1400));scene.add(light);
    const fillLight=new THREE.DirectionalLight(0xffffff,1.2);fillLight.position.set(...lit(-900,-300,-1200));scene.add(fillLight);
    const group=new THREE.Group();scene.add(group);
    const meshes=[],markerObjects=[],geometries=new Map(),resources=[],textures=new Set(),generatedTextures=new Map(),sceneNotices=[];
    const centers=parts.map(part=>part.position||[0,0,0]),center=[0,1,2].map(axis=>centers.reduce((sum,p)=>sum+p[axis],0)/Math.max(centers.length,1));
    // Montagem estimada diz para onde cada peça sai (porta para a frente, fundo para trás); a cadastrada abre a partir do centro.
    const placeOf=({home,away,index})=>{const amount=viewRef.current.separation||0;return !amount?home:away?home.map((value,axis)=>value+away[axis]*amount):explodedPosition(home,center,amount,index);};
    const configureTexture=(texture,appearance,width,height,axis=0)=>{
      const mapping=technicalTextureMapping(appearance,{width,height,axis});
      texture.wrapS=texture.wrapT=THREE.RepeatWrapping;texture.colorSpace=THREE.SRGBColorSpace;texture.repeat.fromArray(mapping.repeat);
      texture.rotation=mapping.rotation_radians;texture.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());texture.needsUpdate=true;textures.add(texture);return texture;
    };
    // Marca com posição na peça: some quando a face fica de costas para a câmera (se tiver normal).
    const track=(object,mesh,normal,point)=>{markItems.push({object,mesh,normal,point});};
    parts.forEach((part,index)=>{
      const source=sourceFor(part,technicalByPiece),chosen=part.piece.id===selectedId,simplified=parts.length>SIMPLIFIED_FROM&&!chosen,ghost=part.ghost||null,framed=!chosen&&!ghost&&part.frame>0;
      const renderSource=source;
      if(renderSource!==source&&source?.operations?.length)sceneNotices.push('No conjunto com mais de 24 peças, usinagens das demais ocorrências são simplificadas. Selecione uma peça para conferir suas operações.');
      const signature=technicalModelSignature(part.piece,renderSource),geometryKey=ghost||framed?`${signature}|${part.frame||''}|${ghost?JSON.stringify(ghost):''}`:signature;
      if(!geometries.has(geometryKey)) {
        const packed = ghost||framed ? null : prepared.results.get(signature);
        if (chosen && !packed?.attributes) return;
        const dims = normalizeTechnicalDocument(part.piece, renderSource).dimensions;
        if (!dims) return;
        // Moldura vizinha e miolo sem etiqueta: chapa com o vão aberto, sem passar pela malha usinada.
        const slab = ghost ? slabGeometryFor(ghost, dims) : framed ? slabGeometryFor({ thickness: dims[2], frame: part.frame }, dims) : null;
        const geometry = slab || (packed ? new THREE.BufferGeometry() : new THREE.BoxGeometry(...dims));
        if (packed) {
          for (const [name, attr] of Object.entries(packed.attributes)) geometry.setAttribute(name, new THREE.BufferAttribute(attr.array, attr.itemSize));
          for (const g of packed.groups) geometry.addGroup(g.start, g.count, g.materialIndex);
        } else if (!slab) {
          const p = geometry.attributes.position, n = geometry.attributes.normal, uv = geometry.attributes.uv;
          for (let i = 0; i < p.count; i++) uv.setXY(i, Math.abs(n.getX(i)) > .9 ? p.getY(i) + dims[1]/2 : p.getX(i) + dims[0]/2,
            Math.abs(n.getZ(i)) > .9 ? p.getY(i) + dims[1]/2 : p.getZ(i) + dims[2]/2);
        }
        geometry.computeBoundingBox(); geometry.computeBoundingSphere(); geometry.userData = packed?.userData || {};
        geometries.set(geometryKey, { issues: [], ...packed, geometry });
      }
      const result=geometries.get(geometryKey),doc=normalizeTechnicalDocument(part.piece,renderSource),dimensions=doc.dimensions;if(!result.geometry||!dimensions)return;
      sceneNotices.push(...result.issues);const appearance=doc.appearance;
      const materials=(simplified?['A']:faces).map(face=>{
        const edge=doc.edges.find(e=>e.side===face),faceSource=appearance.faces[face],override=faceSource?.base_color||edge?.material?.base_color;
        // A cava e o chanfro levam fita própria: a cor vem da coluna "COR CAVA" do PCP, ou da chapa quando ela está vazia.
        const handleColor=face==='handle'&&chosen?shapeRef.current?.cuts.find(cut=>cut.color)?.color:null;
        const faceAppearance=handleColor?technicalAppearance({piece_name:part.piece.piece_name,material:handleColor},undefined):faceSource?technicalAppearance(part.piece,{...source,material:{...source?.material,...faceSource},grain:source?.grain}):appearance;
        const isEdge=!['A','B','core','handle'].includes(face);
        // Edge bands marked on the Promob drawing (B1…) say exactly which sides are banded.
        const drawnEdges=!edge&&isEdge&&Array.isArray(part.piece.drawing_edges)&&part.piece.drawing_edges.length?part.piece.drawing_edges:null,drawnBand=drawnEdges?.includes(face);
        // A curva leva a mesma fita das bordas retas; quem aplica é a marcenaria.
        const curveBanded=face==='curve'&&(appearance.edgeBanded||part.piece.drawing_edges?.length>0);
        const color=face==='core'?RAW_EDGE_COLOR:curveBanded?faceAppearance.baseColor:/^#[\da-f]{6}$/i.test(override||'')?override:face==='A'||face==='B'||face==='handle'?faceAppearance.baseColor:drawnEdges?(drawnBand?faceAppearance.baseColor:RAW_EDGE_COLOR):appearance.coreColor;
        const seeThrough=transparent&&!chosen;
        const material=new THREE.MeshStandardMaterial({color,roughness:faceAppearance.roughness,metalness:0,transparent:seeThrough,opacity:seeThrough?.13:1,depthWrite:!seeThrough});resources.push(material);
        if(chosen){chosenMaterials.push({material,transparent:seeThrough,opacity:seeThrough?.13:1,depthWrite:!seeThrough});if(isEdge)bandMaterials.push({material,band:color});}
        if(!simplified&&(face==='A'||face==='B'||face==='handle'||faceSource)){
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
      if(ghost)materials.forEach(material=>{material.map=null;material.color.set(RAW_EDGE_COLOR);});
      const mesh=new THREE.Mesh(result.geometry,simplified?materials[0]:ghost||framed?[materials[4],materials[0]]:materials);
      mesh.userData.pieceId=part.piece.id;mesh.userData.ghost=Boolean(ghost);mesh.userData.home=part.position||[0,0,0];mesh.userData.away=part.explode||null;mesh.userData.index=index;
      if(framed&&part.fill)mesh.add(buildInfill({kind:part.fill,rect:[part.frame,part.frame,dimensions[0]-part.frame,dimensions[1]-part.frame]},dimensions,resources,textures));
      // No móvel, a peça aberta ganha um véu azul que aparece mesmo por trás das outras.
      if(chosen&&parts.length>4&&!isolated){const veil=new THREE.MeshBasicMaterial({color:0x087fff,transparent:true,opacity:.3,depthTest:false,depthWrite:false}),glow=new THREE.Mesh(result.geometry,veil);glow.renderOrder=9;glow.raycast=()=>{};resources.push(veil);mesh.add(glow);}
      mesh.position.fromArray(placeOf(mesh.userData));mesh.rotation.set(...(part.rotation||[0,0,0]).map(THREE.MathUtils.degToRad));mesh.visible=!isolated||chosen;
      // A peça escolhida mantém as cores reais; nas montagens ela ganha contorno azul sobre as demais.
      {const edges=pieceOutline(mesh.geometry),outline=new THREE.LineBasicMaterial({color:chosen?0x087fff:0x4b5157,depthTest:!(chosen&&parts.length>1),transparent:chosen&&parts.length>1});resources.push(edges,outline);const outlineSegments=new THREE.LineSegments(edges,outline);if(chosen&&parts.length>1)outlineSegments.renderOrder=10;mesh.add(outlineSegments);}
      if(chosen&&doc.frameConfirmed)for(const op of [...doc.operations.filter(op=>op.type!=='profile'),...doc.annotations]){
        const x=Number.isFinite(op.x)?op.x:op.path?.[0]?.[0],y=Number.isFinite(op.y)?op.y:op.path?.[0]?.[1],point=technicalFacePoint(op.face,dimensions,x,y,-.03);
        if(!point?.every(Number.isFinite))continue;
        const geometry=new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...point)]),material=dotMaterial(doc.operations.some(p=>p.id===op.id)?0x087fff:0xf59e0b,6,!alone);
        const marker=new THREE.Points(geometry,material),validatedMark=doc.operations.some(p=>p.id===op.id),baseColor=validatedMark?TONE_COLORS[operationTone(op,true).tone]:TONE_COLORS.pending;material.color.set(baseColor);
        marker.renderOrder=3;marker.userData={operation:op,pieceId:part.piece.id};resources.push(geometry,material);mesh.add(marker);markerObjects.push(marker);
        const normal=technicalFaceFrame(op.face,dimensions)?.normal||[0,0,1];
        track(marker,mesh,normal,point);
        activeTargets.push({key:operationKey(op),mesh,point,normal,size:Math.max(op.diameter||op.width||12,12),set:on=>{material.color.set(on?TONE_COLORS.active:baseColor);material.size=on?11:6;}});
        if(Array.isArray(op.path)&&op.path.length>1){const points=op.path.map(p=>technicalFacePoint(op.face,dimensions,p[0],p[1],-.03)).filter(p=>p?.every(Number.isFinite));
          if(points.length>1){const path=new THREE.BufferGeometry().setFromPoints(points.map(p=>new THREE.Vector3(...p))),lineMaterial=new THREE.LineDashedMaterial({color:0xf59e0b,dashSize:Math.max(dimensions[0],dimensions[1])/100,gapSize:Math.max(dimensions[0],dimensions[1])/180,depthTest:true,depthWrite:false});const line=new THREE.Line(path,lineMaterial);line.computeLineDistances();line.renderOrder=2;resources.push(path,lineMaterial);mesh.add(line);track(line,mesh,null,null);}
        }
      }
      if(chosen){
        // Dinabox-style operation drawing at real size: validated operations (also carved) and
        // program operations still pending review (never carved). Simulações do texto só desenham a prévia.
        const patch=op=>({...op,...overridesRef.current[operationKey(op)]});
        const pending=doc.pendingOperations.map(patch).filter(op=>['A','B','X+','X-','Y+','Y-'].includes(op.face));
        const visible=[...doc.operations.filter(op=>op.type!=='profile').map(op=>[op,true]),...pending.map(op=>[op,false])];
        let drawn=0;
        const addVisual=(op,validated)=>{const visual=operationVisual(op,dimensions,resources,validated);if(!visual)return false;visual.traverse(child=>{child.userData.pieceId=part.piece.id;if(child.isMesh||child.isPoints)markerObjects.push(child);});mesh.add(visual);
          if(visual.userData.normal)track(visual,mesh,visual.userData.normal,visual.userData.centre);else track(visual,mesh,null,null);
          activeTargets.push({key:visual.userData.key,mesh,point:visual.userData.centre.toArray(),normal:visual.userData.normal||[0,0,1],size:visual.userData.size,set:on=>{visual.userData.halo.visible=on;}});return true;};
        for(const [op,validated] of visible)if(addVisual(op,validated))drawn++;
        if(pending.length&&drawn)sceneNotices.push(`${pending.length} usinagem(ns) dos programas em tamanho real, pendente(s) de conferência de face e referencial; a peça só é escavada após a validação.`);
        // Unknown diameters are screen-size centre markers, never invented bore sizes.
        // A validated correction suppresses only its linked raster mark, not the whole drawing.
        const linked = new Set(doc.operations.map(op => op.source?.annotation_id).filter(Boolean));
        const fromDrawing = (part.piece.drawing_reconstruction?.annotations || part.piece.drawing_holes?.holes || []).filter(op => !linked.has(op.id));
        let simulated=0;
        for (const op of fromDrawing) {
          const face = op.face || op.display_face || 'A', adjust = overridesRef.current[operationKey(op)];
          // Simulação por texto: com diâmetro informado a marca vira círculo em tamanho real (prévia, nunca escavada).
          if (adjust&&finite(adjust.diameter)&&op.type==='hole'&&finite(op.x)&&finite(op.y)&&addVisual({...op,...adjust,face:adjust.face||face,diameter:adjust.diameter},false)) {simulated++;continue;}
          const points = (op.path?.length ? op.path : [[op.x, op.y]]).map(([x,y]) => technicalFacePoint(face, dimensions, x, y, -.06));
          if (!points.every(p => p?.every(Number.isFinite))) continue;
          const geometry = new THREE.BufferGeometry().setFromPoints(points.map(p => new THREE.Vector3(...p)));
          const material = points.length === 1 ? dotMaterial(TONE_COLORS.pending, 8, !alone)
            : new THREE.LineDashedMaterial({ color: TONE_COLORS.pending, dashSize: Math.max(...dimensions) / 100, gapSize: Math.max(...dimensions) / 180, depthWrite: false });
          const marker = points.length === 1 ? new THREE.Points(geometry, material) : new THREE.Line(geometry, material);
          marker.computeLineDistances?.(); marker.userData = { operation: op, pieceId: part.piece.id }; marker.renderOrder = 6;
          resources.push(geometry, material); mesh.add(marker); markerObjects.push(marker);
          const normal = technicalFaceFrame(face, dimensions)?.normal || [0, 0, 1];
          if (points.length === 1) {
            track(marker, mesh, normal, new THREE.Vector3(...points[0]));
            activeTargets.push({ key: operationKey(op), mesh, point: points[0], normal, size: 12, set: on => { material.color.set(on ? TONE_COLORS.active : TONE_COLORS.pending); material.size = on ? 11 : 6; } });
          } else {track(marker, mesh, null, null);activeTargets.push({ key: operationKey(op), mesh, point: points[0], normal, size: 40, set: on => material.color.set(on ? TONE_COLORS.active : TONE_COLORS.pending) });}
        }
        if(!doc.edges.length&&part.piece.drawing_edges?.length)sceneNotices.push(`Fita de borda lida do desenho Promob (B1): ${part.piece.drawing_edges.map(side=>edgeName(side,standing)).join(', ')}.${result.geometry.groups.some(group=>group.materialIndex===faces.indexOf('curve'))?' A curva também leva fita, feita na marcenaria.':''} Os demais topos ficam na cor do miolo.`);
        if(fromDrawing.length)sceneNotices.push(`${fromDrawing.length} marca(s) do original. Localização visual ±${mm(part.piece.drawing_holes?.uncertainty_mm)} mm; face, diâmetro/largura e profundidade pendentes. Centros e trajetos não representam cavidades.`);
        if(simulated)sceneNotices.push(`${simulated} marca(s) com parâmetros simulados pelo texto: só prévia nesta tela, sem gravar e sem escavar a peça.`);
        if(parts.length===1||isolated){
          // Axes as in the drilling interface: X red (comprimento), Y green (largura), Z blue (espessura), at the face A origin.
          const axes=new THREE.AxesHelper(Math.max(...dimensions)*.1);axes.position.set(-dimensions[0]/2,-dimensions[1]/2,dimensions[2]/2);axes.renderOrder=6;axes.material.depthTest=false;resources.push(axes.geometry,axes.material);mesh.add(axes);track(axes,mesh,null,null);
        }
        chosenMesh=mesh;
        // Janela com palha, tecido ou vidro: o que preenche o vão, atrás do quadro.
        if(shapeRef.current?.infill)(result.geometry.userData.windowRects||[]).forEach(rect=>{const filling=buildInfill({...shapeRef.current.infill,rect},dimensions,resources,textures);fillings.push([filling,filling.position.z]);mesh.add(filling);});
        // Camadas do produto: só aparecem ao explodir, isolar ou desligar uma. A camada da própria etiqueta (self) é a peça já desenhada.
        if(layersAvailable&&selectedLayers){
          slabs=new THREE.Group();slabs.visible=false;
          selectedLayers.forEach((item,index)=>{
            if(item.self){slabMeshes[index]=mesh;return;}
            const slabGeometry=slabGeometryFor(item,dimensions),slabEdges=pieceOutline(slabGeometry),slabOutline=new THREE.LineBasicMaterial({color:0x4b5157});
            const glass=item.tone==='glass',coreMaterial=glass?new THREE.MeshStandardMaterial({color:0xa9c4cc,roughness:.12,metalness:0,transparent:true,opacity:.38,depthWrite:false}):item.tone==='core'?new THREE.MeshStandardMaterial({color:RAW_EDGE_COLOR,roughness:.92,metalness:0}):null;
            if(coreMaterial&&!glass)chosenMaterials.push({material:coreMaterial,transparent:false,opacity:1,depthWrite:true});
            const slab=new THREE.Mesh(slabGeometry,coreMaterial||[materials[4],materials[0]]);slab.add(new THREE.LineSegments(slabEdges,slabOutline));
            resources.push(slabGeometry,slabEdges,slabOutline,...(coreMaterial?[coreMaterial]:[]));slabs.add(slab);slabMeshes[index]=slab;
          });
          slabs.position.copy(mesh.position);slabs.rotation.copy(mesh.rotation);group.add(slabs);
        }
        // Cotas: linhas e rótulos no referencial da peça, desenhadas na face A.
        const layout=dimensionGeometry(dimensions),dimGeometry=new THREE.BufferGeometry().setFromPoints(layout.segments.flat().map(point=>new THREE.Vector3(...point))),dimMaterial=new THREE.LineBasicMaterial({color:0x64748b});
        dimsGroup=new THREE.Group();dimsGroup.add(new THREE.LineSegments(dimGeometry,dimMaterial));dimsGroup.position.copy(mesh.position);dimsGroup.rotation.copy(mesh.rotation);group.add(dimsGroup);dimsGroup.updateMatrixWorld(true);
        anchorDims=()=>{dimAnchors=layout.labels.map(point=>dimsGroup.localToWorld(new THREE.Vector3(...point)));};anchorDims();dimOffset=layout.offset;resources.push(dimGeometry,dimMaterial);
        if(alone){refsGroup=buildReferenceMarks(referencesRef.current,resources);refsGroup.position.copy(mesh.position);refsGroup.rotation.copy(mesh.rotation);group.add(refsGroup);refsGroup.updateMatrixWorld(true);
          refAnchors=referencesRef.current.map(item=>refsGroup.localToWorld(new THREE.Vector3(...item.anchor)));}
      }
      group.add(mesh);meshes.push(mesh);
    });
    setNotices([...new Set(sceneNotices)]);
    const applyView=()=>{
      // A vista explodida só move as peças: não refaz a cena nem a câmera a cada toque no controle.
      if(meshes.length>1&&!isolated){for(const mesh of meshes)mesh.position.fromArray(placeOf(mesh.userData));if(chosenMesh)for(const item of [dimsGroup,refsGroup])if(item){item.position.copy(chosenMesh.position);item.updateMatrixWorld(true);}anchorDims();}
      const view=viewRef.current,layered=Boolean(slabs)&&(view.explode>0||view.solo!==null||view.layerOff.length>0),self=slabMeshes.indexOf(chosenMesh);
      if(chosenMesh)chosenMesh.visible=view.panelOn&&(!layered||(self>=0&&(view.solo!==null?view.solo===self:!view.layerOff.includes(self))));
      if(slabs){slabs.visible=(layered||selectedLayers.some(item=>item.always))&&view.panelOn;const positions=shapeLayerPositions(selectedLayers,layerSpread(sceneInputs.current.selectedDocument.dimensions),view.explode/100);slabMeshes.forEach((slab,index)=>{if(index===self)return;slab.position.z=positions[index];slab.visible=view.solo!==null?view.solo===index:!view.layerOff.includes(index)&&(layered||Boolean(selectedLayers[index].always));});
        // A palha ou o vidro sai junto: para no meio do caminho entre a peça e a camada vizinha.
        const beside=positions.find((_,index)=>index!==self)||0;fillings.forEach(([filling,z])=>{filling.position.z=z+(beside/2-z)*view.explode/100;});}
      if(dimsGroup)dimsGroup.visible=view.dims&&view.panelOn;
      if(refsGroup)refsGroup.visible=view.refs&&view.panelOn;
      const see=Math.min(1-view.opacity/100,view.xray?.3:1);
      for(const item of chosenMaterials){const material=item.material;material.transparent=item.transparent||see<.999;material.opacity=Math.min(item.opacity,see);material.depthWrite=item.depthWrite&&see>=.999;material.needsUpdate=true;}
      for(const item of bandMaterials){item.material.color.set(view.band?item.band:RAW_EDGE_COLOR);}
      render();
    };
    function frame(focus){
      const chosen=meshes.find(mesh=>mesh.userData.pieceId===selectedId),faceView=Object.hasOwn(directions,effectiveProjection);
      const box=new THREE.Box3();for(const mesh of (focus||isolated||faceView)&&chosen?[chosen]:meshes){mesh.updateWorldMatrix(true,false);box.union(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld));}if(box.isEmpty())return;
      if(slabs)box.union(new THREE.Box3().setFromObject(slabs));
      const many=meshes.length>1&&!isolated&&!focus&&!faceView;
      if(!many&&viewRef.current.dims&&chosen&&dimOffset)box.expandByVector(new THREE.Vector3(dimOffset*1.3,dimOffset*1.3,dimOffset*.5));
      const size=box.getSize(new THREE.Vector3()),middle=box.getCenter(new THREE.Vector3()),aspect=host.clientWidth/Math.max(host.clientHeight,1),direction=new THREE.Vector3(...(directions[effectiveProjection]||(many&&(overview?[.38,.62,1]:[.62,.42,1]))||perspectiveDirection(standing,shapeRef.current?.cuts.some(cut=>cut.side==='B')))).normalize();
      const up=Math.abs(direction.dot(upright))>.95?new THREE.Vector3(0,0,-1):upright.clone();
      if(faceView&&chosen){const rotation=chosen.getWorldQuaternion(new THREE.Quaternion());direction.applyQuaternion(rotation);up.applyQuaternion(rotation);}
      const box2=host.getBoundingClientRect(),within=(name,side)=>{const bar=stage.current?.querySelector(name)?.getBoundingClientRect();return bar?.height?Math.max(0,side==='top'?bar.bottom-box2.top:box2.bottom-bar.top):0;},free=clearArea(box2.height,within('.pv-bars','top'),within('.pv-legend','bottom'));
      const right=new THREE.Vector3().crossVectors(up,direction).normalize(),realUp=new THREE.Vector3().crossVectors(direction,right).normalize();
      const halfWidth=(Math.abs(right.x)*size.x+Math.abs(right.y)*size.y+Math.abs(right.z)*size.z)/2,halfHeight=free.scale*(Math.abs(realUp.x)*size.x+Math.abs(realUp.y)*size.y+Math.abs(realUp.z)*size.z)/2,halfDepth=(Math.abs(direction.x)*size.x+Math.abs(direction.y)*size.y+Math.abs(direction.z)*size.z)/2;
      // Móvel, produto e ambiente: centraliza e aproxima pelos cantos de cada peça, para o conjunto encher a tela.
      const distance=many?framePoints(meshes,chosen,viewRef.current.dims&&dimOffset?dimOffset*1.3:0,{middle,direction,right,up:realUp,aspect,scale:free.scale}):fitDistance({halfWidth,halfHeight,halfDepth,aspect,fovDegrees:38,margin:FRAME_MARGIN});
      camera.up.copy(up);camera.position.copy(middle).addScaledVector(direction,distance);controls.target.copy(middle);controls.minDistance=.1;controls.maxDistance=distance*20;Object.assign(camera,clipPlanes(distance));
      if(camera.isOrthographicCamera){const extent=Math.max(halfHeight,halfWidth/aspect,1)*FRAME_MARGIN;camera.left=-extent*aspect;camera.right=extent*aspect;camera.top=extent;camera.bottom=-extent;camera.zoom=1;}else camera.aspect=aspect;
      camera.setViewOffset(host.clientWidth||1,host.clientHeight||1,0,-free.shift,host.clientWidth||1,host.clientHeight||1);
      camera.updateProjectionMatrix();controls.update();render();
    }
    // Ao escolher uma operação a câmera se aproxima dela (como no protótipo aprovado).
    const stepTween=now=>{tween=0;if(!tweenState||disposed)return;const k=Math.min(1,(now-tweenState.start)/tweenState.ms),e=ease(k);
      camera.position.lerpVectors(tweenState.from,tweenState.to,e);controls.target.lerpVectors(tweenState.fromTarget,tweenState.toTarget,e);
      if(camera.isOrthographicCamera){camera.zoom=tweenState.fromZoom+(tweenState.toZoom-tweenState.fromZoom)*e;camera.updateProjectionMatrix();}
      controls.update();render();if(k<1)tween=requestAnimationFrame(stepTween);else tweenState=null;};
    const focus=key=>{
      const item=activeTargets.find(target=>target.key===key&&target.mesh);if(!item)return;
      const world=item.mesh.localToWorld(new THREE.Vector3(...item.point)),normal=new THREE.Vector3(...item.normal).transformDirection(item.mesh.matrixWorld).normalize();
      const from=camera.position.clone(),fromTarget=controls.target.clone(),state={start:performance.now(),ms:450,from,fromTarget,toTarget:world,fromZoom:camera.zoom,toZoom:camera.zoom};
      if(camera.isOrthographicCamera){const base=(camera.top-camera.bottom)/2;state.to=from.clone().add(world.clone().sub(fromTarget));state.toZoom=Math.max(1,Math.min(80,base/Math.max(item.size*5,60)));}
      else{if(Math.abs(normal.dot(upright))>.95)camera.up.set(0,0,-1);else camera.up.copy(upright);state.to=world.clone().addScaledVector(normal,Math.max(170,item.size*9));}
      tweenState=state;if(!tween)tween=requestAnimationFrame(stepTween);
    };
    const resize=new ResizeObserver(()=>{renderer.setSize(host.clientWidth,host.clientHeight);frame(false);});resize.observe(host);
    const raycaster=new THREE.Raycaster(),point=new THREE.Vector2();let pointer;
    const down=event=>{pointer=[event.clientX,event.clientY];};
    const shown=object=>{for(let node=object;node;node=node.parent)if(!node.visible)return false;return true;};
    const markAt=event=>{
      const rect=renderer.domElement.getBoundingClientRect();point.set((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);raycaster.setFromCamera(point,camera);raycaster.params.Points.threshold=Math.max(...(selectedDocument?.dimensions||[100]))*.008;
      const hit=raycaster.intersectObjects(meshes.filter(mesh=>mesh.visible&&!mesh.userData.ghost),false)[0];
      const marker=raycaster.intersectObjects(markerObjects.filter(shown),false).find(candidate=>!hit||candidate.distance<=hit.distance+.05);
      return {hit,marker};
    };
    const pick=event=>{
      if(!pointer||Math.hypot(event.clientX-pointer[0],event.clientY-pointer[1])>6)return;
      const {hit,marker}=markAt(event);
      if(marker){const key=operationKey(marker.object.userData.operation);setActiveKey(key);operationSelection.current?.(marker.object.userData.operation);focus(key);return;}if(hit)selection.current?.(hit.object.userData.pieceId);
    };
    const hover=event=>{if(event.buttons)return;renderer.domElement.style.cursor=markAt(event).marker?'pointer':'grab';};
    const lost=event=>{event.preventDefault();setError('O 3D foi interrompido pelo aparelho. Volte a Detalhes e abra o 3D novamente.');};
    renderer.domElement.addEventListener('pointerdown',down);renderer.domElement.addEventListener('pointerup',pick);renderer.domElement.addEventListener('pointermove',hover);renderer.domElement.addEventListener('webglcontextlost',lost);document.addEventListener('visibilitychange',render);
    renderer.setSize(host.clientWidth,host.clientHeight);applyView();frame(false);
    const setActive=key=>{activeTargets.forEach(target=>target.set(target.key===key));render();};
    api.current={frame,focus,apply:applyView,setActive};setActive(activeRef.current);
    if(pendingFocus.current){const key=pendingFocus.current;pendingFocus.current=null;focus(key);}
    return()=>{disposed=true;api.current=null;if(tween)cancelAnimationFrame(tween);resize.disconnect();controls.removeEventListener('change',render);controls.dispose();renderer.domElement.removeEventListener('pointerdown',down);renderer.domElement.removeEventListener('pointerup',pick);renderer.domElement.removeEventListener('pointermove',hover);renderer.domElement.removeEventListener('webglcontextlost',lost);document.removeEventListener('visibilitychange',render);resources.forEach(resource=>resource.dispose());geometries.forEach(result=>result.geometry?.dispose());textures.forEach(texture=>texture.dispose());renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();};
    // A conclusão da leitura por OCR e as chaves de exibição não refazem a cena nem a câmera.
  },[sceneKey,selectedId,isolated,transparent,effectiveProjection,prepared,meshKey,layersAvailable,shapeKey,overrideKey,referenceKey,standing,overview]);
  useEffect(()=>{api.current?.setActive(activeKey);},[activeKey]);
  useEffect(()=>{api.current?.apply();},[show,opacityPct,explodePct,layerOff,solo,panelOn,separation,overview]);
  // Ao abrir ou fechar a vista explodida o enquadramento acompanha; ao arrastar o controle, não.
  const exploded=separation>0;useEffect(()=>{if(parts.length>1&&!isolated)api.current?.frame(false);},[exploded]);
  useEffect(()=>()=>cancelAnimationFrame(explodeAnimation.current),[]);
  const stacked=()=>Boolean(side.current&&stage.current&&side.current.offsetTop>=stage.current.offsetTop+stage.current.offsetHeight-4);
  // Linha da tabela e marca no 3D escolhem a mesma operação; a câmera se aproxima e, em tela estreita, a imagem volta para a tela.
  const chooseOperation=row=>{
    setActiveKey(row.key);operationSelection.current?.(row.op);
    // Numa vista de face (ortogonal) a câmera não gira: uma operação de outra face troca para a vista dessa face.
    const face=row.op.face||row.op.display_face;
    if(Object.hasOwn(directions,projection)&&face&&face!==projection&&Object.hasOwn(directions,face)){pendingFocus.current=row.key;setProjection(face);}
    else api.current?.focus(row.key);
    if(stacked())stage.current?.scrollIntoView?.({block:'nearest',behavior:'smooth'});
  };
  useEffect(()=>{side.current?.querySelector('tr[aria-selected="true"]')?.scrollIntoView?.({block:'nearest'});},[activeKey]);
  useEffect(()=>{const sync=()=>setFullscreen(document.fullscreenElement===shell.current);document.addEventListener('fullscreenchange',sync);return()=>document.removeEventListener('fullscreenchange',sync);},[]);
  const toggleFullscreen=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await shell.current?.requestFullscreen();}catch{setNotices(current=>[...new Set([...current,'Tela cheia indisponível neste aparelho.'])]);}};
  const toggle=key=>setShow(current=>({...current,[key]:!current[key]}));
  const explodeTo=target=>{cancelAnimationFrame(explodeAnimation.current);const from=explodePct,start=performance.now();
    const step=now=>{const k=Math.min(1,(now-start)/450);setExplodePct(Math.round(from+(target-from)*ease(k)));if(k<1)explodeAnimation.current=requestAnimationFrame(step);};explodeAnimation.current=requestAnimationFrame(step);};
  // Operações: programas conferidos, programas pendentes e marcas lidas do original, todas na mesma tabela.
  const rows=useMemo(()=>{
    if(!selectedDocument||!selectedPart)return [];
    const programs=[...selectedDocument.operations.filter(op=>op.type!=='profile').map(op=>({op,validated:true})),...selectedDocument.pendingOperations.map(op=>({op,validated:false}))];
    const linked=new Set(programs.map(item=>item.op.source?.annotation_id).filter(Boolean));
    const marks=(selectedPart.piece.drawing_reconstruction?.annotations||selectedPart.piece.drawing_holes?.holes||[]).filter(op=>!linked.has(op.id)).map(op=>({op,validated:false,mark:true}));
    let program=0,mark=0;
    return [...programs,...marks].map(item=>{
      const key=operationKey(item.op),patch=overrides[key],op=patch?{...item.op,...patch}:item.op,tone=item.validated?operationTone(op,true):{tone:'pending',label:'Pendente'};
      const known=op.through===true?'Passante':op.through===false?'Cego':null,library=item.validated&&isLibraryOperation(item.op),label=item.validated?library?`${tone.label} · biblioteca`:tone.label:known?`${known} · ${patch?'simulação':'prévia'}`:'Pendente';
      return {key,op,base:patch?{...item.op,...patch}:item.op,validated:item.validated,library,mark:item.mark,tone:tone.tone,label,simulated:Boolean(patch),number:item.mark?`M${++mark}`:`P${++program}`,
        tag:item.mark?markTag(op):op.type==='pocket'&&op.through===true?'Recorte':OP_LABEL[op.type]||op.type,face:op.face||op.display_face||'—',position:posText(op),size:finite(op.diameter)?mm(op.diameter):finite(op.width)?mm(op.width):'—',
        depth:op.through===true?'passa':mm(op.depth),pendingNames:(op.pending_parameters||[]).map(name=>PENDING_NAME[name]||name)};
    });
  },[selectedDocument,selectedPart?.piece.drawing_reconstruction,selectedPart?.piece.drawing_holes,overrides]);
  const activeRow=rows.find(row=>row.key===activeKey);
  const applyText=()=>{
    if(!text.trim()){setTextOut({kind:'empty'});return;}
    const {patches,summary,ignored,hit}=interpretMachiningText(text,rows.map(row=>({key:row.key,op:row.op})));
    if(!hit){setTextOut({kind:'miss',ignored});return;}
    setOverrides(current=>{const next={...current};for(const [key,patch] of Object.entries(patches))next[key]={...current[key],...patch};return next;});setTextOut({kind:'ok',summary,ignored});
  };
  const loading=prepared?.key!==meshKey||(!prepared?.results&&!prepared?.error);
  const dimensions=selectedDocument?.dimensions,bandColor=selectedDocument?.appearance.baseColor;
  const notes=[];
  for(const warning of selectedDocument?.warnings||[])notes.push([warning,true]);
  if(selectedDocument?.appearance.label)notes.push([selectedDocument.appearance.label,false]);
  if(selectedDocument?.appearance.edgeLabel)notes.push([selectedDocument.appearance.edgeLabel,false]);
  for(const notice of notices)notes.push([notice,true]);
  for(const note of selectedSource?.library?.notes||[])notes.push([note,true]);
  if(layersAvailable)notes.push(['Camadas ilustrativas, pela composição do PCP. Usinagens não são aplicadas nas camadas.',true]);
  const hasHoles=rows.some(row=>row.op.type==='hole');
  const dimensionTexts=dimensions?[mm(dimensions[0]),mm(dimensions[1]),mm(dimensions[2])].map(value=>`${value} mm`):[];
  return <div ref={shell} className="pv" data-piece-viewer>
    <div className="pv-main">
      <section ref={stage} data-stage aria-label="Câmera 3D" className="pv-view">
        <div ref={container} data-scene-host className="pv-canvas" />
        <div className="pv-dims" aria-hidden="true">{dimensionTexts.map((label,index)=><span key={index} ref={element=>{dimEls.current[index]=element;}} className="pv-dim">{label}</span>)}{(parts.length===1||isolated)&&references.map((item,index)=><span key={item.key} ref={element=>{refEls.current[index]=element;}} className={`pv-dim pv-ref ${item.tone}`}>{item.label}</span>)}</div>
        <div className="pv-bars">
        <div className="pv-vbar" role="toolbar" aria-label="Vistas">
          {sceneViews(standing).map(([value,label,name])=><button key={value} type="button" title={name} aria-label={value==='perspective'?name:undefined} aria-pressed={effectiveProjection===value} onClick={()=>setProjection(value)}>{label}</button>)}
        </div>
        <div className="pv-tools" role="toolbar" aria-label="Exibição">
          <button type="button" onClick={()=>{if(projection!=='perspective')setProjection('perspective');else api.current?.frame(false);}}>Ajustar</button>
          {layersAvailable&&<button type="button" aria-pressed={explodePct>=50} onClick={()=>explodeTo(explodePct>=50?0:100)}>Explodir</button>}
          <button type="button" aria-pressed={show.dims} onClick={()=>toggle('dims')}>Cotas</button>
          <button type="button" aria-pressed={show.marks} onClick={()=>toggle('marks')}>Marcas</button>
          {references.length>0&&<button type="button" aria-pressed={show.refs} onClick={()=>toggle('refs')}>Referências</button>}
          <button type="button" aria-pressed={show.band} onClick={()=>toggle('band')}>Fita</button>
          <button type="button" aria-pressed={show.xray} onClick={()=>toggle('xray')}>Raio-X</button>
          <button type="button" aria-pressed={fullscreen} onClick={toggleFullscreen}>{fullscreen?'Sair da tela cheia':'Tela cheia'}</button>
        </div>
        </div>
        <div className="pv-legend" aria-label="Legenda">
          <span><i style={{background:'var(--pv-through)'}}/>Passante</span><span><i style={{background:'var(--pv-blind)'}}/>Cego</span><span><i style={{background:'var(--pv-pending)'}}/>Pendente de conferência</span>
          {show.band&&bandColor&&<span><i style={{background:bandColor,border:'1px solid var(--pv-line)'}}/>Fita de borda</span>}
        </div>
        <div className="pv-hint">Arraste: girar · Roda: zoom · Botão direito: mover</div>
        {loading&&<p role="status" className="pv-msg">Preparando malha em segundo plano…</p>}
        {prepared?.error&&<p role="alert" className="pv-msg">{prepared.error}</p>}
        {error&&<p role="alert" className="pv-msg">{error}</p>}
      </section>
      <aside ref={side} className="pv-side" aria-label="Painel técnico da peça">
        {sidebarTop}
        <section>
          <h2>Camadas e exibição</h2>
          <div className="pv-layers">
            {layersAvailable?selectedLayers.map(({label,self},index)=><div key={label} className="pv-layer">
              <label><input type="checkbox" checked={!layerOff.includes(index)} onChange={event=>{const on=event.target.checked;setLayerOff(current=>on?current.filter(at=>at!==index):[...current,index]);}}/> {label}{self?' · esta etiqueta':''}</label>
              <button type="button" aria-pressed={solo===index} onClick={()=>setSolo(current=>current===index?null:index)}>Isolar</button>
            </div>):<div className="pv-layer"><label><input type="checkbox" checked={panelOn} onChange={event=>setPanelOn(event.target.checked)}/> Painel</label></div>}
          </div>
          {layersAvailable&&<div className="pv-range"><label htmlFor={`${ids}-explode`}>Explodir</label><input id={`${ids}-explode`} type="range" min="0" max="100" value={explodePct} onChange={event=>{cancelAnimationFrame(explodeAnimation.current);setExplodePct(Number(event.target.value));}}/><output>{explodePct}%</output></div>}
          <div className="pv-range"><label htmlFor={`${ids}-opacity`}>Transparência</label><input id={`${ids}-opacity`} type="range" min="0" max="85" value={opacityPct} onChange={event=>setOpacityPct(Number(event.target.value))}/><output>{opacityPct}%</output></div>
        </section>
        {hasHoles&&<section>
          <h2>Descrever a usinagem</h2>
          <label htmlFor={`${ids}-text`} className="pv-say">Escreva como no chão de fábrica. Entende passante, cego, diâmetro, profundidade, grandes e pequenos, esquerda e direita. É uma simulação: não grava nem escava a peça.</label>
          <textarea id={`${ids}-text`} value={text} onChange={event=>setText(event.target.value)} placeholder="Ex.: furos grandes passantes Ø8; furos pequenos cegos Ø5 prof 12"/>
          <div className="pv-row"><button className="pv-btn" type="button" onClick={applyText}>Aplicar texto</button><button className="pv-btn alt" type="button" onClick={()=>{setOverrides({});setTextOut({kind:'reset'});}}>Restaurar peça</button></div>
          <p className="pv-say" aria-live="polite">{textOut?.kind==='empty'?'Escreva a usinagem para aplicar.':textOut?.kind==='reset'?'Peça restaurada.':textOut?.kind==='miss'?<>Não entendi nenhuma operação. Tente: <b>furos grandes passantes Ø8</b>.{textOut.ignored?.length>0&&' Tamanho (grande/pequeno) exige diâmetros conhecidos.'}</>:textOut?.kind==='ok'?<><b>Simulado:</b> {textOut.summary.join(' · ')}. Continua pendente de conferência.{textOut.ignored?.length>0&&' Parte do texto usa tamanhos que ainda não existem na peça e foi ignorada.'}</>:''}</p>
        </section>}
        <section className="pv-wide">
          <h2>Operações</h2>
          {rows.length?<>
            <div className="pv-tab"><table><caption className="sr-only">Operações da peça · {rows.length}</caption><thead><tr><th>Nº</th><th>Tipo</th><th>Face</th><th>Posição</th><th>Ø</th><th>Prof.</th><th>Estado</th></tr></thead>
              <tbody>{rows.map((row,index)=><tr key={`${row.key}#${index}`} className="pv-op" tabIndex={0} aria-selected={row.key===activeKey} onClick={()=>chooseOperation(row)} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();chooseOperation(row);}}}>
                <td>{row.number}</td><td>{row.tag}</td><td>{row.face}</td><td>{row.position}</td><td>{row.size}</td><td>{row.depth}</td><td><span className={`pv-badge ${row.tone}`}>{row.label}</span></td></tr>)}</tbody></table></div>
            {activeRow?<div className="pv-edit">
              <div><span>Estado</span><output>{activeRow.label}</output></div>
              <div><span>{activeRow.op.type==='hole'||!finite(activeRow.op.width)?'Diâmetro (mm)':'Largura (mm)'}</span><output>{activeRow.size}</output></div>
              <div><span>Profundidade (mm)</span><output>{activeRow.depth}</output></div>
              <div><span>Face</span><output>{activeRow.face}</output></div>
              <p className="pv-say wide">{activeRow.library?`Valores da biblioteca da marcenaria (${activeRow.op.source.label})${activeRow.op.source.defaults?.length?`; padrão de referência: ${activeRow.op.source.defaults.join(', ')}`:''}. A peça foi escavada só nesta tela; confira na revisão técnica para gravar.`:activeRow.validated?'Valores conferidos na geometria; a peça foi escavada com eles.':`Valores ${activeRow.simulated?'simulados pelo texto':'de prévia'}${activeRow.pendingNames.length?` · pendente: ${activeRow.pendingNames.join(', ')}`:''}. A peça só é escavada depois da conferência.`}</p>
              {onReview&&(!activeRow.validated||activeRow.library)&&<div className="wide"><button type="button" className="pv-btn alt" onClick={onReview}>Conferir operações, material e veio</button></div>}
            </div>:<p className="pv-say">Toque numa linha ou numa marca na peça para selecionar e aproximar.</p>}
          </>:<p className="pv-say">{selectedPart?.piece?.drawing_holes?.reason||'Nenhuma usinagem cadastrada para esta peça.'} Para furação exata (diâmetro e profundidade), envie os programas da máquina na Biblioteca de referências.</p>}
        </section>
        {notes.length>0&&<section className="pv-wide">
          <h2>Origem e premissas</h2>
          <ul className="pv-notes">{notes.map(([note,todo])=><li key={note} className={todo?'todo':''} role={todo?'status':undefined}>{note}</li>)}</ul>
        </section>}
        <details className="pv-details pv-wide"><summary>O que muda em relação ao 3D anterior</summary><ul className="pv-notes" style={{marginTop:8}}>
          <li>Nada fica escondido: camadas, isolar, raio-X, explodir e vistas das faces e dos topos em um clique.</li>
          <li>Furo passante em vermelho, cego em azul e pendente de conferência em âmbar, sempre no tamanho real.</li>
          <li>Tabela e 3D se selecionam entre si, com aproximação automática.</li>
          <li>Painel ao lado da vista no computador e abaixo dela no celular.</li></ul></details>
      </aside>
    </div>
    {selectedPart?.piece?.drawing_vector&&<div className="pv-extra"><PieceDrawingComparison piece={selectedPart.piece} document={technicalByPiece?.[selectedPart.piece.id] || selectedPart.piece.technical} mesh={selectedMesh} onOperationSelect={onOperationSelect} /></div>}
  </div>;
}
