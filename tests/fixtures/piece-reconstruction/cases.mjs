// Measured synthetic drawings, independent rasterization at 2 pixels/mm.
const confirmed = { face: true, position: true, diameter: true, depth: true, through: true, path: true, width: true, end_style: true, section: true, profile: true, curves: true, roundover: true };
export const reference = operations => ({ schema_version: 1, state: 'validated', validation: { validated: true }, frame: { confirmed: true, units: 'mm', source: 'Fixture dimensional conhecida' }, operations });
const op = values => ({ ...values, source: 'Fixture dimensional conhecida', state: 'validated', confirmed });
const rectangle = [[0,0],[200,0],[200,120],[0,120]];
const rounded = [];
for (const [cx,cy,start] of [[180,20,-90],[180,100,0],[20,100,90],[20,20,180]]) for (let i=0;i<=20;i++) {const a=(start+i*90/20)*Math.PI/180;rounded.push([cx+20*Math.cos(a),cy+20*Math.sin(a)]);}
const capsule=[],slope=Math.atan2(55,130);
for(const [cx,cy,start] of [[160,85,slope-Math.PI/2],[30,30,slope+Math.PI/2]])for(let i=0;i<=32;i++){
 const a=start+i*Math.PI/32;capsule.push([cx+5*Math.cos(a),cy+5*Math.sin(a)]);
}
export const cases = [
 { name:'curva', dimensions:[200,120,18], outline:rounded, circles:[], lines:[], reference:reference([]) },
 { name:'em-l', dimensions:[200,120,18], outline:[[0,0],[200,0],[200,50],[80,50],[80,120],[0,120]], circles:[], lines:[], reference:reference([]) },
 { name:'rasgo-aberto', dimensions:[200,120,18], outline:rectangle, circles:[], lines:[[[0,76],[110,76]],[[0,84],[110,84]],[[110,76],[110,84]]],
   reference:reference([op({id:'rasgo-aberto',type:'slot',face:'A',path:[[0,80],[110,80]],width:8,end_style:'square',depth:18,through:true})]) },
 { name:'entalhe-perimetro', dimensions:[200,120,18], outline:[[0,0],[200,0],[200,120],[130,120],[130,75],[110,75],[110,120],[0,120]],circles:[],lines:[],reference:reference([])},
 { name:'vinco', dimensions:[200,120,18], outline:rectangle, circles:[], lines:[[[30,40],[160,40]]],
   reference:reference([op({id:'vinco',type:'slot',subtype:'crease',section:'v',face:'A',path:[[30,40],[160,40]],width:4,end_style:'square',depth:2,through:false})]) },
 { name:'rasgo-diagonal',dimensions:[200,120,18],outline:rectangle,circles:[],lines:[],profiles:[capsule],
   reference:reference([op({id:'rasgo-diagonal',type:'slot',face:'A',path:[[30,30],[160,85]],width:10,end_style:'round',depth:5,through:false})]) },
 { name:'rebaixo',dimensions:[200,120,18],outline:rectangle,circles:[],lines:[],profiles:[[[60,30],[120,30],[120,60],[60,60]]],
   reference:reference([op({id:'rebaixo',type:'pocket',face:'A',path:[[60,30],[120,30],[120,60],[60,60]],depth:4,through:false})]) },
 { name:'cego-passante', dimensions:[200,120,18], outline:rectangle, circles:[[40,50,4],[150,80,5]], lines:[],
   reference:reference([op({id:'cego',type:'hole',face:'A',x:40,y:50,diameter:8,depth:6,through:false}),op({id:'passante',type:'hole',face:'A',x:150,y:80,diameter:10,depth:18,through:true})]) },
 { name:'girada', dimensions:[200,120,18], outline:rectangle, circles:[[40,50,4],[150,80,5]], lines:[], rotated:true, reference:reference([]) },
 { name:'parecida-a', dimensions:[200,120,18], outline:rectangle, circles:[[40,50,4],[150,80,5]], lines:[], reference:reference([]) },
 { name:'parecida-b', dimensions:[200,120,18], outline:rectangle, circles:[[60,55,4],[150,90,5]], lines:[], reference:reference([]) },
];
export function rasterCase(item) {
 const scale=2,pad=35,width=item.dimensions[0]*scale+2*pad,height=item.dimensions[1]*scale+2*pad,mask=new Uint8Array(width*height);
 const toPixel=([x,y])=>[pad+x*scale,pad+(item.dimensions[1]-y)*scale];
 const line=(a,b)=>{const [x0,y0]=toPixel(a),[x1,y1]=toPixel(b),dx=x1-x0,dy=y1-y0;
  for(let y=Math.max(0,Math.floor(Math.min(y0,y1)-2));y<=Math.min(height-1,Math.ceil(Math.max(y0,y1)+2));y++) for(let x=Math.max(0,Math.floor(Math.min(x0,x1)-2));x<=Math.min(width-1,Math.ceil(Math.max(x0,x1)+2));x++){
   const t=Math.max(0,Math.min(1,((x-x0)*dx+(y-y0)*dy)/(dx*dx+dy*dy||1)));
   if(Math.hypot(x-x0-t*dx,y-y0-t*dy)<=1.5)mask[y*width+x]=1;
  }};
 item.outline.forEach((p,i)=>line(p,item.outline[(i+1)%item.outline.length]));item.lines.forEach(([a,b])=>line(a,b));
 for(const path of item.profiles||[])path.forEach((p,i)=>line(p,path[(i+1)%path.length]));
 for(const [cx,cy,r]of item.circles){const [px,py]=toPixel([cx,cy]);for(let y=Math.floor(py-r*scale-2);y<=py+r*scale+2;y++)for(let x=Math.floor(px-r*scale-2);x<=px+r*scale+2;x++)if(Math.abs(Math.hypot(x-px,y-py)-r*scale)<=1.5)mask[y*width+x]=1;}
 if(item.rotated){const rotated=new Uint8Array(mask.length);for(let y=0;y<height;y++)for(let x=0;x<width;x++)rotated[x*height+height-1-y]=mask[y*width+x];return {width:height,height:width,mask:rotated};}
 return {width,height,mask};
}
