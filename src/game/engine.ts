import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { SITES, VENTS, ARCHES, SENTINELS, HALF, heightAt, iceAmount, canyonDist, calderaAmount } from "./world";
import { Terrain, Rocks, Collider } from "./terrain";
import { Sky } from "./sky";
import { makeRover, makeAstronaut, makeStarship, makeStarshipInterior, makeLandingPad, makeHabitat, makePod, makeRelayTower, makeWreckedSatellite, makeRockArch, makeParachuteWreck, makeCrystalSpire, makeGeyserVent, makeTrailMarker, makeDrone, makeCargoBot, makeSentinelBot, updateSuspension, mesh, Astronaut, RelayModel, DroneModel, CargoBotModel, SentinelModel, StarshipInterior, InteriorStation, ShipId, WHEEL_R } from "./models";
import { Particles, Tracks, DustDevils } from "./effects";
import { Audio3 } from "./audio";
import { clamp, lerp, smooth, rng } from "./noise";

export type Phase = "loading" | "menu" | "cutscene" | "playing" | "interior" | "paused" | "dead" | "launch" | "ending";
export interface Marker { name: string; x: number; z: number; kind: "goal" | "base" | "pod" | "find" }
export interface HudState {
  phase: Phase; progress: number;
  battery: number; capacity: number; integrity: number; dust: number; temp: number; speed: number;
  sol: number; clock: string; storm: number; charge: number; heading: number; odo: number; alt: number;
  stage: number; level: number; maxLevel: number; title: string; desc: string; dist: number | null;
  markers: (Marker & { bearing: number; dist: number })[];
  prompt: string; hold: number; radio: { from: string; text: string; id: number } | null;
  lyric: number; region: string; lights: boolean; cam: string; hibernating: boolean; countdown: number;
  cutscene: { title: string; subtitle: string; speaker: string; line: string } | null;
  way: { x: number; y: number; dist: number; on: boolean } | null;
  muted: boolean; high: boolean; deathReason: string; finds: number; totalFinds: number; crew: string;
  shipsLanded: number; botsRescued: number;
  nearShip: string | null;
  interior: { ship: string; role: string; station: string; fade: number } | null;
}

const CAMS = ["CHASE", "MASTCAM", "DRONE", "CINEMA"];
const DAY = 600;
const G = 3.72;
const START = { x: 0, z: 8, h: Math.PI };
const HAB = { x: -32, z: -24 };
const PAD = { x: SITES.starship.x, z: SITES.starship.z + 18 };

const LORE = [
  "Iron-nickel meteorite. It crossed the solar system to land right here.",
  "Hematite 'blueberries' – they only form where water once flowed.",
  "Jarosite vein. Acidic water lived in this rock, long ago.",
  "Glassy impact melt, still shining after a billion years.",
  "Ancient mud cracks. There was a shoreline here!",
  "Olivine crystals, green as a memory of Earth.",
  "A perfectly layered sandstone – a diary of ten thousand windy seasons.",
  "Gypsum streak. Another whisper of water.",
  "Black-box fragment from an early Mars orbiter, still faintly warm.",
  "Wind-carved ventifact stone shaped by a million Martian dust storms.",
  "Frozen CO2 clathrate shard sparkling beneath the frost.",
  "Silica-rich sinter crust — proof an ancient hot spring bubbled here!",
];

