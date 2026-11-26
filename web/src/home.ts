import { subscribeWorkstation } from './workstation-status';
let picoReady=false,picoMessage='等待工作站连接状态';
subscribeWorkstation(v=>{const p=v.status?.modules.find(m=>m.id==='pico');picoReady=v.status?.controller.fresh===true && p?.ready===true;picoMessage=v.kind==='available'?(p?.reason||'未提供头显状态'):'工作站状态不可用';});
/**
 * 总览驾驶舱（老师工作流入口：操作员工作台）。
 * 布局：左系统状态 + 中真机 URDF 三维视口 + 右 KPI + 底部四步工作流。
 * 数据：SYSTEM/SCENE/KPIS/FLOW 顶部配置对象（场景尺寸/电池建模/链路状态定稿后改配置即联动）。
 * P5 接入点：SYSTEM 状态灯改轮询伴生服务。
 * Rev: R2 · 2026-10-25
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mountBackdrop, mountSceneHorizon } from './backdrop';
import { mountNav, renderStatList } from './nav';
import { subscribeFeed, modeText, displayTime } from './viewer-feed';
import { mountWorkstationStatus } from './workstation-status';
import './workstation-status.css';
import { isState } from './station-state';
import type { StationState } from './station-state';
import { loadWorkcell } from './workcell';
import { PAGE_HREF } from './nav';
import './theme.css';
import './cockpit.css';

/* ===== 配置区（数据驱动预留） ===== */

// 场景配置（与 sim 场景实况同步：电池模组 2026-10-28 上场景，44cm 正前方）
const SCENE = [
  { name: '电池模型', value: '方形铝壳模组（220×190×180）' },
  { name: '工位距离', value: '基坐标原点→母线中心约418mm；→电池中心约520mm（场景水平距离）' },
  { name: '夹爪类型', value: '齿轮-齿条双指' },
  { name: '相机配置', value: '双相机 · 使用本地标定配置' },
];

// Software settings and controls, not claims of measured physical accuracy.
const KPIS = [
  { v: '6+1', u: 'DOF' }, { v: '10 px', u: '默认重投影筛选门限，非定位精度' },
  { v: 'B', u: '仅人工接管时请求停止失能；自动流程用 App/现场急停' }, { v: '只读', u: '实测力矩与设备状态，过期标注' },
];

// 四步工作流（对应导航①-④）：state = done | now | todo。
// 总览不属于任何步骤——默认全 todo（"下一步去哪"由当前任务卡与 CTA 按钮承担，bar 不冒充进度）；
// done/now 样式钩子保留，将来接真实进度（如桥接状态驱动）直接填值。
const FLOW = [
  { no: 1, key: 'workshop', title: '零件库', sub: 'STEP 01 · 导入电池零件', state: 'todo' },
  { no: 2, key: 'sim', title: '仿真规划', sub: 'STEP 02 · 路径与动作', state: 'todo' },
  { no: 3, key: 'teleop', title: '遥操作', sub: 'Unity 模式与状态 · 只读', state: 'todo' },
  { no: 4, key: 'live', title: '运行监控', sub: '历史回放 / 实时状态', state: 'todo' },
];

/* ===== 渲染（配置 → DOM） ===== */

mountBackdrop();
mountNav('home');
mountWorkstationStatus(document.getElementById('sys-card'));

document.getElementById('scene-list')!.innerHTML = SCENE.map((s) => `
  <li><b>${s.name}</b><span class="val">${s.value}</span></li>`).join('');

document.getElementById('kpi-list')!.innerHTML = KPIS.map((k) => `
  <div class="kpi"><b class="kpi-num">${k.v}</b><span>${k.u}</span></div>`).join('');


document.getElementById('flow-bar')!.innerHTML = FLOW.map((f) => `
  <a class="flow-step2 ${f.state}" href="${PAGE_HREF[f.key]}">
    <span class="step-no">${f.no}</span>
    <span class="fs-txt"><span>${f.title}</span><small>${f.sub}</small></span>
  </a>`).join('');

/* ===== 中央轻量三维视口 ===== */

const host = document.getElementById('cockpit-3d')!;
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
host.appendChild(renderer.domElement);

// Z-up（与 sim 视口一致）
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, 1, 0.01, 50);
camera.up.set(0, 0, 1);
camera.position.set(0.72, -0.92, 0.5);

const controls = new OrbitControls(camera, renderer.domElement);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
controls.target.set(0, 0, 0.24);
mountSceneHorizon(scene, camera, { distance: 1.5, width: 2.6, height: 0.9, glowZ: 0.06, dust: 90 });
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 0.4; controls.maxDistance = 2.8;
controls.enablePan = true; // 右键拖拽平移
controls.maxPolarAngle = Math.PI * 0.55; // 允许略低于地平线，但别钻到地下


