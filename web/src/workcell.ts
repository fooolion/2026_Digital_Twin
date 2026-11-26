import * as THREE from 'three';

// Saved Unity geometry already transformed into the URDF/MuJoCo robot-base frame.
// This is a scene layout reference, not a live vision measurement.
export async function loadWorkcell(): Promise<{group: THREE.Group}> {
  const response=await fetch(`${import.meta.env.BASE_URL}models/unity-workcell.json`);
  if(!response.ok) throw new Error(`Unity workcell HTTP ${response.status}`);
  const data=await response.json() as {parts:{name:string;busbar:boolean;positions:number[]}[]};
  const group=new THREE.Group();
  for(const part of data.parts) {
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(part.positions,3));
    geometry.computeVertexNormals();
    const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color:part.busbar?0xffd76a:0x30383c,roughness:.45,metalness:.5}));
    mesh.name=part.name;group.add(mesh);
  }
  return {group};
}