const gradeShader = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uHurt: { value: 0 }, uStorm: { value: 0 }, uMast: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime,uHurt,uStorm,uMast; varying vec2 vUv;
    void main(){
      vec2 d = vUv-0.5; float r2 = dot(d,d);
      vec2 off = d*r2*(0.006+uHurt*0.04+uMast*0.012);
      vec3 c = vec3(texture2D(tDiffuse,vUv-off).r, texture2D(tDiffuse,vUv).g, texture2D(tDiffuse,vUv+off).b);
      c = mix(c, c*c*(3.0-2.0*c), 0.28);
      float l = dot(c,vec3(.299,.587,.114));
      c = mix(vec3(l), c, 1.08 - uHurt*0.5);
      c *= 1.0 - r2*(0.55+uStorm*0.5+uMast*0.5);
      c = mix(c, vec3(0.5,0.05,0.0), uHurt*r2*0.9);
      float g = fract(sin(dot(vUv*vec2(1233.,917.)+fract(uTime),vec2(12.9898,78.233)))*43758.5453);
      c += (g-0.5)*(0.025+uStorm*0.05+uMast*0.02);
      gl_FragColor = vec4(c,1.0);
    }`,
};

interface Target { x: number; z: number; r: number; time: number; label: string; done: () => void; drill?: boolean }

export class Game {
  audio = new Audio3();
  touch = { x: 0, y: 0 };
  private keys = new Set<string>();
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(58, 1, 0.12, 9000);
  private composer!: EffectComposer;
  private renderPass!: RenderPass;
  private bloom!: UnrealBloomPass;
  private grade!: ShaderPass;
  private interiors = new Map<ShipId, StarshipInterior>();
  private activeShip: ShipId | null = null;
  private inPos = new THREE.Vector3(0, 0, 2.8);
  private inYaw = 0;
  private inPitch = 0;
  private inStation: InteriorStation | null = null;
  private inFade = 0;
  private nearShipId: ShipId | null = null;
  private terrain = new Terrain();
  private rocks!: Rocks;
  private sky = new Sky();
  private sun = new THREE.DirectionalLight(0xffe4c8, 3);
  private hemi = new THREE.HemisphereLight(0xd8a57c, 0x5a2a18, 0.9);
  private rover = makeRover();
  private ship = makeStarship("ARES HOPE");
  private ship2 = makeStarship("ARES II");
  private ship3 = makeStarship("ARES III");
  private flame2!: THREE.Group;
  private flame3!: THREE.Group;
  private ship2Landed = false;
  private ship3Landed = false;
  private pendingShip3 = false;
  private drone: DroneModel = makeDrone();
  private cargoBots: { model: CargoBotModel; homeX: number; homeZ: number; goalX: number; goalZ: number; wait: number }[] = [];
  private lostBots: { model: CargoBotModel; x: number; z: number; name: string; rescued: boolean }[] = [];
  private sentinels: { model: SentinelModel; cx: number; cz: number; r: number; speed: number; phase: number; x: number; z: number; stun: number }[] = [];
  private flyby!: THREE.Mesh;
  private flybyT = 18;
  private cutKind: "" | "intro" | "ship2" | "ship3" = "";
  private cutT = 0;
  private cutInfo: HudState["cutscene"] = null;
  private solarBonus = 1;
  private boostBonus = 1;
  private sentinelZapT = 0;
  private pip = makeRover(true);
  private dust = new Particles(2200);
  private fire = new Particles(900, true);
  private stormP!: THREE.Points;
  private tracks = new Tracks();
  private devils = new DustDevils();
  private colliders = new Map<string, Collider[]>();
  private crew: { a: Astronaut; name: string; home: THREE.Vector3; goal: THREE.Vector3; wait: number; t: number }[] = [];
  private okafor = makeAstronaut(0x2f8f4e);
  private samples: THREE.Group[] = [];
  private relays: { model: RelayModel; online: boolean; x: number; z: number; name: string }[] = [];
  private finds: { x: number; z: number; obj: THREE.Object3D; got: boolean }[] = [];
  private beacons: THREE.Mesh[] = [];
  private pulse!: THREE.Mesh;
  private pulseT = -1;
  private flame!: THREE.Group;
  private mapCanvas = document.createElement("canvas");
  private airTime = 0;
  private ventTimer = 0;
  private crashSmokeT = 0;
  private ventHissT = 0;
  private steamCol = new THREE.Color(0xd2e4ee);
  private smokeCol = new THREE.Color(0x524642);
  private sparkCol = new THREE.Color(3.2, 1.8, 0.5);
  private empCol = new THREE.Color(0.5, 2.2, 4.0);
  private _vPos = new THREE.Vector3();
  private _vVel = new THREE.Vector3();
  private _lightDir = new THREE.Vector3();
  private _right = new THREE.Vector3();
  private _wheelPos = new THREE.Vector3();
  private _sunDay = new THREE.Color(0xffe9d2);
  private _nightSky = new THREE.Color(0x56628c);
  private isSoftwareGl = false;
  private isMobile = false;
  private frameTimer = 0;

  private phase: Phase = "loading";
  private progress = 0;
  private pos = new THREE.Vector3(START.x, 0, START.z);
  private heading = START.h;
  private speed = 0;
  private vy = 0;
  private grounded = true;
  private pitch = 0;
  private roll = 0;
  private battery = 100;
  private capacity = 100;
  private integrity = 100;
  private dirt = 0;
  private time = 0.33;
  private sol = 1;
  private elapsed = 0;
  private odo = 0;
  private charge = 0;
  private storm = 0;
  private stormClock = 160;
  private stormDur = 0;
  private lights = false;
  private autoLit = false;
  private camMode = 0;
  private orbit = { yaw: 0, pitch: 0.28, dist: 10, drag: false, idle: 9 };
  private hibernating = false;
  private stage = 0;
  private sampled = [false, false, false];
  private ice = 0;
  private holdT = 0;
  private holdLock = false;
  private radioQ: { from: string; text: string }[] = [];
  private radio: HudState["radio"] = null;
  private radioT = 0;
  private radioId = 0;
  private lyric = -1;
  private region = "";
  private regionT = 0;
  private lastRegion = "";
  private countdown = 0;
  private launchT = 0;
  private departed = false;
  private warned = false;
  private deathReason = "";
  private prompt = "";
  private drilling = false;
  private hudT = 0;
  private raf = 0;
  private last = performance.now();
  private disposed = false;
  private high = true;
  private camPos = new THREE.Vector3();
  private off: (() => void)[] = [];

  constructor(private el: HTMLElement, private onHud: (s: HudState) => void) {
    this.isSoftwareGl = (() => {
      const gl = document.createElement("canvas").getContext("webgl2");
      if (!gl) return true;
      const ext = gl.getExtension("WEBGL_debug_renderer_info");
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();
    this.isMobile =
      window.matchMedia("(pointer: coarse)").matches ||
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    this.high = !this.isMobile && !this.isSoftwareGl;
    this.terrain.setMobile(this.isMobile);
    this.rocks = new Rocks(this.isMobile);
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" }));
    r.setPixelRatio(this.isSoftwareGl || (this.isMobile && !this.high) ? 1 : Math.min(devicePixelRatio, this.isMobile ? 1.1 : 1.25));
    r.shadowMap.enabled = this.high && !this.isSoftwareGl;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    el.appendChild(r.domElement);
    r.domElement.style.touchAction = "none";
    this.scene.fog = new THREE.FogExp2(0xd9a074, 0.00075);
    this.setupPost();
    this.buildScene();
    this.bind();
    this.resize();
    if (!this.isSoftwareGl) r.compile(this.scene, this.camera);
    this.load();
  }

  private async load() {
    await this.terrain.prebuild(this.pos.x, this.pos.z, (p) => {
      this.progress = p;
      this.emit();
    });
    if (this.disposed) return;
    this.buildMap();
    this.phase = "menu";
    this.pos.y = heightAt(this.pos.x, this.pos.z);
    this.emit();
    this.loop();
  }

  /* ------------------------------------------------ setup */
  private setupPost() {
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 0 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.28, 0.45, 1.35);
    this.bloom.enabled = !this.isSoftwareGl;
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(gradeShader);
    this.composer.addPass(this.grade);
  }

  private addCollider(x: number, z: number, r: number) {
    const k = `${Math.floor(x / 20)},${Math.floor(z / 20)}`;
    if (!this.colliders.has(k)) this.colliders.set(k, []);
    this.colliders.get(k)!.push({ x, z, r });
  }

  private place(o: THREE.Object3D, x: number, z: number, dy = 0) {
    o.position.set(x, heightAt(x, z) + dy, z);
    this.scene.add(o);
    return o;
  }

  private buildScene() {
    const s = this.scene;
    s.add(this.sky.mesh, this.sky.moons, this.sky.backdrop, this.terrain.group, this.rocks.group);
    s.add(this.hemi, this.sun, this.sun.target);
    this.sun.castShadow = this.high && !this.isSoftwareGl;
    this.sun.shadow.mapSize.set(this.isMobile ? 512 : 1024, this.isMobile ? 512 : 1024);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -55;
    sc.right = sc.top = 55;
    sc.near = 1;
    sc.far = 320;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.05;

    // environment for metal reflections
    const env = new THREE.Scene();
    const eg = new THREE.SphereGeometry(10, 32, 16);
    const cols: number[] = [];
    const p = eg.attributes.position;
    const top = new THREE.Color(0x9a7a70), hor = new THREE.Color(0xffd0a0), gnd = new THREE.Color(0x70301a), c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i) / 10;
      if (y > 0) c.copy(hor).lerp(top, Math.sqrt(y));
      else c.copy(hor).lerp(gnd, Math.min(1, -y * 4));
      cols.push(c.r, c.g, c.b);
    }
    eg.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
    env.add(new THREE.Mesh(eg, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
    const spot = new THREE.Mesh(new THREE.SphereGeometry(1), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 3, 2.6) }));
    spot.position.set(5, 6, 3);
    env.add(spot);
    const pm = new THREE.PMREMGenerator(this.renderer);
    s.environment = pm.fromScene(env, 0.02).texture;
    pm.dispose();

    s.add(this.rover.root, this.dust.points, this.fire.points, this.tracks.mesh);
    this.rover.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.frustumCulled = false;
    });
    for (const l of this.rocks.colliders) this.addCollider(l.x, l.z, l.r);

    // base
    this.place(this.ship.root, SITES.starship.x, SITES.starship.z);
    this.addCollider(SITES.starship.x, SITES.starship.z, 4.8);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.52;
      this.addCollider(SITES.starship.x + Math.cos(a) * 7.4, SITES.starship.z + Math.sin(a) * 7.4, 1);
    }
    this.place(makeLandingPad(), SITES.starship2.x, SITES.starship2.z);
    this.place(makeLandingPad(), SITES.starship3.x, SITES.starship3.z);
    this.place(makeHabitat(), HAB.x, HAB.z);
    for (const [x, z, rr] of [[0, 0, 6.5], [-13, 3, 4.9], [-4, -13, 5.5], [10, -11, 1.8], [10, -8, 1.6], [10, -14, 1.6], [-20, -9, 2.2], [6.5, 0, 1.6]])
      this.addCollider(HAB.x + x, HAB.z + z, rr);
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 3; j++) this.addCollider(HAB.x - 30 - j * 6.5, HAB.z + 4 + i * 4.2, 1.6);
    const habLight = new THREE.PointLight(0xffb870, 60, 40, 1.6);
    this.place(habLight, HAB.x + 9, HAB.z + 2, 4);

    // flames for Ares Hope, Ares II & Ares III
    const makeFlame = () => {
      const fg = new THREE.Group();
      const fm = (color: THREE.Color, r0: number, len: number) => {
        const m = new THREE.Mesh(
          new THREE.ConeGeometry(r0, len, 24, 1, true),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
        );
        m.rotation.x = Math.PI;
        m.position.y = -len / 2;
        fg.add(m);
      };
      fm(new THREE.Color(5, 2, 0.6), 3.6, 24);
      fm(new THREE.Color(5, 5, 8), 2, 11);
      const fl = new THREE.PointLight(0xff9a4a, 3000, 250, 1.6);
      fl.position.y = -6;
      fg.add(fl);
      fg.visible = false;
      return fg;
    };
    this.flame = makeFlame();
    this.ship.hull.add(this.flame);
    this.flame2 = makeFlame();
    this.ship2.hull.add(this.flame2);
    this.flame3 = makeFlame();
    this.ship3.hull.add(this.flame3);
    for (const sh of [this.ship.root, this.ship2.root, this.ship3.root]) {
      sh.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) o.frustumCulled = false;
      });
    }
    this.ship2.root.visible = false;
    this.ship3.root.visible = false;
    this.place(this.ship2.root, SITES.starship2.x, SITES.starship2.z, 340);
    this.place(this.ship3.root, SITES.starship3.x, SITES.starship3.z, 360);

    // companion scout drone Luma
    s.add(this.drone.root);
    this.drone.root.position.set(START.x + 3.2, heightAt(START.x, START.z) + 5.2, START.z - 2);

    // autonomous cargo bots rolling around Ares Base
    [[-18, -14, 0xd88824], [12, -26, 0x2c8fd8]].forEach(([bx, bz, col], i) => {
      const m = makeCargoBot(col, true);
      this.place(m.root, bx, bz);
      this.cargoBots.push({ model: m, homeX: bx, homeZ: bz, goalX: bx + (i ? 10 : -8), goalZ: bz + 8, wait: i * 1.5 });
    });

    // stranded field bots waiting to be rescued
    SITES.lostBots.forEach((b, i) => {
      const m = makeCargoBot([0xe06024, 0x28b89a, 0xd8b024][i % 3], false);
      this.place(m.root, b.x, b.z, -0.05);
      m.root.rotation.set(0.08, i * 1.8, -0.1);
      this.addCollider(b.x, b.z, 1.3);
      this.lostBots.push({ model: m, x: b.x, z: b.z, name: b.name, rescued: false });
    });

    // sentinel patrol drones around Geyser Caldera / Crash Basin
    SENTINELS.forEach((sp) => {
      const m = makeSentinelBot();
      const x = sp.cx + Math.cos(sp.phase) * sp.r;
      const z = sp.cz + Math.sin(sp.phase) * sp.r;
      this.place(m.root, x, z, 9.5);
      this.sentinels.push({ model: m, ...sp, x, z, stun: 0 });
    });

    // distant orbital ship flyby meteor/descent streak
    this.flyby = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 2.2, 65, 8, 1, true),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 2.2, 1.0), transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.flyby.visible = false;
    s.add(this.flyby);

    // supply pods
    for (const pd of SITES.pods) {
      this.place(makePod(), pd.x, pd.z);
      this.addCollider(pd.x, pd.z, 1.8);
    }

    // crew
    const names = ["Cmdr. Reyes", "Dr. Chen", "Eng. Novak"];
    [0xd8552a, 0x2a6fd8, 0xd8b02a].forEach((col, i) => {
      const a = makeAstronaut(col);
      const home = new THREE.Vector3([-12, -20, 17][i], 0, [-8, -6, -24][i]);
      this.place(a.root, home.x, home.z);
      this.crew.push({ a, name: names[i], home, goal: home.clone(), wait: i * 2, t: 0 });
    });
    this.place(this.okafor.root, SITES.okafor.x, SITES.okafor.z);
    this.sit(this.okafor);

    // PIP, the lost rover
    this.place(this.pip.root, SITES.pip.x, SITES.pip.z, -0.28);
    this.pip.root.rotation.set(0.07, 2.2, 0.13);
    updateSuspension(this.pip);
    this.addCollider(SITES.pip.x, SITES.pip.z, 1.8);
    const mound = mesh(new THREE.SphereGeometry(1.6, 20, 10), new THREE.MeshStandardMaterial({ color: 0xa04e28, roughness: 1 }), 0, 0, 0);
    mound.scale.set(1.3, 0.32, 0.8);
    this.place(mound, SITES.pip.x + 1.3, SITES.pip.z + 0.4);

    // science rocks
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x4a2a22, roughness: 0.8, flatShading: true });
    SITES.samples.forEach((p2, i) => {
      const g = new THREE.Group();
      const rock = mesh(new THREE.DodecahedronGeometry(1.3, 0), rockMat, 0, 0.6, 0, g);
      rock.scale.set(1.2, 0.8, 1);
      const cm = new THREE.MeshStandardMaterial({ color: 0x55ddee, emissive: [0x1fb8d8, 0x2ad87a, 0xb45ae8][i], emissiveIntensity: 1.6, roughness: 0.15, metalness: 0.4 });
      const r = rng(i + 4);
      for (let k = 0; k < 9; k++) {
        const cr = mesh(new THREE.ConeGeometry(0.12 + r() * 0.12, 0.5 + r() * 0.7, 6), cm, (r() - 0.5) * 2, 0.9 + r() * 0.5, (r() - 0.5) * 1.6, g);
        cr.rotation.set((r() - 0.5) * 0.9, 0, (r() - 0.5) * 0.9);
      }
      this.place(g, p2.x, p2.z);
      this.addCollider(p2.x, p2.z, 1.5);
      this.samples.push(g);
    });

    // relay towers
    for (const rl of SITES.relays) {
      const model = makeRelayTower();
      this.place(model.root, rl.x, rl.z);
      this.addCollider(rl.x, rl.z, 3.2);
      this.relays.push({ model, online: false, x: rl.x, z: rl.z, name: rl.name });
    }

    // crashed orbital satellite & debris in caldera
    const wreck = makeWreckedSatellite();
    this.place(wreck, SITES.crash.x, SITES.crash.z);
    this.addCollider(SITES.crash.x, SITES.crash.z, 3.8);

    // collapsed entry parachute & heat shield in the dune field
    const chute = makeParachuteWreck();
    this.place(chute, SITES.chute.x, SITES.chute.z);
    chute.rotation.y = 0.65;
    {
      const ca = Math.cos(0.65);
      const sa = Math.sin(0.65);
      this.addCollider(SITES.chute.x + (-5.5 * ca + 2.2 * sa), SITES.chute.z + (5.5 * sa + 2.2 * ca), 3.1);
    }

    // monumental natural sandstone arches (driveable underneath!)
    for (const a of ARCHES) {
      const arch = makeRockArch(a.span, a.height, a.seed);
      arch.position.set(a.x, heightAt(a.x, a.z), a.z);
      arch.rotation.y = a.yaw;
      s.add(arch);
      const half = a.span * 0.5;
      const cx = Math.cos(a.yaw) * half;
      const sx = -Math.sin(a.yaw) * half;
      this.addCollider(a.x + cx, a.z + sx, a.span * 0.14);
      this.addCollider(a.x - cx, a.z - sx, a.span * 0.14);
    }

    // active CO2 geyser vent mounds
    VENTS.forEach((v, i) => {
      const mound = makeGeyserVent(i + 19);
      this.place(mound, v.x, v.z, -0.35);
      this.addCollider(v.x, v.z, 2.5);
    });

    // crystal spires around Frost Crater and Echo Ridge overlook
    const spireColors: [number, number][] = [
      [0x7de8ff, 0x18a6d8],
      [0x80ffd2, 0x1cc888],
      [0xc79aff, 0x7b3fd8],
    ];
    const sr = rng(313);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + sr() * 0.2;
      const dist = 72 + sr() * 75;
      const sx = SITES.ice.x + Math.cos(a) * dist;
      const sz = SITES.ice.z + Math.sin(a) * dist;
      const [col, em] = spireColors[i % 2];
      const sp = makeCrystalSpire(col, em, 0.8 + sr() * 1.1, i + 50);
      this.place(sp, sx, sz);
      this.addCollider(sx, sz, 1.4);
    }
    const ridgeSpires = [[595, 195], [530, 130], [-470, -490], [285, -180], [-380, -110], [160, 440], [1050, -520]];
    ridgeSpires.forEach(([sx, sz], i) => {
      const [col, em] = spireColors[i % 3];
      const sp = makeCrystalSpire(col, em, 0.7 + (i % 3) * 0.35, i + 120);
      this.place(sp, sx, sz);
      this.addCollider(sx, sz, 1.3);
    });

    // reflective trail marker pylons along routes out from Ares Base
    const trail = (x0: number, z0: number, x1: number, z1: number, steps: number) => {
      for (let i = 1; i < steps; i++) {
        const t = i / steps;
        const tx = lerp(x0, x1, t) + Math.sin(t * Math.PI * 3) * 8;
        const tz = lerp(z0, z1, t) + Math.cos(t * Math.PI * 2) * 8;
        const side = i % 2 === 0 ? 1 : -1;
        this.place(makeTrailMarker(), tx + side * 4, tz);
      }
    };
    trail(0, 0, SITES.samples[0].x, SITES.samples[0].z, 5);
    trail(0, 0, SITES.samples[1].x, SITES.samples[1].z, 6);
    trail(0, 0, SITES.samples[2].x, SITES.samples[2].z, 7);
    trail(0, 0, SITES.relays[0].x, SITES.relays[0].z, 8);
    trail(SITES.relays[0].x, SITES.relays[0].z, SITES.pip.x, SITES.pip.z, 9);
    trail(0, 0, 260, 680, 9);

    // hidden discoveries (12 across the 16 km² world)
    const spots = [
      [-80, 220], [640, 80], [-520, -380], [-1000, 320],
      [380, -950], [1100, 660], [-300, 1150], [-1450, -700],
      [1130, -490], [395, 765], [-850, 290], [-980, -1180],
    ];
    const fmat = new THREE.MeshStandardMaterial({ color: 0x8a8f9a, roughness: 0.25, metalness: 0.95, emissive: 0x223844, flatShading: true });
    for (const [x, z] of spots) {
      const o = mesh(new THREE.IcosahedronGeometry(0.7, 0), fmat);
      o.scale.y = 0.75;
      this.place(o, x, z, 0.4);
      this.finds.push({ x, z, obj: o, got: false });
    }

    // goal beacons
    const bm = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: `varying float vY; void main(){ vY=uv.y; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `varying float vY; void main(){ gl_FragColor=vec4(0.3,1.0,0.85, pow(1.0-vY,2.0)*0.18); }`,
    });
    for (let i = 0; i < 3; i++) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 90, 16, 1, true), bm);
      s.add(b);
      this.beacons.push(b);
    }
    this.pulse = new THREE.Mesh(
      new THREE.RingGeometry(0.94, 1, 96),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 2, 1.8), transparent: true, side: THREE.DoubleSide, depthWrite: false, depthTest: false }),
    );
    this.pulse.rotation.x = -Math.PI / 2;
    this.pulse.visible = false;
    s.add(this.pulse);

    // storm particles
    const n = 1000;
    const sp = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) sp[i] = Math.random() * 60 - 30;
    const sg = new THREE.BufferGeometry();
    sg.setAttribute("position", new THREE.BufferAttribute(sp, 3));
    const dc = document.createElement("canvas");
    dc.width = dc.height = 32;
    const dx = dc.getContext("2d")!;
    dx.fillStyle = "#fff";
    dx.arc(16, 16, 14, 0, 7);
    dx.fill();
    this.stormP = new THREE.Points(sg, new THREE.PointsMaterial({ map: new THREE.CanvasTexture(dc), alphaTest: 0.05, color: 0xd29a6a, size: 0.1, transparent: true, opacity: 0, depthWrite: false }));
    this.stormP.frustumCulled = false;
    this.stormP.geometry.setDrawRange(0, this.isMobile ? 350 : 1000);
    s.add(this.stormP);

    // keep hero/metal/thin structures visible when crossing close without disabling world terrain & rock culling
    this.makeAlwaysVisible(s);
  }

  private makeAlwaysVisible(root: THREE.Object3D) {
    const walk = (o: THREE.Object3D) => {
      if (o === this.sky.mesh || o === this.sky.backdrop || o === this.terrain.group || o === this.rocks.group) return;
      const m = o as THREE.Mesh;
      if (m.isMesh || (o as THREE.InstancedMesh).isInstancedMesh) {
        m.frustumCulled = false;
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        for (const mat of mats) {
          if (!mat || mat.side === THREE.BackSide) continue;
          if (mat.side !== THREE.DoubleSide) {
            mat.side = THREE.DoubleSide;
            mat.needsUpdate = true;
          }
        }
      }
      for (const ch of o.children) walk(ch);
    };
    walk(root);
  }

  private sit(a: Astronaut) {
    a.legs.forEach((l) => (l.rotation.x = -1.4));
    a.arms.forEach((l) => (l.rotation.x = -0.4));
    if (a.root.parent !== this.rover.seat) a.root.position.y -= 0.55;
  }

  private bind() {
    const on = <K extends keyof WindowEventMap>(t: K, f: (e: WindowEventMap[K]) => void, o?: AddEventListenerOptions) => {
      window.addEventListener(t, f, o);
      this.off.push(() => window.removeEventListener(t, f));
    };
    on("keydown", (e) => {
      if (e.code.startsWith("Arrow") || e.code === "Space") e.preventDefault();
      if (!e.repeat) this.key(e.code, true);
    });
    on("keyup", (e) => this.key(e.code, false));
    on("blur", () => this.keys.clear());
    on("resize", () => this.resize());
    const cv = this.renderer.domElement;
    let px = 0, py = 0, id = -1;
    cv.addEventListener("pointerdown", (e) => {
      id = e.pointerId; px = e.clientX; py = e.clientY;
      this.orbit.drag = true;
      cv.setPointerCapture(id);
    });
    cv.addEventListener("pointermove", (e) => {
      if (!this.orbit.drag || e.pointerId !== id) return;
      if (this.phase === "interior") {
        this.inYaw -= (e.clientX - px) * 0.0055;
        this.inPitch = clamp(this.inPitch - (e.clientY - py) * 0.0045, -0.65, 0.72);
      } else {
        this.orbit.yaw -= (e.clientX - px) * 0.005;
        this.orbit.pitch = clamp(this.orbit.pitch + (e.clientY - py) * 0.004, -0.15, 1.35);
      }
      px = e.clientX; py = e.clientY;
      this.orbit.idle = 0;
    });
    const up = () => (this.orbit.drag = false);
    cv.addEventListener("pointerup", up);
    cv.addEventListener("pointercancel", up);
    cv.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.orbit.dist = clamp(this.orbit.dist * (1 + Math.sign(e.deltaY) * 0.1), 4.5, 45);
    }, { passive: false });
  }

  private usePost() {
    return this.high && !this.isSoftwareGl;
  }

  private resize() {
    const w = this.el.clientWidth || window.innerWidth;
    const h = this.el.clientHeight || window.innerHeight;
    const pr = this.isSoftwareGl || (this.isMobile && !this.high) ? 1 : Math.min(devicePixelRatio, this.isMobile ? 1.1 : 1.25);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h);
    if (this.usePost()) {
      this.composer.setPixelRatio(pr);
      this.composer.setSize(w, h);
    }
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dust.scale.value = this.fire.scale.value = (h * pr) / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.frameTimer);
    this.off.forEach((f) => f());
    this.audio.stopSong();
    this.audio.ctx?.close();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  /* ------------------------------------------------ public actions */
  key(code: string, down: boolean) {
    if (!down) {
      this.keys.delete(code);
      return;
    }
    this.keys.add(code);
    if (this.phase === "cutscene" && (code === "Space" || code === "Enter" || code === "Escape")) return this.skipCutscene();
    if (this.phase === "interior") {
      if (code === "Escape" || code === "KeyB") return this.exitShip();
      if (code === "KeyE") return this.interiorInteract();
      return;
    }
    if (this.phase === "paused" && (code === "Escape" || code === "KeyP")) return this.resume();
    if (this.phase !== "playing") return;
    if (code === "Escape" || code === "KeyP") this.pause();
    if (code === "KeyB" && this.nearShipId) return this.boardShip(this.nearShipId);
    if (code === "KeyC") {
      this.camMode = (this.camMode + 1) % CAMS.length;
      this.orbit.yaw = 0;
      this.audio.beep("click");
    }
    if (code === "KeyL") {
      this.lights = !this.lights;
      this.audio.beep("click");
    }
    if (code === "KeyH") this.toggleHibernate();
    if (code === "KeyF") this.scan();
    if (code === "KeyR") this.unstuck();
  }

  private shipDisplayName(id: ShipId) {
    return id === "hope" ? "Ares Hope" : id === "ares2" ? "Ares II" : "Ares III";
  }

  private findNearShip(): ShipId | null {
    const check = (site: { x: number; z: number }) => Math.hypot(this.pos.x - site.x, this.pos.z - (site.z + 15)) < 15.5;
    if (!this.departed && check(SITES.starship)) return "hope";
    if (this.ship2Landed && check(SITES.starship2)) return "ares2";
    if (this.ship3Landed && check(SITES.starship3)) return "ares3";
    return null;
  }

  boardShip(id?: ShipId) {
    const target = id ?? this.nearShipId;
    if (!target) return;
    if (!this.interiors.has(target)) {
      const built = makeStarshipInterior(target);
      built.scene.environment = this.scene.environment;
      built.scene.environmentIntensity = 0.85;
      this.makeAlwaysVisible(built.scene);
      this.interiors.set(target, built);
    }
    const cabin = this.interiors.get(target)!;
    this.activeShip = target;
    this.phase = "interior";
    this.speed = 0;
    this.hibernating = false;
    this.inPos.set(0, 0, 2.8);
    this.inYaw = 0;
    this.inPitch = -0.02;
    this.inStation = null;
    this.inFade = 1;
    this.renderPass.scene = cabin.scene;
    this.camera.fov = 66;
    this.camera.updateProjectionMatrix();
    this.audio.beep("ok");
    this.say(cabin.shipName, `Airlock sealed. Welcome aboard ${cabin.shipName}, Spark. Drag to look, WASD to move, E to interact, or B to exit.`);
    this.emit();
  }

  exitShip() {
    if (this.phase !== "interior" || !this.activeShip) return;
    const site = this.activeShip === "hope" ? SITES.starship : this.activeShip === "ares2" ? SITES.starship2 : SITES.starship3;
    const exited = this.shipDisplayName(this.activeShip);
    this.activeShip = null;
    this.inStation = null;
    this.phase = "playing";
    this.renderPass.scene = this.scene;
    this.inFade = 1;
    this.pos.set(site.x, heightAt(site.x, site.z + 17), site.z + 17);
    this.heading = 0;
    this.orbit.yaw = 0;
    this.orbit.pitch = 0.25;
    this.camera.fov = 58;
    this.camera.updateProjectionMatrix();
    this.audio.beep("click");
    this.say("Spark", `Stepping back onto Mars from ${exited}.`);
    this.emit();
  }

  interiorInteract() {
    if (this.phase !== "interior" || !this.activeShip || !this.inStation) return;
    const cabin = this.interiors.get(this.activeShip)!;
    const id = this.inStation.id;
    if (id === "exit") {
      this.exitShip();
      return;
    }
    if (id === "charge") {
      this.battery = this.capacity;
      this.integrity = 100;
      this.dirt = 0;
      this.audio.beep("ok");
      this.say(cabin.shipName, "Spark docked to ship power bus. Battery 100%, chassis repaired, solar panels cleaned.");
      return;
    }
    if (id === "console") {
      this.audio.beep("scan");
      if (this.activeShip === "hope") {
        this.say("Ares Hope Console", `Ice propellant: ${this.ice}/3 cores · Crew: ${this.crew.length} surface personnel · Fleet landed: ${1 + (this.ship2Landed ? 1 : 0) + (this.ship3Landed ? 1 : 0)}/3.`);
      } else if (this.activeShip === "ares2") {
        this.say("Ares II Console", `Field bots rescued: ${this.lostBots.filter((b) => b.rescued).length}/3 · Solar grid bonus: ${Math.round((this.solarBonus - 1) * 100)}%.`);
      } else {
        this.say("Ares III Console", `Thruster cell boost: +${Math.round((this.boostBonus - 1) * 100)}% · Discoveries catalogued: ${this.finds.filter((f) => f.got).length}/${this.finds.length}.`);
      }
      return;
    }
    if (id === "holo") {
      this.audio.beep("chirp");
      const obj = this.objective();
      const first = obj.targets[0];
      if (first) {
        const d = Math.round(Math.hypot(first.x - this.pos.x, first.z - this.pos.z));
        this.say("Orbital Map", `Current mission — Level ${Math.min(12, this.stage + 1)}/12: ${obj.title}. Target ${first.name} is ${d} m away.`);
      } else {
        this.say("Orbital Map", "All primary missions complete. Mars is yours to explore!");
      }
    }
  }

  start() {
    this.audio.init();
    this.audio.beep("chirp");
    this.camMode = 0;
    this.orbit.yaw = 0;
    this.orbit.pitch = 0.22;
    this.startCutscene("intro");
  }

  startCutscene(kind: "intro" | "ship2" | "ship3") {
    this.cutKind = kind;
    this.cutT = 0;
    this.speed = 0;
    this.phase = "cutscene";
    this.hibernating = false;
    if (kind === "intro") {
      this.cutInfo = {
        title: "Sol 1 · Ares Base",
        subtitle: "Operation Red Horizon",
        speaker: "Cmdr. Reyes",
        line: "Spark, you're our eyes and wheels out there. Two fleet Starships are inbound — prepare the valley for touchdown.",
      };
    } else if (kind === "ship2") {
      this.ship2.root.visible = true;
      this.ship2.hull.position.y = 5;
      this.ship2.root.position.y = heightAt(SITES.starship2.x, SITES.starship2.z) + 340;
      this.flame2.visible = true;
      this.audio.beep("alert");
      this.cutInfo = {
        title: "Starship Incoming · Ares II",
        subtitle: "Cargo fleet descending on Ares Base",
        speaker: "Eng. Novak",
        line: "Relays locked! I see Ares II braking through the upper dust layer — brace for retro-burn!",
      };
    } else if (kind === "ship3") {
      this.ship3.root.visible = true;
      this.ship3.hull.position.y = 5;
      this.ship3.root.position.y = heightAt(SITES.starship3.x, SITES.starship3.z) + 360;
      this.flame3.visible = true;
      this.audio.beep("alert");
      this.cutInfo = {
        title: "Starship Incoming · Ares III",
        subtitle: "Rescue fleet arriving from Mars orbit",
        speaker: "Cmdr. Reyes",
        line: "Ares III is dropping in east of base! Two more Starships on deck — we're building a home here, Spark.",
      };
    }
    this.emit();
  }

  skipCutscene() {
    if (this.phase !== "cutscene") return;
    const k = this.cutKind;
    this.cutKind = "";
    this.cutInfo = null;
    this.phase = "playing";
    this.camMode = 0;
    this.orbit.yaw = 0;
    this.orbit.pitch = 0.22;
    this.audio.beep("click");
    if (k === "intro") {
      this.say("Cmdr. Reyes", "First job: scan three crystal outcrops. Luma the scout drone will fly overhead. Hold E when you're close.");
    } else if (k === "ship2") {
      this.finishShipLanding(2);
      this.stage = 3;
      this.say("Dr. Chen", "Ares II touched down! Its field bots got scattered in the storm — rescue Bolt-7, Kip-4 and Milo-9 for a solar boost.");
    } else if (k === "ship3") {
      this.finishShipLanding(3);
      this.boostBonus = 1.28;
      this.stage = 7;
      this.say("Eng. Novak", "Ares III delivered upgraded thruster cells — Spark's boost is 28% faster! Now hurry — Dr. Okafor's beacon is live in Valles Spark!");
    }
    this.emit();
  }

  private finishShipLanding(num: 2 | 3) {
    if (num === 2 && !this.ship2Landed) {
      this.ship2Landed = true;
      this.ship2.root.visible = true;
      this.ship2.root.position.y = heightAt(SITES.starship2.x, SITES.starship2.z);
      this.flame2.visible = false;
      this.addCollider(SITES.starship2.x, SITES.starship2.z, 5.2);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.52;
        this.addCollider(SITES.starship2.x + Math.cos(a) * 7.4, SITES.starship2.z + Math.sin(a) * 7.4, 1);
      }
      this.cargoBots.push({
        model: makeCargoBot(0x38d89a, true),
        homeX: SITES.starship2.x + 12,
        homeZ: SITES.starship2.z + 8,
        goalX: SITES.starship2.x + 18,
        goalZ: SITES.starship2.z + 18,
        wait: 0.5,
      });
      const added = this.cargoBots[this.cargoBots.length - 1];
      this.place(added.model.root, added.homeX, added.homeZ);
    }
    if (num === 3 && !this.ship3Landed) {
      this.ship3Landed = true;
      this.ship3.root.visible = true;
      this.ship3.root.position.y = heightAt(SITES.starship3.x, SITES.starship3.z);
      this.flame3.visible = false;
      this.addCollider(SITES.starship3.x, SITES.starship3.z, 5.2);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.52;
        this.addCollider(SITES.starship3.x + Math.cos(a) * 7.4, SITES.starship3.z + Math.sin(a) * 7.4, 1);
      }
      this.cargoBots.push({
        model: makeCargoBot(0xd8488a, true),
        homeX: SITES.starship3.x - 14,
        homeZ: SITES.starship3.z + 8,
        goalX: SITES.starship3.x - 20,
        goalZ: SITES.starship3.z - 6,
        wait: 0.5,
      });
      const added = this.cargoBots[this.cargoBots.length - 1];
      this.place(added.model.root, added.homeX, added.homeZ);
    }
  }

  pause() {
    this.phase = "paused";
    this.audio.ctx?.suspend();
    window.speechSynthesis?.pause();
    this.emit();
  }
  resume() {
    this.phase = "playing";
    this.audio.ctx?.resume();
    window.speechSynthesis?.resume();
    this.last = performance.now();
  }
  toggleMute() {
    this.audio.setMuted(!this.audio.muted);
    this.emit();
  }
  toggleQuality() {
    this.high = !this.high;
    const shadows = this.high && !this.isSoftwareGl;
    this.bloom.enabled = shadows;
    this.renderer.shadowMap.enabled = shadows;
    this.sun.castShadow = shadows;
    this.terrain.setQuality(this.high);
    const sz = this.isMobile ? 512 : this.high ? 1024 : 512;
    this.sun.shadow.mapSize.setScalar(sz);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    this.resize();
    this.emit();
  }

  playRhyme() {
    this.audio.init();
    this.lyric = -1;
    this.audio.sing((i) => {
      this.lyric = i;
      this.emit();
    });
  }

  respawn() {
    const spots = [{ x: START.x, z: START.z }, ...SITES.pods.map((p) => ({ x: p.x + 5, z: p.z }))];
    spots.sort((a, b) => Math.hypot(a.x - this.pos.x, a.z - this.pos.z) - Math.hypot(b.x - this.pos.x, b.z - this.pos.z));
    this.pos.set(spots[0].x, heightAt(spots[0].x, spots[0].z), spots[0].z);
    this.battery = this.capacity * 0.7;
    this.integrity = 75;
    this.dirt = 0;
    this.speed = this.vy = 0;
    this.warned = false;
    this.storm = this.stormDur = 0;
    this.stormClock = 200;
    this.audio.stopSong();
    this.lyric = -1;
    this.tracks.lift();
    this.phase = "playing";
    this.say("Dr. Chen", "Spark? SPARK! You're back. We heard you… we heard every note.");
  }

  continueExploring() {
    this.audio.stopSong();
    this.lyric = -1;
    this.phase = "playing";
    this.camMode = 0;
    this.say("Cmdr. Reyes (orbit)", "We can still hear you, Spark. Keep exploring. We'll come back for you — that's a promise.");
  }

  private toggleHibernate() {
    if (!this.hibernating && Math.abs(this.speed) > 1) {
      this.say("Spark", "I need to stop before I can sleep.");
      return;
    }
    this.hibernating = !this.hibernating;
    this.audio.beep("click");
  }

  private unstuck() {
    this.speed = 0;
    this.pos.x -= Math.sin(this.heading) * 4;
    this.pos.z -= Math.cos(this.heading) * 4;
    this.pos.y = heightAt(this.pos.x, this.pos.z) + 1;
    this.battery = Math.max(1, this.battery - 3);
    this.tracks.lift();
  }

  private scan() {
    if (this.pulseT >= 0 || this.battery < 2) return;
    this.battery -= 1.5;
    this.pulseT = 0;
    this.audio.beep("scan");
    // EMP-stun nearby Sentinel patrol drones!
    let stunned = 0;
    for (const s of this.sentinels) {
      if (Math.hypot(s.x - this.pos.x, s.z - this.pos.z) < 62) {
        s.stun = 7.5;
        stunned++;
        for (let k = 0; k < 14; k++) {
          this._vPos.set(s.x, heightAt(s.x, s.z) + 8.5, s.z);
          this._vVel.set((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 7, (Math.random() - 0.5) * 9);
          this.fire.emit(this._vPos, this._vVel, this.empCol, 0.7, 0.9, 0.65, 0.8, 3);
        }
      }
    }
    if (stunned > 0) {
      this.say("Spark", `EMP pulse hit ${stunned} sentinel drone${stunned > 1 ? "s" : ""}! Safe to pass for 7 seconds.`);
      return;
    }
    const un = this.finds.filter((f) => !f.got);
    if (un.length) {
      const near = un.reduce((a, b) => (Math.hypot(a.x - this.pos.x, a.z - this.pos.z) < Math.hypot(b.x - this.pos.x, b.z - this.pos.z) ? a : b));
      const d = Math.hypot(near.x - this.pos.x, near.z - this.pos.z);
      const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
      const b = (Math.atan2(near.x - this.pos.x, -(near.z - this.pos.z)) + Math.PI * 2) % (Math.PI * 2);
      this.say("Spark", `Scan complete. Unknown object ${Math.round(d)} metres ${dirs[Math.round(b / (Math.PI / 4)) % 8]}.`);
    }
  }

  private say(from: string, text: string) {
    this.radioQ.push({ from, text });
  }

  /* ------------------------------------------------ missions */
  private objective(): { title: string; desc: string; targets: { x: number; z: number; name: string }[] } {
    const t = (name: string, p: { x: number; z: number }) => ({ name, x: p.x, z: p.z });
    switch (this.stage) {
      case 0: return { title: "Crystal Hunt", desc: `Scan the crystal outcrops (${this.sampled.filter(Boolean).length}/3)`, targets: SITES.samples.map((p, i) => ({ p, i })).filter((o) => !this.sampled[o.i]).map((o) => t("Sample " + (o.i + 1), o.p)) };
      case 1: return { title: "Relay Network", desc: `Power on the comms relays (${this.relays.filter((r) => r.online).length}/3)`, targets: this.relays.filter((r) => !r.online).map((r) => t(r.name, r)) };
      case 2: return { title: "Fleet Arrival: Ares II", desc: "Incoming Starship descending to Ares Base!", targets: [t("Ares II pad", SITES.starship2)] };
      case 3: return { title: "Rescue the Lost Bots", desc: `Reboot stranded field robots (${this.lostBots.filter((b) => b.rescued).length}/3)`, targets: this.lostBots.filter((b) => !b.rescued).map((b) => t(b.name, b)) };
      case 4: return { title: "The Black Box", desc: "Scan the crashed probe (NE). Use F to EMP-stun sentinel drones!", targets: [t("Crashed probe", SITES.crash)] };
      case 5: return { title: "The Old Friend", desc: "An old rover's signal is fading in the west. Find it.", targets: [t("Weak signal", SITES.pip)] };
      case 6: return { title: "Fleet Arrival: Ares III", desc: "Ares III is descending east of Ares Base!", targets: [t("Ares III pad", SITES.starship3)] };
      case 7: return { title: "Missing in the Canyon", desc: "Rescue Dr. Okafor in Valles Spark under the rock arches.", targets: [t("Okafor", SITES.okafor)] };
      case 8: return { title: "Bring Her Home", desc: "Carry Dr. Okafor back to Ares Base.", targets: [t("Ares Base", SITES.base)] };
      case 9: return { title: "Ice for the Ride Home", desc: `Drill ice in Frost Crater for fuel (${this.ice}/3)`, targets: [t("Frost Crater", SITES.ice)] };
      case 10: return { title: "Fuel the Starship", desc: "Deliver the ice to the foot of the Starship ramp.", targets: [t("Starship ramp", PAD)] };
      case 11: return { title: "Launch Day", desc: "Start the launch sequence at the ramp.", targets: [t("Launch console", PAD)] };
      default: return { title: "Free Roam", desc: `Discover the secrets of Mars (${this.finds.filter((f) => f.got).length}/${this.finds.length})`, targets: this.finds.filter((f) => !f.got).slice(0, 3).map((f) => t("Unknown", f)) };
    }
  }

  private interaction(): Target | null {
    const near = (x: number, z: number, r: number) => Math.hypot(this.pos.x - x, this.pos.z - z) < r;
    if (this.stage === 0)
      for (let i = 0; i < 3; i++) {
        const p = SITES.samples[i];
        if (!this.sampled[i] && near(p.x, p.z, 7))
          return { ...p, r: 7, time: 3, label: "Scan crystal outcrop", done: () => {
            this.sampled[i] = true;
            const n = this.sampled.filter(Boolean).length;
            this.battery = Math.min(this.capacity, this.battery + 15);
            this.say("Dr. Chen", ["Beautiful! These crystals formed in warm water.", "Organic carbon! Spark, this is history.", "Three for three. That's proof Mars was alive once."][n - 1]);
            if (n === 3) {
              this.stage = 1;
              this.say("Eng. Novak", "Our long-range relays went dark after the last dust storm. Bring all three back online — they'll double as charging stations.");
            }
          } };
      }
    if (this.stage === 1)
      for (const rl of this.relays) {
        if (!rl.online && near(rl.x, rl.z, 9.5))
          return { x: rl.x, z: rl.z, r: 9.5, time: 2.5, label: `Activate ${rl.name}`, done: () => {
            rl.online = true;
            rl.model.lamp.emissive.setHex(0x28ffb8);
            rl.model.ring.emissive.setHex(0x28ffb8);
            this.battery = Math.min(this.capacity, this.battery + 20);
            this.pulseT = 0;
            this.audio.beep("scan");
            const count = this.relays.filter((r) => r.online).length;
            this.say("Eng. Novak", [
              `${rl.name} is online! Dish locked — two more to go.`,
              `${rl.name} online! Signal clarity is jumping across the valley.`,
              "Full relay network online! Wait… Ares II is entering Mars atmosphere right now!",
            ][count - 1]);
            if (count === 3) {
              this.stage = 2;
              this.startCutscene("ship2");
            }
          } };
      }
    if (this.stage === 3)
      for (const b of this.lostBots) {
        if (!b.rescued && near(b.x, b.z, 7.5))
          return { x: b.x, z: b.z, r: 7.5, time: 2.2, label: `Reboot ${b.name}`, done: () => {
            b.rescued = true;
            b.model.lamp.emissive.setHex(0x35ffcf);
            b.model.eye.emissive.setHex(0x35ffcf);
            b.model.root.rotation.set(0, b.model.root.rotation.y, 0);
            this.battery = Math.min(this.capacity, this.battery + 22);
            this.audio.beep("chirp");
            const n = this.lostBots.filter((x) => x.rescued).length;
            this.say(b.name, ["Beep-boop! Online! Thank you, Spark!", "Systems nominal! Heading back to colony grid!", "All three field bots linked — solar array efficiency boosted +25%!"][n - 1]);
            if (n === 3) {
              this.solarBonus = 1.25;
              this.stage = 4;
              this.say("Cmdr. Reyes", "We're reading an old orbital probe black box in Geyser Caldera (NE). Watch out for the rogue sentinel drones — press F to EMP-stun them!");
            }
          } };
      }
    if (this.stage === 4 && near(SITES.crash.x, SITES.crash.z, 9.5))
      return { ...SITES.crash, r: 9.5, time: 3, label: "Scan crashed probe black box", done: () => {
        this.stage = 5;
        this.capacity = Math.max(this.capacity, 130);
        this.battery = this.capacity;
        this.audio.beep("scan");
        this.say("Dr. Chen", "Got it! Backup power cell salvaged — battery expanded! Wait… buried in this log is a very old rover signal from the west.");
        this.say("Cmdr. Reyes", "Someone is still out there near the dunes and the fallen parachute. Go find them, Spark.");
      } };
    if (this.stage === 5 && near(SITES.pip.x, SITES.pip.z, 8))
      return { ...SITES.pip, r: 8, time: 3, label: "Listen to the old rover", done: () => {
        this.stage = 6;
        this.pendingShip3 = true;
        this.capacity = 160;
        this.battery = 160;
        this.playRhyme();
        this.radioQ.length = 0;
        this.say("Pip (old rover)", "…is someone there? I kept one cell charged. For whoever came. Take it.");
        this.say("Cmdr. Reyes", "…Spark, we heard it too. Hold on — Ares III just ignited retro-thrusters in orbit!");
      } };
    if (this.stage === 7 && near(SITES.okafor.x, SITES.okafor.z, 6))
      return { ...SITES.okafor, r: 6, time: 2.5, label: "Help Dr. Okafor aboard", done: () => {
        this.stage = 8;
        this.scene.remove(this.okafor.root);
        this.rover.seat.add(this.okafor.root);
        this.okafor.root.position.set(0, -0.6, 0);
        this.say("Dr. Okafor", "You came. My oxygen is at nine percent… drive, little one. Drive!");
      } };
    if (this.stage === 8 && near(0, 0, 30))
      return { x: 0, z: 0, r: 30, time: 1.5, label: "Drop off Dr. Okafor", done: () => {
        this.stage = 9;
        this.rover.seat.remove(this.okafor.root);
        this.okafor.legs.forEach((l) => (l.rotation.x = 0));
        this.okafor.arms.forEach((l) => (l.rotation.x = 0));
        const home = new THREE.Vector3(this.pos.x + 3, 0, this.pos.z);
        this.place(this.okafor.root, home.x, home.z);
        this.crew.push({ a: this.okafor, name: "Dr. Okafor", home, goal: home.clone(), wait: 3, t: 0 });
        this.say("Dr. Okafor", "I owe you my life. All of us do.");
        this.say("Eng. Novak", "Final run: Ares Hope needs water ice for fuel. Frost Crater, far north-west among the crystal spires. Drill three cores.");
      } };
    if (this.stage === 9 && this.ice < 3 && iceAmount(this.pos.x, this.pos.z) > 0.2)
      return { x: this.pos.x, z: this.pos.z, r: 3, time: 4, label: "Drill ice core", drill: true, done: () => {
        this.ice++;
        this.say("Eng. Novak", `Ice core ${this.ice} of 3 secured. Clean as a glacier.`);
        if (this.ice === 3) {
          this.stage = 10;
          this.say("Cmdr. Reyes", "That's enough to get us home. Bring it to the Ares Hope ramp, Spark.");
        }
      } };
    if ((this.stage === 10 || this.stage === 11) && near(PAD.x, PAD.z, 11)) {
      if (this.stage === 10)
        return { ...PAD, r: 11, time: 2, label: "Unload ice into Starship", done: () => {
          this.stage = 11;
          this.say("Eng. Novak", "Tanks filling… Methane and oxygen green. She's ready.");
          this.say("Cmdr. Reyes", "Spark… there's no room for you in the mass budget. I'm so sorry. Hold E when you're ready to send us home.");
        } };
      return { ...PAD, r: 11, time: 3, label: "Begin launch sequence", done: () => this.beginLaunch() };
    }
    for (const f of this.finds)
      if (!f.got && near(f.x, f.z, 6))
        return { x: f.x, z: f.z, r: 6, time: 2, label: "Catalogue discovery", done: () => {
          f.got = true;
          f.obj.visible = false;
          this.battery = Math.min(this.capacity, this.battery + 12);
          this.say("Spark", LORE[this.finds.indexOf(f)]);
        } };
    for (const c of this.crew)
      if (c.a.root.visible && near(c.a.root.position.x, c.a.root.position.z, 5))
        return { x: c.a.root.position.x, z: c.a.root.position.z, r: 5, time: 0.4, label: `Talk to ${c.name}`, done: () => {
          const lines = ["Watch your battery out there. Park and press H to sleep through the night.", "Dust on your panels? Drive into a dust devil. Nature's car wash.", "Supply pods will recharge and patch you up.", "I've got a good feeling about you, rover."];
          this.say(c.name, lines[Math.floor(Math.random() * lines.length)]);
        } };
    return null;
  }

  private beginLaunch() {
    this.phase = "launch";
    this.launchT = 0;
    this.speed = 0;
    this.radioQ.length = 0;
    this.radio = null;
    this.hibernating = false;
    this.crew.forEach((c) => (c.a.root.visible = false));
    this.say("Cmdr. Reyes", "All crew aboard. Goodbye, Spark. Thank you for everything.");
  }

  private die(reason: string) {
    this.deathReason = reason;
    this.phase = "dead";
    this.speed = 0;
    this.radioQ.length = 0;
    this.radio = null;
    this.playRhyme();
    this.emit();
  }

  /* ------------------------------------------------ simulation */
  private drive(dt: number) {
    const k = (c: string) => this.keys.has(c);
    let thr = (k("KeyW") || k("ArrowUp") ? 1 : 0) - (k("KeyS") || k("ArrowDown") ? 1 : 0) + this.touch.y;
    let steer = (k("KeyA") || k("ArrowLeft") ? 1 : 0) - (k("KeyD") || k("ArrowRight") ? 1 : 0) - this.touch.x;
    thr = clamp(thr, -1, 1);
    steer = clamp(steer, -1, 1);
    const boost = (k("ShiftLeft") || k("ShiftRight")) && thr > 0 && this.battery > 5;
    const brake = k("Space");
    if (this.hibernating) {
      if (thr || steer) this.hibernating = false;
      else thr = 0;
    }
    const health = this.integrity < 30 ? 0.65 : 1;
    const max = (boost ? 21 * this.boostBonus : 12.5) * health;
    let fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const slope = (heightAt(this.pos.x + fx * 1.6, this.pos.z + fz * 1.6) - heightAt(this.pos.x - fx * 1.6, this.pos.z - fz * 1.6)) / 3.2;
    if (this.grounded) {
      if (thr > 0 && this.speed < max) this.speed += (this.speed < 0 ? 12 : boost ? 8 : 5.5) * thr * dt;
      if (thr < 0 && this.speed > -6) this.speed += (this.speed > 0 ? 12 : 4) * thr * dt;
      if (!thr) this.speed *= Math.exp(-dt * 1.1);
      if (this.speed > max) this.speed *= Math.exp(-dt * 0.8);
      if (brake) this.speed *= Math.exp(-dt * 5);
      this.speed -= slope * G * (thr || brake ? 0.9 : Math.abs(this.speed) > 0.4 ? 1.2 : 0) * dt;
      if (slope * Math.sign(this.speed) > 0.85) this.speed *= Math.exp(-dt * 4);
      const turn = steer * (1.5 / (1 + Math.abs(this.speed) * 0.07));
      this.heading += turn * dt * (this.speed < -0.3 ? -1 : 1);
    }
    fx = Math.sin(this.heading);
    fz = Math.cos(this.heading);
    this.pos.x += fx * this.speed * dt;
    this.pos.z += fz * this.speed * dt;
    this.odo += Math.abs(this.speed) * dt;
    const lim = HALF - 130;
    if (Math.abs(this.pos.x) > lim || Math.abs(this.pos.z) > lim) {
      this.pos.x = clamp(this.pos.x, -lim, lim);
      this.pos.z = clamp(this.pos.z, -lim, lim);
      this.speed *= 0.5;
    }

    // collisions
    const ci = Math.floor(this.pos.x / 20), cj = Math.floor(this.pos.z / 20);
    for (let i = ci - 1; i <= ci + 1; i++)
      for (let j = cj - 1; j <= cj + 1; j++)
        for (const c of this.colliders.get(`${i},${j}`) ?? []) {
          const dx = this.pos.x - c.x, dz = this.pos.z - c.z;
          const d = Math.hypot(dx, dz), min = c.r + 1.45;
          if (d >= min || d < 0.001) continue;
          const nx = dx / d, nz = dz / d;
          const impact = -(fx * nx + fz * nz) * this.speed;
          this.pos.x = c.x + nx * min;
          this.pos.z = c.z + nz * min;
          if (impact > 2.5) {
            this.audio.beep("bump");
            if (impact > 5) this.integrity -= (impact - 4) * 2.2;
            this.speed *= -0.25;
          } else this.speed *= 1 - Math.max(0, impact / 4) * 0.2;
        }

    // vertical + orientation
    const cs = Math.cos(this.heading), sn = Math.sin(this.heading);
    const hs = this.rover.wheels.map((w) => heightAt(this.pos.x + w.x * cs + w.z * sn, this.pos.z - w.x * sn + w.z * cs));
    const ground = hs.reduce((a, b) => a + b, 0) / 6;
    const free = this.pos.y + (this.vy - G * dt) * dt;
    if (free <= ground + 0.12) {
      if (!this.grounded) {
        if (this.airTime > 1.2) {
          this.audio.beep("chirp");
          if (this.airTime > 1.85) this.say("Spark", `Whoa! ${this.airTime.toFixed(1)} seconds of low-gravity airtime!`);
        }
        if (this.vy < -4) {
          this.audio.beep("bump");
          if (this.vy < -6.5) this.integrity -= (-this.vy - 6) * 4;
          const count = this.isMobile ? 16 : 40;
          for (let i = 0; i < count; i++) this.puff(this.pos, 5, 3);
        }
      }
      this.airTime = 0;
      this.vy = clamp((ground - this.pos.y) / Math.max(dt, 0.001), -12, 7);
      this.pos.y = ground;
      this.grounded = true;
    } else {
      this.airTime += dt;
      this.vy -= G * dt;
      this.pos.y = free;
      this.grounded = false;
    }
    const tp = Math.atan2((hs[0] + hs[3] - hs[2] - hs[5]) / 2, 2.7);
    const tr = Math.atan2((hs[3] + hs[4] + hs[5] - hs[0] - hs[1] - hs[2]) / 3, 2.44);
    const a = 1 - Math.exp(-dt * (this.grounded ? 10 : 0.7));
    this.pitch = lerp(this.pitch, this.grounded ? tp : 0, a);
    this.roll = lerp(this.roll, this.grounded ? tr : 0, a);
    const rv = this.rover;
    rv.root.position.copy(this.pos);
    rv.root.rotation.set(this.pitch, this.heading, this.roll, "YXZ");
    rv.wheels.forEach((w, i) => {
      const plane = this.pos.y + w.x * Math.tan(this.roll) - w.z * Math.tan(this.pitch);
      const target = WHEEL_R + (this.grounded ? clamp(hs[i] - plane, -0.45, 0.5) : -0.18);
      w.pivot.position.y = lerp(w.pivot.position.y, target, 1 - Math.exp(-dt * 18));
      w.pivot.rotation.y = lerp(w.pivot.rotation.y, w.z > 0.5 ? steer * 0.42 : w.z < -0.5 ? -steer * 0.42 : 0, 0.15);
      w.spin.rotation.x += ((this.speed - (Math.abs(this.speed) < 2 ? steer * Math.sign(w.x) * 1.5 : 0)) * dt) / WHEEL_R;
    });
    updateSuspension(rv);

    // dust + tracks
    this._right.set(-cs, 0, sn);
    if (this.grounded && Math.abs(this.speed) > 0.3) {
      const dustRate = this.isMobile ? 1.1 : 2.6;
      for (let side = 0; side < 2; side++) {
        const x = side ? 1.22 : -1.22;
        const z = this.speed >= 0 ? -1.3 : 1.4;
        this._wheelPos.set(this.pos.x + x * cs + z * sn, hs[side * 3], this.pos.z - x * sn + z * cs);
        this.tracks.add(side, this._wheelPos, this._right);
        if (Math.random() < Math.abs(this.speed) * dt * dustRate) this.puff(this._wheelPos, this.speed * 0.3, 1);
      }
    } else if (!this.grounded) this.tracks.lift();
    return { thr, boost };
  }

  private puff(p: THREE.Vector3, spread: number, up: number) {
    const s = Math.abs(spread) * 0.5 + 0.5;
    this.dust.emit(
      { x: p.x + (Math.random() - 0.5) * 0.6, y: p.y + 0.2, z: p.z + (Math.random() - 0.5) * 0.6 },
      { x: (Math.random() - 0.5) * s - Math.sin(this.heading) * spread * 0.4, y: Math.random() * 1.2 * up, z: (Math.random() - 0.5) * s - Math.cos(this.heading) * spread * 0.4 },
      new THREE.Color(0xc07a4e), 0.7, 0.42, 1.8 + Math.random(), 1.9, 0.35,
    );
  }

  private survive(dt: number, thr: number, boost: boolean, scale: number) {
    const day = smooth(0, 0.6, this.sky.elev);
    const night = this.sky.elev < 0.02;
    const nearBase = Math.hypot(this.pos.x, this.pos.z) < 55;
    const nearPod =
      SITES.pods.some((p) => Math.hypot(this.pos.x - p.x, this.pos.z - p.z) < 10) ||
      this.relays.some((r) => r.online && Math.hypot(this.pos.x - r.x, this.pos.z - r.z) < 13);
    this.dirt = clamp(this.dirt + dt * scale * (0.0009 + this.storm * 0.012 + Math.abs(this.speed) * 0.00006), 0, 1);
    for (const d of this.devils.list)
      if (Math.hypot(d.x - this.pos.x, d.z - this.pos.z) < 8 && this.dirt > 0.02) {
        this.dirt = Math.max(0, this.dirt - dt * 0.8);
        if (this.dirt < 0.03) this.say("Spark", "Panels blown clean. Thank you, little whirlwind.");
      }
    const solar = 0.42 * this.solarBonus * day * (1 - this.dirt * 0.8) * (1 - this.storm * 0.85);
    const station = nearBase || nearPod ? 7 : 0;
    let drain = 0.035 + Math.abs(thr) * 0.2 + (boost ? 0.55 : 0) + (this.lights ? 0.05 : 0) + (night ? 0.07 : 0);
    if (this.hibernating) drain = 0.004;
    this.charge = solar + station - drain;
    this.battery = clamp(this.battery + (solar * (this.hibernating ? 0.5 : 1) - drain) * dt * (this.hibernating ? scale * 0.3 : 1) + station * dt, 0, this.capacity);
    if (station) {
      this.integrity = Math.min(100, this.integrity + 9 * dt);
      this.dirt = Math.max(0, this.dirt - dt * 0.3);
    }
    if (this.storm > 0.6 && !nearBase) this.integrity -= dt * 0.12;
    const pct = this.battery / this.capacity;
    if (pct < 0.18 && !this.warned && !station) {
      this.warned = true;
      this.audio.beep("alert");
      this.say("Spark", "My battery is getting low… it'll soon be my time to go. Find a supply pod, or stop and press H in sunlight.");
    }
    if (pct > 0.35) this.warned = false;
    if (night && !this.autoLit) {
      this.lights = true;
      this.autoLit = true;
    }
    if (!night) {
      if (this.autoLit) this.lights = false;
      this.autoLit = false;
    }
    if (this.battery <= 0) this.die("Battery depleted");
    else if (this.integrity <= 0) this.die("Chassis destroyed");
  }

  private updateCrew(dt: number) {
    for (const c of this.crew) {
      const o = c.a.root;
      const dRover = Math.hypot(o.position.x - this.pos.x, o.position.z - this.pos.z);
      c.t += dt;
      let walking = false;
      if (dRover < 9) {
        o.rotation.y = Math.atan2(this.pos.x - o.position.x, this.pos.z - o.position.z);
      } else if (c.wait > 0) c.wait -= dt;
      else {
        const dx = c.goal.x - o.position.x, dz = c.goal.z - o.position.z, d = Math.hypot(dx, dz);
        if (d < 0.3) {
          c.wait = 2 + Math.random() * 5;
          c.goal.set(c.home.x + (Math.random() - 0.5) * 12, 0, c.home.z + (Math.random() - 0.5) * 12);
        } else {
          walking = true;
          o.position.x += (dx / d) * dt * 1.1;
          o.position.z += (dz / d) * dt * 1.1;
          o.rotation.y = Math.atan2(dx, dz);
        }
      }
      const sw = walking ? Math.sin(c.t * 4.5) * 0.55 : 0;
      c.a.legs[0].rotation.x = sw;
      c.a.legs[1].rotation.x = -sw;
      c.a.arms[0].rotation.x = -sw * 0.7;
      c.a.arms[1].rotation.x = sw * 0.7;
      c.a.arms[1].rotation.z = dRover < 9 ? 2.5 + Math.sin(c.t * 6) * 0.35 : 0.12;
      o.position.y = heightAt(o.position.x, o.position.z) + (walking ? Math.abs(Math.cos(c.t * 4.5)) * 0.08 : 0);
    }
  }

  private updateLaunch(dt: number) {
    this.launchT += dt;
    const t = this.launchT - 9;
    this.countdown = t < 0 ? Math.ceil(-t) : 0;
    const base = heightAt(SITES.starship.x, SITES.starship.z);
    const alt = t > 2 ? Math.pow(t - 2, 2) * 2.3 : 0;
    this.ship.hull.position.y = 5 + alt;
    const firing = t > -1;
    this.flame.visible = firing;
    if (firing) {
      this.flame.scale.set(1, 0.85 + Math.random() * 0.3, 1);
      const col = new THREE.Color(0xd8b8a0);
      const hot = new THREE.Color(3, 1.4, 0.4);
      const nozzle = { x: SITES.starship.x, y: base + 3 + alt, z: SITES.starship.z };
      for (let i = 0; i < 6; i++) {
        const a = Math.random() * 6.28;
        const v = 8 + Math.random() * 22;
        if (alt < 90) this.dust.emit({ x: nozzle.x + Math.cos(a) * 4, y: base + 1, z: nozzle.z + Math.sin(a) * 4 }, { x: Math.cos(a) * v, y: Math.random() * 4, z: Math.sin(a) * v }, col, 5, 0.55, 4.5, 6, -0.3);
        this.fire.emit(nozzle, { x: (Math.random() - 0.5) * 9, y: -30 - Math.random() * 30, z: (Math.random() - 0.5) * 9 }, hot, 3, 0.6, 0.7, 6);
        if (alt > 20) this.dust.emit({ ...nozzle, y: nozzle.y - 16 }, { x: (Math.random() - 0.5) * 6, y: -6, z: (Math.random() - 0.5) * 6 }, col, 6, 0.45, 7, 4);
      }
    }
    if (this.launchT > 27 && this.phase === "launch") {
      this.phase = "ending";
      this.departed = true;
      this.stage = 12;
      this.ship.hull.visible = false;
      this.ship.legs.children[this.ship.legs.children.length - 1].visible = false; // ramp leaves with the ship
      this.flame.visible = false;
      this.countdown = 0;
      this.playRhyme();
    }
    return firing ? clamp(1 - alt / 1500, 0.15, 1) : 0;
  }

  private updateCamera(dt: number) {
    const cam = this.camera;
    const target = new THREE.Vector3(this.pos.x, this.pos.y + 1.8, this.pos.z);
    let fov = 58;
    let snap = 1 - Math.exp(-dt * 9);
    const want = new THREE.Vector3();
    const look = target.clone();
    this.orbit.idle += dt;
    this.rover.mast.visible = true;
    if (this.phase === "menu") {
      const a = this.elapsed * 0.05 + 0.4;
      want.set(Math.sin(a) * 19 + this.pos.x, this.pos.y + 4.8 + Math.sin(a * 0.7), Math.cos(a) * 19 + this.pos.z);
      look.set(this.pos.x + 6, this.pos.y + 6.5, this.pos.z - 12);
      snap = 1;
    } else if (this.phase === "cutscene") {
      if (this.cutKind === "intro") {
        const p = clamp(this.cutT / 7.5, 0, 1);
        const s = smooth(0, 1, p);
        want.set(lerp(-55, this.pos.x + 11, s), this.pos.y + lerp(28, 5.5, s), lerp(-72, this.pos.z + 14, s));
        look.set(lerp(SITES.starship.x, this.pos.x, s), this.pos.y + lerp(22, 2.5, s), lerp(SITES.starship.z, this.pos.z, s));
        fov = lerp(52, 58, s);
      } else if (this.cutKind === "ship2" || this.cutKind === "ship3") {
        const is2 = this.cutKind === "ship2";
        const pad = is2 ? SITES.starship2 : SITES.starship3;
        const ship = is2 ? this.ship2 : this.ship3;
        const sy = ship.root.position.y + 18;
        const ang = (is2 ? 0.6 : -0.75) + this.cutT * 0.07;
        const shake = this.cutT > 4.2 && this.cutT < 8.5 ? 0.55 * (1 - Math.abs(this.cutT - 7.5) / 3) : 0;
        want.set(pad.x + Math.sin(ang) * 78 + (Math.random() - 0.5) * shake, heightAt(pad.x, pad.z) + 16 + (Math.random() - 0.5) * shake, pad.z + Math.cos(ang) * 78);
        look.set(pad.x, sy, pad.z);
        fov = 56;
      }
    } else if (this.phase === "launch") {
      const y = this.ship.hull.position.y + this.ship.root.position.y;
      want.set(SITES.starship.x - 38, this.ship.root.position.y + 5, SITES.starship.z + 85);
      const shake = this.launchT > 8 ? clamp(1 - (y - 20) / 500, 0, 1) * 0.6 : 0;
      want.x += (Math.random() - 0.5) * shake;
      want.y += (Math.random() - 0.5) * shake;
      look.set(SITES.starship.x, y + 17, SITES.starship.z);
      fov = 55;
    } else {
      if (!this.orbit.drag && this.orbit.idle > 2.5 && Math.abs(this.speed) > 1.5 && this.camMode !== 3) this.orbit.yaw *= Math.exp(-dt * 2);
      const yaw = this.heading + this.orbit.yaw + (this.camMode === 3 ? this.elapsed * 0.15 : 0);
      if (this.camMode === 1) {
        this.rover.head.getWorldPosition(want);
        const p = 0.28 - this.orbit.pitch;
        const d = new THREE.Vector3(Math.sin(yaw) * Math.cos(p), Math.sin(p) + Math.sin(-this.pitch) * Math.cos(this.orbit.yaw), Math.cos(yaw) * Math.cos(p));
        want.addScaledVector(d, 0.45);
        look.copy(want).add(d);
        this.rover.mast.visible = false;
        fov = 70;
        snap = 1;
      } else {
        const dist = this.camMode === 2 ? this.orbit.dist * 3.5 : this.camMode === 3 ? this.orbit.dist * 0.8 : this.orbit.dist;
        const pit = this.camMode === 2 ? 0.95 : this.camMode === 3 ? 0.08 : this.orbit.pitch;
        want.set(target.x - Math.sin(yaw) * Math.cos(pit) * dist, target.y + Math.sin(pit) * dist, target.z - Math.cos(yaw) * Math.cos(pit) * dist);
        fov = 58 + clamp((Math.abs(this.speed) - 12) * 1.2, 0, 10);
      }
    }
    want.y = Math.max(want.y, heightAt(want.x, want.z) + 0.7);
    if (this.camPos.distanceTo(want) > 60) snap = 1;
    this.camPos.lerp(want, snap);
    cam.position.copy(this.camPos);
    cam.position.y = Math.max(cam.position.y, heightAt(cam.position.x, cam.position.z) + 0.6);
    cam.lookAt(look);
    if (Math.abs(cam.fov - fov) > 0.05) {
      cam.fov = lerp(cam.fov, fov, 1 - Math.exp(-dt * 4));
      cam.updateProjectionMatrix();
    }
  }

  private regionName() {
    const { x, z } = this.pos;
    if (Math.hypot(x, z) < 130) return "Ares Base";
    if (Math.hypot(x - SITES.crash.x, z - SITES.crash.z) < 110) return "Crash Basin";
    if (calderaAmount(x, z) > 0.25) return "Geyser Caldera";
    if (canyonDist(x, z) < 90) return "Valles Spark";
    if (Math.hypot(x - SITES.ice.x, z - SITES.ice.z) < 240) return "Frost Crater";
    if (Math.hypot(x - SITES.chute.x, z - SITES.chute.z) < 110) return "Chute Dunes";
    if (Math.hypot(x - SITES.pip.x, z - SITES.pip.z) < 130) return "Old Friend's Rest";
    if (this.relays.some((r) => Math.hypot(x - r.x, z - r.z) < 95)) return "Relay Ridge";
    if (ARCHES.some((a) => Math.hypot(x - a.x, z - a.z) < 75)) return "Echo Arch";
    if (Math.hypot(x + 900, z - 100) < 450) return "Sea of Glass Dunes";
    if (Math.max(Math.abs(x), Math.abs(z)) > 1600) return "The Rim Mountains";
    if (z < -500 && x > -700 && x < 100) return "Sentinel Mesas";
    return x > 0 ? (z > 0 ? "Elysium Flats" : "Cimmeria Craterlands") : z > 0 ? "Arcadia Plain" : "Tharsis Highlands";
  }

  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameTimer = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameTimer = window.setTimeout(cb, 80);
      }
    };
    this.frameTimer = window.setTimeout(poll, 5);
  }

  private loop = () => {
    if (this.disposed) return;
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (this.phase !== "paused") this.step(dt);
    if (this.usePost()) {
      this.composer.render();
    } else {
      const activeScene = this.phase === "interior" && this.activeShip ? this.interiors.get(this.activeShip)!.scene : this.scene;
      this.renderer.render(activeScene, this.camera);
    }
    if (this.isSoftwareGl) this.afterDraw(this.loop);
    else this.raf = requestAnimationFrame(this.loop);
  };

  private updateInterior(dt: number) {
    if (!this.activeShip) return;
    const cabin = this.interiors.get(this.activeShip)!;
    const k = (c: string) => this.keys.has(c);
    const fwd = (k("KeyW") || k("ArrowUp") ? 1 : 0) - (k("KeyS") || k("ArrowDown") ? 1 : 0) + this.touch.y;
    const side = (k("KeyD") || k("ArrowRight") ? 1 : 0) - (k("KeyA") || k("ArrowLeft") ? 1 : 0) + this.touch.x;
    const sinY = Math.sin(this.inYaw);
    const cosY = Math.cos(this.inYaw);
    const speed = 4.2;
    let mx = -sinY * fwd + cosY * side;
    let mz = -cosY * fwd - sinY * side;
    const ml = Math.hypot(mx, mz);
    if (ml > 1) {
      mx /= ml;
      mz /= ml;
    }
    this.inPos.x += mx * speed * dt;
    this.inPos.z += mz * speed * dt;

    // keep player inside circular cabin hull
    const r = Math.hypot(this.inPos.x, this.inPos.z);
    if (r > 4.05) {
      this.inPos.x = (this.inPos.x / r) * 4.05;
      this.inPos.z = (this.inPos.z / r) * 4.05;
    }
    // keep clear of central holo-table pedestal (0, 0.15)
    const hx = this.inPos.x;
    const hz = this.inPos.z - 0.15;
    const hd = Math.hypot(hx, hz);
    if (hd < 1.32 && hd > 0.001) {
      this.inPos.x = (hx / hd) * 1.32;
      this.inPos.z = 0.15 + (hz / hd) * 1.32;
    }

    // subtle wheel-roll head bob
    const bob = ml > 0.08 ? Math.sin(this.elapsed * 9) * 0.035 : 0;
    this.camera.position.set(this.inPos.x, 1.65 + bob, this.inPos.z);
    const cp = Math.cos(this.inPitch);
    const lx = this.inPos.x - Math.sin(this.inYaw) * cp;
    const ly = 1.65 + bob + Math.sin(this.inPitch);
    const lz = this.inPos.z - Math.cos(this.inYaw) * cp;
    this.camera.lookAt(lx, ly, lz);

    // animate holographic globe & cabin lighting
    cabin.globe.rotation.y += dt * 0.55;
    cabin.globe.position.y = 1.62 + Math.sin(this.elapsed * 1.8) * 0.05;
    cabin.ringGlow.emissiveIntensity = 1.9 + Math.sin(this.elapsed * 2.2) * 0.35;
    cabin.chargeSpot.emissiveIntensity = 2.0 + Math.sin(this.elapsed * 3.0) * 0.55;

    // find nearest interactive station inside cabin
    let best: InteriorStation | null = null;
    let bestD = Infinity;
    for (const st of cabin.stations) {
      const d = Math.hypot(this.inPos.x - st.x, this.inPos.z - st.z);
      if (d < st.r && d < bestD) {
        best = st;
        bestD = d;
      }
    }
    this.inStation = best;
  }

  private step(dt: number) {
    this.elapsed += dt;
    this.inFade = Math.max(0, this.inFade - dt * 2.4);

    // radio queue ticks in all phases
    if (this.phase === "interior") {
      this.radioT -= dt;
      if (this.radioT <= 0) {
        const n = this.radioQ.shift();
        if (n) {
          this.radio = { ...n, id: ++this.radioId };
          this.radioT = 2.5 + n.text.length * 0.062;
          this.audio.beep(n.from === "Spark" ? "chirp" : "radio");
        } else this.radio = null;
      }
      this.updateInterior(dt);
      this.grade.uniforms.uTime.value = this.elapsed;
      this.grade.uniforms.uStorm.value = 0;
      this.grade.uniforms.uHurt.value = 0;
      this.grade.uniforms.uMast.value = 0;
      this.hudT -= dt;
      if (this.hudT <= 0) {
        this.hudT = this.isMobile ? 0.22 : 0.15;
        this.emit();
      }
      return;
    }

    const playing = this.phase === "playing";
    const scale = this.hibernating && playing ? 25 : 1;
    if (playing) {
      this.time += (dt * scale) / DAY;
      if (this.time >= 1) {
        this.time -= 1;
        this.sol++;
      }
      // storms
      if (this.stormDur > 0) {
        this.stormDur -= dt * scale;
        this.storm = Math.min(1, this.storm + dt / 9);
      } else {
        this.storm = Math.max(0, this.storm - dt / 9);
        this.stormClock -= dt * scale;
        if (this.stormClock <= 0) {
          this.stormDur = 45 + Math.random() * 30;
          this.stormClock = 220 + Math.random() * 180;
          this.audio.beep("alert");
          this.say("Cmdr. Reyes", "Dust storm rolling in! Solar power will drop. Get to shelter or conserve energy.");
        }
      }
    }

    let thr = 0, boost = false;
    let rocket = 0;
    if (playing) {
      ({ thr, boost } = this.drive(dt));
      this.survive(dt, thr, boost, scale);
    } else {
      this.speed *= 0.9;
      this.rover.root.position.copy(this.pos);
      this.rover.root.rotation.set(this.pitch, this.heading, this.roll, "YXZ");
      if (this.phase === "menu") updateSuspension(this.rover);
    }
    if (this.phase === "launch") rocket = this.updateLaunch(dt);

    // interaction
    this.prompt = "";
    this.drilling = false;
    const it = playing && !this.hibernating ? this.interaction() : null;
    const holding = this.keys.has("KeyE");
    if (!holding) this.holdLock = false;
    if (it) {
      this.prompt = it.label;
      if (holding && !this.holdLock && Math.abs(this.speed) < 4) {
        this.speed *= 0.9;
        this.holdT += dt / it.time;
        this.drilling = !!it.drill;
        if (Math.floor(this.holdT * 14) !== Math.floor((this.holdT - dt / it.time) * 14)) this.audio.tone(500 + this.holdT * 900, 0.08, 0.05, "square");
        if (this.drilling) this.puff(this.pos, 4, 4);
        if (this.holdT >= 1) {
          this.holdT = 0;
          this.holdLock = true;
          this.audio.beep("ok");
          it.done();
        }
      } else this.holdT = Math.max(0, this.holdT - dt * 2);
    } else this.holdT = 0;

    // radio queue
    this.radioT -= dt;
    if (this.radioT <= 0) {
      const n = this.radioQ.shift();
      if (n) {
        this.radio = { ...n, id: ++this.radioId };
        this.radioT = 2.5 + n.text.length * 0.062;
        this.audio.beep(n.from === "Spark" ? "chirp" : "radio");
        if (!this.audio.isSinging() && n.from !== "Spark") this.audio.say(n.text, n.from.includes("Reyes") || n.from.includes("Novak") ? 0.85 : 1.2, 1.05);
      } else this.radio = null;
    }

    const p = this.pos;
    this.sky.update(this.time, this.storm, this.elapsed, this.camera.position);
    const elev = this.sky.elev;
    const sunUp = smooth(-0.03, 0.3, elev);
    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.copy(this.sky.fogColor);
    fog.density = 0.00062 + this.storm * 0.013;
    const night = 1 - smooth(-0.2, 0.1, elev);
    const sd = this.sky.sunDir;
    const useMoon = elev < -0.03;
    if (useMoon) this._lightDir.set(-0.3, 0.8, 0.4);
    else this._lightDir.set(sd.x, Math.max(sd.y, 0.09), sd.z);
    const focus = this.phase === "launch" ? this.ship.root.position : p;
    this.sun.position.copy(focus).addScaledVector(this._lightDir.normalize(), 160);
    this.sun.target.position.copy(focus);
    this.sun.color.set(0xffa868).lerp(this._sunDay, smooth(0.05, 0.45, elev));
    if (useMoon) this.sun.color.set(0x8090c8);
    this.sun.intensity = useMoon ? 0.35 : 3.3 * sunUp * (1 - this.storm * 0.7);
    this.hemi.intensity = lerp(1.05, 0.34, night);
    this.hemi.color.copy(this.sky.fogColor).lerp(this._nightSky, night);
    this.scene.environmentIntensity = lerp(0.95, 0.34, night);
    this.dust.light.value.setScalar(lerp(1, 0.18, night));

    const lampOn = this.lights;
    this.rover.lamps.forEach((l) => (l.intensity = lampOn ? 55 : 0));
    (this.rover.body.userData.lampMat as THREE.MeshStandardMaterial).emissiveIntensity = lampOn ? 2.5 : 0;
    this.rover.beacon.emissiveIntensity = Math.sin(this.elapsed * 5) > 0.6 ? 6 : 0.2;
    this.rover.panels.color.set(0xffffff).lerp(new THREE.Color(0xc07040), this.dirt);
    if (playing) {
      this.rover.head.rotation.y = Math.sin(this.elapsed * 0.4) * 0.4 * (Math.abs(this.speed) < 0.5 ? 1 : 0.1) + (this.camMode === 1 ? this.orbit.yaw : 0);
      this.rover.head.rotation.x = this.hibernating ? 0.6 : 0;
      this.rover.eye.emissiveIntensity = this.hibernating ? 0.05 : 0.8;
    }

    if (this.phase !== "launch") this.updateCrew(dt);
    this.nearShipId = playing ? this.findNearShip() : null;
    this.updateCamera(dt);
    this.terrain.update(p.x, p.z);
    this.rocks.update(p.x, p.z);
    this.devils.update(dt, this.dust, p.x, p.z, this.elapsed);
    this.updateLandmarks(dt, playing);
    this.dust.update(dt);
    this.fire.update(dt);

    // storm grains stream around camera (skip heavy work when calm)
    const sm = this.stormP.material as THREE.PointsMaterial;
    sm.opacity = this.storm > 0.03 ? 0.12 + this.storm * 0.65 : 0.08;
    this.stormP.position.copy(this.camera.position);
    if (this.storm > 0.03 || this.high) {
      const arr = this.stormP.geometry.attributes.position.array as Float32Array;
      const wind = 1.5 + this.storm * 28;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i] += wind * dt * (0.6 + (i % 7) * 0.1);
        if (arr[i] > 30) arr[i] -= 60;
      }
      this.stormP.geometry.attributes.position.needsUpdate = true;
    }

    // goal beacons
    const obj = this.objective();
    this.beacons.forEach((b, i) => {
      const t = obj.targets[i];
      b.visible = !!t && this.phase === "playing" && Math.hypot(t.x - p.x, t.z - p.z) > 12;
      if (t) b.position.set(t.x, heightAt(t.x, t.z) + 45, t.z);
    });
    this.finds.forEach((f, i) => (f.obj.rotation.y = this.elapsed * 0.3 + i));

    if (this.pulseT >= 0) {
      this.pulseT += dt;
      this.pulse.visible = true;
      this.pulse.position.set(p.x, p.y + 0.6, p.z);
      this.pulse.scale.setScalar(1 + this.pulseT * 60);
      (this.pulse.material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - this.pulseT / 1.8);
      if (this.pulseT > 1.8) {
        this.pulseT = -1;
        this.pulse.visible = false;
      }
    }

    const rn = this.regionName();
    this.regionT -= dt;
    if (playing && rn !== this.lastRegion) {
      this.lastRegion = rn;
      this.region = rn;
      this.regionT = 4;
    }

    this.grade.uniforms.uTime.value = this.elapsed;
    this.grade.uniforms.uStorm.value = this.storm;
    this.grade.uniforms.uHurt.value = playing ? clamp((45 - this.integrity) / 45, 0, 1) : this.phase === "dead" ? 0.8 : 0;
    this.grade.uniforms.uMast.value = this.camMode === 1 && playing ? 1 : 0;

    this.audio.update(dt, playing ? this.speed : 0, thr, this.grounded, this.storm, rocket, this.drilling);

    this.hudT -= dt;
    if (this.hudT <= 0) {
      this.hudT = this.isMobile ? 0.22 : 0.15;
      this.emit();
    }
  }

  private emit() {
    const obj = this.objective();
    const p = this.pos;
    const mk = (m: Marker) => ({ ...m, bearing: Math.atan2(m.x - p.x, -(m.z - p.z)), dist: Math.hypot(m.x - p.x, m.z - p.z) });
    const markers = [
      ...obj.targets.map((t) => mk({ ...t, kind: "goal" })),
      mk({ name: "Base", ...SITES.base, kind: "base" }),
      ...SITES.pods.map((s) => mk({ name: "Pod", ...s, kind: "pod" })),
    ];
    const goals = markers.filter((m) => m.kind === "goal").sort((a, b) => a.dist - b.dist);
    let way: HudState["way"] = null;
    const g = goals[0];
    if (g && this.phase === "playing" && g.dist > 8) {
      const v = new THREE.Vector3(g.x, heightAt(g.x, g.z) + 5, g.z).project(this.camera);
      const behind = v.z > 1;
      const x = behind ? -v.x : v.x;
      const y = behind ? -0.9 : v.y;
      way = { x: clamp((x + 1) / 2, 0.06, 0.94), y: clamp((1 - y) / 2, 0.2, 0.72), dist: g.dist, on: !behind && Math.abs(x) < 0.95 };
    }
    const h = (this.time * 24 + 24) % 24;
    this.onHud({
      phase: this.phase, progress: this.progress,
      battery: this.battery, capacity: this.capacity, integrity: Math.max(0, this.integrity), dust: this.dirt,
      temp: Math.round(-78 + 66 * smooth(-0.3, 0.8, this.sky.elev) - this.storm * 12),
      speed: Math.abs(this.speed) * 3.6, sol: this.sol,
      clock: `${String(Math.floor(h)).padStart(2, "0")}:${String(Math.floor((h % 1) * 60)).padStart(2, "0")}`,
      storm: this.storm, charge: this.charge,
      heading: (Math.PI - this.heading - this.orbit.yaw + Math.PI * 20) % (Math.PI * 2),
      odo: this.odo, alt: p.y,
      stage: this.stage, level: Math.min(12, this.stage + 1), maxLevel: 12, title: obj.title, desc: obj.desc, dist: g ? g.dist : null,
      markers, prompt: this.prompt, hold: this.holdT, radio: this.radio, lyric: this.lyric,
      region: this.regionT > 0 ? this.region : "", lights: this.lights, cam: CAMS[this.camMode],
      hibernating: this.hibernating, countdown: this.countdown, cutscene: this.cutInfo, way,
      muted: this.audio.muted, high: this.high, deathReason: this.deathReason,
      finds: this.finds.filter((f) => f.got).length, totalFinds: this.finds.length,
      crew: this.departed ? "In orbit" : `${this.crew.length} on surface`,
      shipsLanded: 1 + (this.ship2Landed ? 1 : 0) + (this.ship3Landed ? 1 : 0),
      botsRescued: this.lostBots.filter((b) => b.rescued).length,
      nearShip: this.nearShipId ? this.shipDisplayName(this.nearShipId) : null,
      interior:
        this.phase === "interior" && this.activeShip && this.interiors.has(this.activeShip)
          ? {
              ship: this.interiors.get(this.activeShip)!.shipName,
              role: this.interiors.get(this.activeShip)!.role,
              station: this.inStation ? this.inStation.label : "",
              fade: this.inFade,
            }
          : null,
    });
  }

  /* ------------------------------------------------ map */
  private buildMap() {
    const N = 320;
    this.mapCanvas.width = this.mapCanvas.height = N;
    const c = this.mapCanvas.getContext("2d")!;
    const img = c.createImageData(N, N);
    const step = (HALF * 2) / N;
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const x = -HALF + i * step, z = -HALF + j * step;
        const h = heightAt(x, z);
        const shade = clamp(1 + (h - heightAt(x + step, z + step)) * 0.045, 0.45, 1.6);
        const t = clamp((h + 40) / 160, 0, 1);
        const ice = iceAmount(x, z);
        const cal = calderaAmount(x, z);
        const k = (j * N + i) * 4;
        img.data[k] = lerp(lerp((110 + 110 * t) * shade, 72 * shade, cal * 0.55), 225, ice);
        img.data[k + 1] = lerp(lerp((52 + 80 * t) * shade, 50 * shade, cal * 0.55), 238, ice);
        img.data[k + 2] = lerp(lerp((32 + 55 * t) * shade, 48 * shade, cal * 0.55), 250, ice);
        img.data[k + 3] = 255;
      }
    c.putImageData(img, 0, 0);
  }

  private updateLandmarks(dt: number, playing: boolean) {
    const px = this.pos.x;
    const pz = this.pos.z;

    // animate relay towers
    for (let i = 0; i < this.relays.length; i++) {
      const r = this.relays[i];
      if (r.online) {
        r.model.dish.rotation.y += dt * 0.55;
        r.model.lamp.emissiveIntensity = 3.2 + Math.sin(this.elapsed * 4 + i) * 0.8;
        r.model.ring.emissiveIntensity = 2.0 + Math.sin(this.elapsed * 2 + i) * 0.4;
      } else {
        r.model.lamp.emissiveIntensity = Math.sin(this.elapsed * 3.5 + i * 2) > 0.45 ? 4.5 : 0.4;
      }
    }

    // active CO2 geyser vent eruptions
    this.ventTimer -= dt;
    this.ventHissT -= dt;
    const emitVents = this.ventTimer <= 0;
    if (emitVents) this.ventTimer = 0.06;

    for (const v of VENTS) {
      const d = Math.hypot(v.x - px, v.z - pz);
      if (d > 420) continue;
      const phase = ((this.elapsed + v.offset) % v.period) / v.period;
      const erupting = phase > 0.58 && phase < 0.88;
      const warning = phase > 0.44 && phase <= 0.58;
      const y = heightAt(v.x, v.z) + 1.5;

      if (emitVents && (erupting || warning)) {
        const count = erupting ? 3 : 1;
        for (let k = 0; k < count; k++) {
          this._vPos.set(v.x + (Math.random() - 0.5) * 1.1, y, v.z + (Math.random() - 0.5) * 1.1);
          this._vVel.set(
            (Math.random() - 0.5) * (erupting ? 3.5 : 1.0),
            erupting ? (14 + Math.random() * 14) * v.power : 3 + Math.random() * 2,
            (Math.random() - 0.5) * (erupting ? 3.5 : 1.0),
          );
          this.dust.emit(this._vPos, this._vVel, this.steamCol, erupting ? 1.8 : 0.7, erupting ? 0.52 : 0.25, erupting ? 1.7 : 0.7, erupting ? 3.6 : 1.4, -2);
        }
      }

      if (playing && erupting && d < 7.5) {
        this.vy = Math.max(this.vy, 3.2 * v.power);
        this.grounded = false;
        const nx = d > 0.1 ? (px - v.x) / d : 1;
        const nz = d > 0.1 ? (pz - v.z) / d : 0;
        this.pos.x += nx * dt * 6;
        this.pos.z += nz * dt * 6;
        this.integrity = Math.max(1, this.integrity - dt * 2.5);
        if (this.ventHissT <= 0) {
          this.ventHissT = 0.7;
          this.audio.tone(180 + Math.random() * 90, 0.28, 0.12, "sawtooth");
        }
      }
    }

    // crashed probe rising smoke & occasional sparks
    this.crashSmokeT -= dt;
    if (this.crashSmokeT <= 0 && Math.hypot(SITES.crash.x - px, SITES.crash.z - pz) < 360) {
      this.crashSmokeT = 0.14;
      const cy = heightAt(SITES.crash.x, SITES.crash.z) + 1.4;
      this._vPos.set(SITES.crash.x + (Math.random() - 0.5) * 1.4, cy, SITES.crash.z + (Math.random() - 0.5) * 1.4);
      this._vVel.set(0.8 + Math.random() * 1.2, 2.5 + Math.random() * 2, (Math.random() - 0.5) * 1.2);
      this.dust.emit(this._vPos, this._vVel, this.smokeCol, 1.4, 0.35, 3.2, 2.4, -0.4);
      if (Math.random() < 0.25) {
        this._vVel.set((Math.random() - 0.5) * 4, 3 + Math.random() * 3, (Math.random() - 0.5) * 4);
        this.fire.emit(this._vPos, this._vVel, this.sparkCol, 0.5, 0.9, 0.55, 0.2, 4);
      }
    }

    // cutscenes (intro sweep + Ares II / Ares III retro-burn touchdowns!)
    if (this.phase === "cutscene") {
      this.cutT += dt;
      if (this.cutKind === "intro" && this.cutT > 7.5) this.skipCutscene();
      if (this.cutKind === "ship2" || this.cutKind === "ship3") {
        const is2 = this.cutKind === "ship2";
        const pad = is2 ? SITES.starship2 : SITES.starship3;
        const ship = is2 ? this.ship2 : this.ship3;
        const flame = is2 ? this.flame2 : this.flame3;
        const groundY = heightAt(pad.x, pad.z);
        const startAlt = is2 ? 340 : 360;
        const dur = 8.2;
        const f = clamp(this.cutT / dur, 0, 1);
        const alt = startAlt * Math.pow(1 - f, 2.35);
        ship.root.position.set(pad.x, groundY + alt, pad.z);
        flame.visible = alt > 0.6;
        flame.scale.set(1, 0.85 + Math.random() * 0.35, 1);
        const hot = new THREE.Color(3.2, 1.5, 0.45);
        const dCol = new THREE.Color(0xd8b8a0);
        for (let k = 0; k < 4; k++) {
          this._vPos.set(pad.x + (Math.random() - 0.5) * 2.5, groundY + alt + 3, pad.z + (Math.random() - 0.5) * 2.5);
          this._vVel.set((Math.random() - 0.5) * 8, -28 - Math.random() * 20, (Math.random() - 0.5) * 8);
          this.fire.emit(this._vPos, this._vVel, hot, 2.8, 0.65, 0.65, 5);
          if (alt < 75) {
            const a = Math.random() * 6.28;
            const v = 10 + Math.random() * 22;
            this._vPos.set(pad.x + Math.cos(a) * 4, groundY + 1, pad.z + Math.sin(a) * 4);
            this._vVel.set(Math.cos(a) * v, 1.5 + Math.random() * 3, Math.sin(a) * v);
            this.dust.emit(this._vPos, this._vVel, dCol, 5.2, 0.55, 4.2, 6, -0.2);
          }
        }
        if (this.cutT > dur + 1.8) this.skipCutscene();
      }
    }

    // auto-trigger Ares III arrival cutscene once Pip's rhyme finishes
    if (this.pendingShip3 && playing && !this.audio.isSinging() && this.stage === 6) {
      this.pendingShip3 = false;
      this.startCutscene("ship3");
    }

    // companion scout drone Luma orbits overhead
    this.drone.rotorA.rotation.y += dt * 38;
    this.drone.rotorB.rotation.y -= dt * 38;
    const dAng = this.elapsed * 0.7;
    const dx = px + Math.cos(dAng) * 5.2 + Math.sin(this.heading) * 2.8;
    const dz = pz + Math.sin(dAng) * 5.2 + Math.cos(this.heading) * 2.8;
    const dy = Math.max(this.pos.y + 5.6, heightAt(dx, dz) + 4.8) + Math.sin(this.elapsed * 2.1) * 0.45;
    this.drone.root.position.lerp(this._vPos.set(dx, dy, dz), 1 - Math.exp(-dt * 3.5));
    this.drone.root.rotation.y = Math.atan2(px - dx, pz - dz);
    this.drone.root.rotation.z = Math.sin(this.elapsed * 1.6) * 0.08;
    this.drone.eye.emissiveIntensity = 2.4 + Math.sin(this.elapsed * 5) * 0.8;

    // autonomous cargo bots rolling around Ares Base
    for (const cb of this.cargoBots) {
      const o = cb.model.root;
      if (Math.hypot(o.position.x - px, o.position.z - pz) > 220) continue;
      if (cb.wait > 0) cb.wait -= dt;
      else {
        const ddx = cb.goalX - o.position.x;
        const ddz = cb.goalZ - o.position.z;
        const dd = Math.hypot(ddx, ddz);
        if (dd < 0.8) {
          cb.wait = 1.5 + Math.random() * 3.5;
          cb.goalX = cb.homeX + (Math.random() - 0.5) * 24;
          cb.goalZ = cb.homeZ + (Math.random() - 0.5) * 24;
        } else {
          o.position.x += (ddx / dd) * dt * 2.4;
          o.position.z += (ddz / dd) * dt * 2.4;
          o.rotation.y = Math.atan2(ddx, ddz);
          cb.model.wheels.forEach((w) => (w.rotation.x += dt * 7.5));
        }
      }
      cb.model.arms.rotation.x = Math.sin(this.elapsed * 2.2) * 0.14;
      o.position.y = heightAt(o.position.x, o.position.z);
      if (playing) {
        const sdx = px - o.position.x;
        const sdz = pz - o.position.z;
        const sd = Math.hypot(sdx, sdz);
        const minD = 2.6;
        if (sd < minD && sd > 0.001) {
          const push = (minD - sd) * 0.5;
          o.position.x -= (sdx / sd) * push;
          o.position.z -= (sdz / sd) * push;
          this.pos.x += (sdx / sd) * push;
          this.pos.z += (sdz / sd) * push;
        }
      }
    }

    // blink stranded field bots
    this.lostBots.forEach((b, i) => {
      if (b.rescued) {
        b.model.lamp.emissiveIntensity = 2.6 + Math.sin(this.elapsed * 3 + i) * 0.6;
        b.model.arms.rotation.x = -0.25 + Math.sin(this.elapsed * 3 + i) * 0.25;
      } else {
        b.model.lamp.emissiveIntensity = Math.sin(this.elapsed * 5 + i) > 0.35 ? 4.5 : 0.2;
      }
    });

    // patrol sentinel drones & EMP stun logic
    this.sentinelZapT -= dt;
    for (const st of this.sentinels) {
      if (st.stun > 0) {
        st.stun -= dt;
        st.model.eye.emissive.setHex(0x2898ff);
        st.model.cone.color.setHex(0x2898ff);
        st.model.cone.opacity = 0.08;
        st.model.root.rotation.z = Math.sin(this.elapsed * 18) * 0.14;
        st.model.root.position.y = heightAt(st.x, st.z) + 5.8 + Math.sin(this.elapsed * 4) * 0.4;
        continue;
      }
      st.phase += st.speed * dt;
      st.x = st.cx + Math.cos(st.phase) * st.r;
      st.z = st.cz + Math.sin(st.phase) * st.r;
      const sy = heightAt(st.x, st.z) + 9.2 + Math.sin(this.elapsed * 2 + st.cx) * 0.6;
      st.model.root.position.set(st.x, sy, st.z);
      st.model.root.rotation.set(0, -st.phase + (st.speed > 0 ? Math.PI : 0), 0);
      st.model.ring.rotation.y += dt * 3;
      st.model.eye.emissive.setHex(0xff2b2b);
      st.model.cone.color.setHex(0xff2a2a);
      st.model.cone.opacity = 0.16;

      if (playing && Math.hypot(px - st.x, pz - st.z) < 8.5) {
        this.integrity = Math.max(1, this.integrity - dt * 9);
        if (this.sentinelZapT <= 0) {
          this.sentinelZapT = 0.65;
          this.audio.beep("alert");
          this.say("Spark", "Sentinel scan hit! Press F to fire an EMP pulse and disable it!");
        }
      }
    }

    // periodic distant Starship orbital flyby streak across the Martian sky
    this.flybyT -= dt;
    if (this.flybyT <= 0) {
      this.flybyT = 36 + Math.random() * 24;
      this.flyby.visible = true;
      this.flyby.position.set(px + (Math.random() - 0.5) * 1400 - 1100, 620 + Math.random() * 260, pz - 1200 + Math.random() * 800);
      this.flyby.rotation.set(0.18, 0.25, -1.28);
    }
    if (this.flyby.visible) {
      this.flyby.position.x += dt * 320;
      this.flyby.position.y -= dt * 38;
      if (this.flyby.position.x > px + 1800) this.flyby.visible = false;
    }
  }

  drawMap(ctx: CanvasRenderingContext2D, size: number, span: number) {
    const full = span >= HALF * 2;
    const cx = full ? 0 : this.pos.x, cz = full ? 0 : this.pos.z;
    const k = size / span;
    const tx = (x: number) => size / 2 + (x - cx) * k;
    const tz = (z: number) => size / 2 + (z - cz) * k;
    ctx.fillStyle = "#2a130c";
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(this.mapCanvas, tx(-HALF), tz(-HALF), HALF * 2 * k, HALF * 2 * k);
    const dot = (x: number, z: number, col: string, r: number, label?: string) => {
      let X = tx(x), Z = tz(z);
      if (!full) {
        X = clamp(X, 7, size - 7);
        Z = clamp(Z, 7, size - 7);
      }
      ctx.beginPath();
      ctx.arc(X, Z, r, 0, 7);
      ctx.fillStyle = col;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#000a";
      ctx.stroke();
      if (label && full) {
        ctx.font = "600 12px system-ui";
        ctx.textAlign = "center";
        ctx.strokeText(label, X, Z - 9);
        ctx.fillStyle = "#fff";
        ctx.fillText(label, X, Z - 9);
      }
    };
    SITES.pods.forEach((p) => dot(p.x, p.z, "#35c9ff", 4, "Supply pod"));
    this.relays.forEach((rl) => dot(rl.x, rl.z, rl.online ? "#28ffb8" : "#ff8a3d", 4.5, rl.name));
    this.lostBots.forEach((b) => dot(b.x, b.z, b.rescued ? "#35ffcf" : "#ffd23d", 4, b.name));
    this.sentinels.forEach((s) => dot(s.x, s.z, s.stun > 0 ? "#3ba8ff" : "#ff3b3b", 3.5));
    VENTS.forEach((v) => dot(v.x, v.z, "#9bd9f2", 2.5));
    dot(SITES.crash.x, SITES.crash.z, "#ff7828", 4.5, "Crash site");
    if (this.ship2Landed) dot(SITES.starship2.x, SITES.starship2.z, "#d8f0ff", 4.5, "Ares II");
    if (this.ship3Landed) dot(SITES.starship3.x, SITES.starship3.z, "#d8f0ff", 4.5, "Ares III");
    this.finds.filter((f) => f.got).forEach((f) => dot(f.x, f.z, "#aaa", 3));
    dot(0, 0, "#fff", 6, "Ares Base");
    if (full) {
      dot(600, 870, "#0000", 1, "Valles Spark");
      dot(SITES.ice.x, SITES.ice.z, "#0000", 1, "Frost Crater");
      dot(-900, 330, "#0000", 1, "Glass Dunes");
      dot(SITES.crash.x, SITES.crash.z - 150, "#0000", 1, "Geyser Caldera");
      dot(SITES.chute.x, SITES.chute.z, "#0000", 1, "Parachute");
    }
    this.objective().targets.forEach((t) => dot(t.x, t.z, "#3dffc0", 5.5, t.name));
    ctx.save();
    ctx.translate(tx(this.pos.x), tz(this.pos.z));
    ctx.rotate(Math.PI - this.heading);
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(6, 7);
    ctx.lineTo(0, 3);
    ctx.lineTo(-6, 7);
    ctx.closePath();
    ctx.fillStyle = "#ffd23d";
    ctx.fill();
    ctx.strokeStyle = "#000";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }
}