// 灯光：环境 + 两盏方向光（工业视口常见的冷白打光）
scene.add(new THREE.AmbientLight(0xbfd4ff, 0.55));
const key = new THREE.DirectionalLight(0xffffff, 1.1); key.position.set(1.5, -2, 2.5); scene.add(key);
const rim = new THREE.DirectionalLight(0x4da3ff, 0.5); rim.position.set(-2, 1.5, 1); scene.add(rim);

// ===== 真机模型（官方 URDF + 原始全分辨率视觉网格，~21MB）=====
// 资产链：官方 reBot-DevArm/Rebot_Arm_description/DM 的 URDF + visual 分色网格
//   → 原样拷贝 web/public/models/visual/（用户 2026-10-25 决策：不减面，保真优先；
//     曾试减面 21MB→4.4MB 但视觉损失明显被否决）+ ReBot_Arm_DM_preview.urdf（路径重写）
// 首次加载 ~21MB：进度条 + 说明；浏览器缓存后秒开。URDF 原生 Z-up 与视口一致。
const MAT_FLOOR = new THREE.MeshStandardMaterial({ color: 0x0c1a30, roughness: 0.9, metalness: 0.1, transparent: true, opacity: 0.85 });
const floor = new THREE.Mesh(new THREE.CircleGeometry(0.85, 64), MAT_FLOOR);
floor.position.z = -0.001;
// 网格地面（大屏质感）；GridHelper 默认建在 XZ 平面（Y-up 惯例），Z-up 下需放平 90°
const grid = new THREE.GridHelper(1.7, 24, 0x1f4a78, 0x122a44);
grid.rotation.x = Math.PI / 2;
scene.add(floor, grid);

// ===== 真实电池模组（A11）：与 sim 场景同一套 STL 资产、同一位姿 =====
// 位姿对齐 MJCF battery_module：pos=(0.44,0,0.010)（44cm 正前方、底面贴地），
// quat=(w x y z)=(0,0,√2/2,√2/2) → THREE .set(x,y,z,w)。加载完成前不放行取景。
let batteryGroup: THREE.Group | null = null;
let batterySettled = false;
loadWorkcell()
  .then(({ group }) => {
    // Geometry contains the saved Unity transforms, including the busbar offset.
    batteryGroup = group;
    scene.add(group);
  })
  .catch((err) => console.error('电池模组加载失败（总览视口）', err))
  .finally(() => { batterySettled = true; }); // 无论成败都放行取景，不让电池问题卡死构图

type UrdfRobot = { joints: Record<string, { setJointValue(v: number): boolean }> } & THREE.Object3D;
let robot: UrdfRobot | null = null;
let robotMeshesReady = false;

// 加载覆盖层：说明 + 字节级进度条
const loadMask = document.createElement('div');
loadMask.style.cssText = 'position:absolute;inset:0;z-index:2;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:rgba(6,13,26,.55);backdrop-filter:blur(2px);transition:opacity .5s ease';
loadMask.innerHTML = `
  <div style="font-size:13px;letter-spacing:.1em;color:rgba(0,212,255,.9)">正在加载真机模型（reBot B601-DM）</div>
  <div style="width:min(280px,70%);height:4px;border-radius:2px;background:rgba(0,212,255,.12);overflow:hidden">
    <div id="cp-load-bar" style="width:0%;height:100%;border-radius:2px;background:linear-gradient(90deg,#2e8bff,#00d4ff);box-shadow:0 0 10px rgba(0,212,255,.6);transition:width .25s ease"></div>
  </div>
  <div id="cp-load-txt" style="font-size:11px;color:rgba(255,255,255,.45)">准备中…</div>
  <div style="font-size:10.5px;color:rgba(255,255,255,.30);max-width:300px;text-align:center;line-height:1.7">完整视觉模型约 21 MB，首次加载需 10~60 秒（取决于网络）；<br>加载一次后浏览器缓存，之后秒开</div>`;
host.appendChild(loadMask);
const barEl = loadMask.querySelector('#cp-load-bar') as HTMLElement;
const txtEl = loadMask.querySelector('#cp-load-txt') as HTMLElement;

void (async () => {
  const { default: URDFLoader } = await import('urdf-loader');
  try {
    // 传输压缩（审查杠杆 1）：构建时预压 .gz（21MB visual → ~6.5MB 传输）。
    // 优先 .gz + 原生解压；dev 服务器 / 旧部署没有 .gz → 回退原文件（与 sim.ts 同策略），
    // 否则 dev 模式总览页必然"模型加载失败"。
    const MODEL_BASE = `${import.meta.env.BASE_URL}models`;
    const gzBytes = async (relUrl: string): Promise<ArrayBuffer> => {
      try {
        const gz = await fetch(`${MODEL_BASE}/${relUrl}.gz`);
        if (gz.ok) {
          const stream = gz.body!.pipeThrough(new DecompressionStream('gzip'));
          return await new Response(stream).arrayBuffer();
        }
      } catch { /* 解压/网络失败回退原文件 */ }
      const r = await fetch(`${MODEL_BASE}/${relUrl}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${relUrl}`);
      return r.arrayBuffer();
    };
    const urdfRel = 'ReBot_Arm_DM_preview.urdf';
    const urdfText = new TextDecoder().decode(await gzBytes(urdfRel));

    const stlRefs = [...new Set([...urdfText.matchAll(/([\w./-]+\.stl)/g)].map((m) => m[1]))];
    const total = stlRefs.length;
    const blobMap = new Map<string, string>();
    let done = 0;
    await Promise.all(
      stlRefs.map(async (rel) => {
        const bytes = await gzBytes(rel);
        blobMap.set(rel, URL.createObjectURL(new Blob([bytes])));
        done += 1;
        const pct = total > 0 ? Math.round((done / total) * 100) : 0;
        barEl.style.width = `${pct}%`;
        txtEl.textContent = `网格 ${done}/${total} · ${pct}%`;
      }),
    );

    const mgr = new THREE.LoadingManager();
    mgr.onLoad = () => { robotMeshesReady = true; };
    mgr.setURLModifier((url: string) => {
      const rel = url.split('/models/')[1]?.split('?')[0];
      return (rel && blobMap.get(rel)) || url;
    });
    const loader = new URDFLoader(mgr);
    const r = await new Promise<UrdfRobot>((res, rej) => {
      loader.load(`${MODEL_BASE}/${urdfRel}`, (robot) => res(robot as unknown as UrdfRobot), undefined, rej);
    });
    robot = r;
    barEl.style.width = '100%';
    txtEl.textContent = '完成';
    loadMask.style.opacity = '0';
    window.setTimeout(() => loadMask.remove(), 550);
    scene.add(r);
    if (reduced) {
      // 静态展示姿态（与仿真零位一致的伸展）
      r.joints.joint1.setJointValue(0);
      r.joints.joint2.setJointValue(-1.0);
      r.joints.joint3.setJointValue(-0.9);
      r.joints.joint4.setJointValue(0.5);
      r.joints.joint5.setJointValue(0);
      r.joints.joint6.setJointValue(0);
    }
  } catch (e) {
    txtEl.textContent = '模型加载失败（检查网络后刷新）';
    txtEl.style.color = 'rgba(255,180,84,.9)';
    console.error(e);
  }
})();

function resize(): void {
  const w = host.clientWidth || 1, h = host.clientHeight || 1;
  // Keep CSS size in logical pixels; the backing buffer already includes DPR.
  // Without this, Windows scaling crops the canvas toward the bottom/right.
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
new ResizeObserver(resize).observe(host); // 滚动条出现压缩容器宽时 window resize 不触发（与 workshop 同款）
resize();

// Frame current measured joints and the battery; Z-up keeps the floor level.
// Refit once when the first hardware pose arrives, then preserve user navigation.
function doFit(r: UrdfRobot): void {
  const box = new THREE.Box3();
  // Frame the received pose, never an unrelated demonstration sweep.
  if (shownPose()?.joints_rad) box.setFromObject(r);
  // Include the static battery even while hardware feedback is unavailable.
  if (batteryGroup) {
    const bb = new THREE.Box3().setFromObject(batteryGroup);
    if (!bb.isEmpty()) box.union(bb);
  }
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3());
  const radius = size.length() * 0.5;
  if (!Number.isFinite(radius) || radius <= 0) return;
  const halfFov = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * Math.min(1, camera.aspect));
  const dist = Math.min(Math.max((radius / Math.sin(halfFov)) * 1.3, 0.85), controls.maxDistance);
  const AZ = THREE.MathUtils.degToRad(198);
  const EL = THREE.MathUtils.degToRad(35);
  const dir = new THREE.Vector3(Math.cos(EL) * Math.sin(AZ), -Math.cos(EL) * Math.cos(AZ), Math.sin(EL));
  const center = box.getCenter(new THREE.Vector3());
  controls.target.copy(center);
  camera.position.copy(center).addScaledVector(dir, dist);
  camera.up.set(0, 0, 1);
  camera.lookAt(controls.target);
  controls.update();

  const vbox = box.clone();
  // 地台跟随：移到臂身（展示姿态）中心正下方
  const cxy = vbox.getCenter(new THREE.Vector3());
  floor.position.set(cxy.x, cxy.y, -0.001);
  grid.position.set(cxy.x, cxy.y, 0);
}

let latestPose: StationState | null = null;
// 没有实时数据时的历史兜底（纯静态部署如 GitHub Pages 没有本地展示网关，latestPose 永远为空，
// 否则首页视口只剩电池）：取随站发布的回放记录里采集时间最新的一帧实测姿态——仍是记录数据而非演示动画，
// 界面注明采集时间与“非实时”。文件缺失或校验失败则保持隐藏（原行为）。
let historyPose: StationState | null = null;
const shownPose = (): StationState | null => latestPose ?? historyPose;
void fetch(`${import.meta.env.BASE_URL}replay/recordings.json`)
  .then(async (res): Promise<void> => {
    if (!res.ok) return;
    const data = (await res.json()) as { runs?: { frames?: unknown[] }[] };
    for (const f of (data.runs ?? []).flatMap((r) => r.frames ?? [])) {
      if (isState(f) && (!historyPose || f.timestamp_unix > historyPose.timestamp_unix)) historyPose = f;
    }
  })
  .catch(() => { /* 仅兜底：加载失败不影响其余功能 */ });
let fitted = false;
let fittedWithPose = false;      // 已按实时姿态取景
let fittedWithHistory = false;   // 已按历史记录姿态取景（实时数据首次到达后仍会再取景一次）
const countMeshes = (root: THREE.Object3D): number => {
  let n = 0;
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh && (o as THREE.Mesh).geometry?.attributes?.position) n++; });
  return n;
};
renderer.setAnimationLoop(() => {
  const pose = shownPose();
  if (robot && pose?.joints_rad) for (let i=0;i<6;i++) {
    const joint = robot.joints[`joint${i+1}`];
    if (joint) { (joint as {ignoreLimits?:boolean}).ignoreLimits = true; joint.setJointValue(pose.joints_rad[i]); }
  }
  if (robot) {

    // fit 必须等全部网格就位：loadAsync 在骨架建好时即 resolve，网格异步继续到，
    // 提前量包围盒会得到空盒（NDC 投影 NaN、相机飞走）——每帧检查，齐了执行一次。
    // batterySettled：电池取景包络也要参与 fit，等它就绪（或确认失败）再取景
    // 历史兜底姿态到达后取景一次；之后实时数据首次到达仍再取景一次（fittedWithPose），其后保持用户视角
    const history = !latestPose?.joints_rad && !!pose?.joints_rad;
    if ((!fitted || (!fittedWithHistory && history) || (!fittedWithPose && !!latestPose?.joints_rad)) && batterySettled && robotMeshesReady && countMeshes(robot) >= 30) {
      fitted = true;
      fittedWithHistory = fittedWithHistory || history;
      fittedWithPose = !!latestPose?.joints_rad;
      doFit(robot);
    }
  }
  if (robot) {
    robot.visible = !!pose?.joints_rad;
  }
  controls.update();
  renderer.render(scene, camera);
});

subscribeFeed(({envelope, status, error}) => {
  const state = envelope?.state;
  const live = status === 'fresh' && state?.stream === 'live';
  if (live && state) latestPose = state;
  const label = status === 'stale' ? '数据已中断' : live ? '实时只读展示' : state?.stream === 'test' ? '联调测试 · 非现场数据' : '等待 Unity 数据';
  renderStatList(document.getElementById('stat-list')!, [
    {name:'展示数据',lamp:live?'ok':'warn',state:label},
    {name:'数据来源',lamp:live?'ok':'warn',state:state ? state.source==='hardware'?'硬件反馈':'仿真反馈':'尚未收到'},
    {name:'自动 / 人工',lamp:live?'ok':'warn',state:state?modeText(state.mode.value)+(live?'':'（最后记录）'):'未记录'},
    {name:'PICO 连接状态',lamp:picoReady?'ok':'warn',state:picoMessage},
  ]);
  document.getElementById('task-name')!.textContent = label;
  document.getElementById('task-desc')!.textContent = state ? `${live?'':'最后记录：'}${state.activity}` : error || '等待 Unity 只读状态；历史回放仍可观看。';
  document.getElementById('home-update')!.textContent = `最后接收：${displayTime(envelope?.received_at_unix)} · 数据采集：${displayTime(state?.timestamp_unix)}`;
  const poseText = latestPose?.joints_rad ? 'J1–J6 实测姿态参考；夹爪几何未映射'
    : historyPose?.joints_rad ? `历史记录姿态（${displayTime(historyPose.timestamp_unix)} 实测）· 非实时；夹爪几何未映射`
    : '暂无实测姿态';
  document.getElementById('home-pose-status')!.textContent = `${label} · ${poseText}`;
  // 红色中断样式只用于“收到过数据后中断”；从未连上（waiting）用默认配色
  document.getElementById('home-pose-status')!.classList.toggle('is-stale', status === 'stale');
});
