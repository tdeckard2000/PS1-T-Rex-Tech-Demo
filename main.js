import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const WIDTH = 320;
const HEIGHT = 240;
const canvas = document.querySelector('#screen');
const resetButton = document.querySelector('#reset');
const helpToggle = document.querySelector('#help-toggle');
const controlsHelp = document.querySelector('#controls-help');

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: false,
  alpha: false,
  powerPreference: 'high-performance'
});
renderer.setPixelRatio(1);
renderer.setSize(WIDTH, HEIGHT, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.BasicShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);

const camera = new THREE.PerspectiveCamera(32, WIDTH / HEIGHT, 0.1, 100);
camera.position.set(0, 2.8, 8);
camera.lookAt(0, 0.05, 0);

const ambient = new THREE.AmbientLight(0xffffff, 0.76);
scene.add(ambient);

const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
keyLight.position.set(-3.5, 7, -4.5);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(256, 256);
keyLight.shadow.camera.left = -8;
keyLight.shadow.camera.right = 8;
keyLight.shadow.camera.top = 8;
keyLight.shadow.camera.bottom = -8;
keyLight.shadow.bias = -0.001;
scene.add(keyLight);

const intro = new THREE.Group();
intro.visible = false;
scene.add(intro);

const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(24, 24),
  new THREE.MeshLambertMaterial({ color: 0x25252a, flatShading: true })
);
floor.rotation.x = -Math.PI / 2;
floor.position.y = -0.82;
floor.receiveShadow = true;
intro.add(floor);

const primitiveMaterial = new THREE.MeshLambertMaterial({
  color: 0xb7b7bd,
  flatShading: true
});
const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.72, 12, 8), primitiveMaterial);
const cube = new THREE.Mesh(new THREE.BoxGeometry(1.22, 1.22, 1.22), primitiveMaterial);
const pyramid = new THREE.Mesh(new THREE.TetrahedronGeometry(0.92, 0), primitiveMaterial);
for (const [shape, y] of [[sphere, -0.1], [cube, -0.21], [pyramid, 0.1]]) {
  shape.position.y = y;
  shape.castShadow = true;
  shape.receiveShadow = true;
  shape.visible = false;
  intro.add(shape);
}

const sceneTarget = new THREE.WebGLRenderTarget(WIDTH, HEIGHT, {
  format: THREE.RGBAFormat,
  type: THREE.UnsignedByteType,
  minFilter: THREE.NearestFilter,
  magFilter: THREE.NearestFilter,
  depthBuffer: true,
  stencilBuffer: false
});

const postScene = new THREE.Scene();
const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const postMaterial = new THREE.ShaderMaterial({
  uniforms: { tScene: { value: sceneTarget.texture } },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: `
    #include <common>
    uniform sampler2D tScene;
    varying vec2 vUv;

    float bayer4(vec2 p) {
      float x = mod(p.x, 4.0);
      float y = mod(p.y, 4.0);
      if (y < 1.0) {
        if (x < 1.0) return 0.0;
        if (x < 2.0) return 8.0;
        if (x < 3.0) return 2.0;
        return 10.0;
      }
      if (y < 2.0) {
        if (x < 1.0) return 12.0;
        if (x < 2.0) return 4.0;
        if (x < 3.0) return 14.0;
        return 6.0;
      }
      if (y < 3.0) {
        if (x < 1.0) return 3.0;
        if (x < 2.0) return 11.0;
        if (x < 3.0) return 1.0;
        return 9.0;
      }
      if (x < 1.0) return 15.0;
      if (x < 2.0) return 7.0;
      if (x < 3.0) return 13.0;
      return 5.0;
    }

    void main() {
      vec3 color = texture2D(tScene, vUv).rgb;
      float dither = (bayer4(gl_FragCoord.xy) - 7.5) / 16.0;
      color = floor(color * 31.0 + dither + 0.5) / 31.0;
      gl_FragColor = vec4(color, 1.0);
      #include <colorspace_fragment>
    }
  `,
  depthTest: false,
  depthWrite: false,
  toneMapped: false
});
const postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMaterial);
postScene.add(postQuad);

let rex = null;
let mixer = null;
let walkAction = null;
let roarAction = null;
let activeAction = null;
let headBone = null;
let mode = 'loading';
let visualEffectsEnabled = true;
let elapsed = 0;
let glareStart = -1;
let rexBasePosition = new THREE.Vector3();
let rexBaseYaw = 0;
let rexApproachStart = -1;
let lastFrame = performance.now();
const frameDuration = 1000 / 30;
const eggs = [];
const previousButtons = new Map();
const keysDown = new Set();
const glareOffset = new THREE.Quaternion();
const lastGlareOffset = new THREE.Quaternion();
let glareOffsetApplied = false;
const glareEuler = new THREE.Euler();

function setIntroCamera() {
  camera.position.set(0, 2.8, 8);
  camera.lookAt(0, 0.05, 0);
  camera.updateProjectionMatrix();
}

function setRexCamera(bounds) {
  const size = bounds.getSize(new THREE.Vector3());
  const target = new THREE.Vector3(0, size.y * 0.49, 0);
  // Face the dinosaur head-on so its opening walk comes toward the screen.
  camera.position.copy(target).add(new THREE.Vector3(0, 2.1, 10.5));
  camera.lookAt(target);
  camera.updateProjectionMatrix();
}

function tuneMaterials(root) {
  root.traverse((object) => {
    if (!object.isMesh) return;
    object.frustumCulled = false;
    object.castShadow = false;
    object.receiveShadow = false;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (!material) continue;
      material.flatShading = true;
      material.roughness = 1;
      material.metalness = 0;
      material.toneMapped = false;
      if (material.map) {
        material.map.colorSpace = THREE.SRGBColorSpace;
        material.map.magFilter = THREE.NearestFilter;
        material.map.minFilter = THREE.NearestFilter;
        material.map.generateMipmaps = false;
        material.map.anisotropy = 1;
        material.map.needsUpdate = true;
      }
      material.needsUpdate = true;
    }
  });
}

function beginWalk() {
  if (!walkAction || mode !== 'rex') return;
  if (activeAction === walkAction && walkAction.isRunning()) return;
  if (activeAction) activeAction.fadeOut(0.12);
  walkAction.reset();
  walkAction.setLoop(THREE.LoopRepeat, Infinity);
  walkAction.clampWhenFinished = false;
  walkAction.fadeIn(0.12).play();
  activeAction = walkAction;
}

function roar() {
  if (!roarAction || mode !== 'rex') return;
  if (activeAction) activeAction.fadeOut(0.1);
  roarAction.reset();
  roarAction.setLoop(THREE.LoopOnce, 1);
  roarAction.clampWhenFinished = true;
  roarAction.fadeIn(0.1).play();
  activeAction = roarAction;
}

function glare() {
  if (mode !== 'rex') return;
  beginWalk();
  glareStart = elapsed;
}

function poopEgg() {
  if (!rex || mode !== 'rex') return;
  const material = new THREE.MeshLambertMaterial({
    color: 0xd5b06c,
    transparent: true,
    opacity: 1,
    flatShading: true
  });
  const egg = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), material);
  egg.scale.set(0.82, 1.15, 0.82);
  const heading = new THREE.Vector3(Math.sin(rex.rotation.y), 0, Math.cos(rex.rotation.y));
  egg.position.copy(rex.position).addScaledVector(heading, -0.65);
  egg.position.y += 0.42;
  egg.rotation.z = (Math.random() - 0.5) * 0.5;
  egg.userData.age = 0;
  egg.userData.velocity = new THREE.Vector3(
    heading.x * -0.35 + (Math.random() - 0.5) * 0.25,
    1.1 + Math.random() * 0.35,
    heading.z * -0.35 + (Math.random() - 0.5) * 0.25
  );
  scene.add(egg);
  eggs.push(egg);
}

function updateEggs(delta) {
  for (let index = eggs.length - 1; index >= 0; index -= 1) {
    const egg = eggs[index];
    egg.userData.age += delta;
    egg.userData.velocity.y -= 3.2 * delta;
    egg.position.addScaledVector(egg.userData.velocity, delta);
    if (egg.position.y < 0.22) {
      egg.position.y = 0.22;
      egg.userData.velocity.set(0, 0, 0);
    }
    egg.rotation.x += delta * 1.8;
    if (egg.userData.age > 4) {
      egg.material.opacity = Math.max(0, 1 - (egg.userData.age - 4) / 1.2);
    }
    if (egg.userData.age >= 5.2) {
      scene.remove(egg);
      egg.geometry.dispose();
      egg.material.dispose();
      eggs.splice(index, 1);
    }
  }
}

function enterRex() {
  if (!rex || mode === 'rex') return;
  mode = 'rex';
  intro.visible = false;
  rex.visible = true;
  canvas.classList.remove('rex-fade-in');
  void canvas.offsetWidth;
  canvas.classList.add('rex-fade-in');
  setRexCamera(new THREE.Box3().setFromObject(rex));
  rex.rotation.y = 0;
  rex.position.copy(rexBasePosition);
  rex.position.z -= 3.2;
  rexApproachStart = elapsed;
  beginWalk();
}

function restartDemo() {
  elapsed = 0;
  glareStart = -1;
  rexApproachStart = -1;
  if (headBone && glareOffsetApplied) headBone.quaternion.multiply(lastGlareOffset.clone().invert());
  glareOffsetApplied = false;
  lastGlareOffset.identity();
  activeAction = null;
  controlsHelp.classList.remove('is-visible');
  canvas.classList.remove('rex-fade-in');
  controlsHelp.setAttribute('aria-hidden', 'true');
  helpToggle.setAttribute('aria-expanded', 'false');
  if (mixer) mixer.stopAllAction();
  if (rex) {
    rex.visible = false;
    rex.position.copy(rexBasePosition);
    rex.rotation.y = rexBaseYaw;
  }
  intro.visible = true;
  mode = rex ? 'intro' : 'loading';
  setIntroCamera();
  sphere.visible = false;
  cube.visible = false;
  pyramid.visible = false;
}

resetButton.addEventListener('click', restartDemo);
helpToggle.addEventListener('click', () => {
  const visible = controlsHelp.classList.toggle('is-visible');
  controlsHelp.setAttribute('aria-hidden', String(!visible));
  helpToggle.setAttribute('aria-expanded', String(visible));
});

window.addEventListener('keydown', (event) => {
  if (event.repeat) return;
  const key = event.key.toLowerCase();
  if (key === 'v') {
    visualEffectsEnabled = !visualEffectsEnabled;
    return;
  }
  if (key === 'q') {
    poopEgg();
    return;
  }
  if (mode !== 'rex') return;
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'w', 'a', 's', 'd'].includes(key)) {
    event.preventDefault();
    keysDown.add(key);
  } else if (event.code === 'Space') {
    event.preventDefault();
    roar();
  } else if (key === 'g') {
    glare();
  }
});

window.addEventListener('keyup', (event) => {
  keysDown.delete(event.key.toLowerCase());
});

function pollGamepad() {
  if (mode !== 'rex' || !navigator.getGamepads) return { x: 0, y: 0 };
  const pads = navigator.getGamepads();
  let moveX = 0;
  let moveY = 0;
  for (const pad of pads) {
    if (!pad) continue;
    const previous = previousButtons.get(pad.index) || [];
    const pressed = (index) => Boolean(pad.buttons[index]?.pressed);
    const deadzone = 0.25;
    const axisX = Math.abs(pad.axes[0] || 0) > deadzone ? pad.axes[0] : 0;
    const axisY = Math.abs(pad.axes[1] || 0) > deadzone ? pad.axes[1] : 0;
    moveX = axisX || (pressed(15) ? 1 : pressed(14) ? -1 : moveX);
    moveY = axisY || (pressed(12) ? -1 : pressed(13) ? 1 : moveY);
    if (pressed(0) && !previous[0]) roar();
    if (pressed(1) && !previous[1]) glare();
    previousButtons.set(pad.index, pad.buttons.map((button) => button.pressed));
  }
  return { x: moveX, y: moveY };
}

function updateMovement(delta, gamepad) {
  if (!rex || mode !== 'rex') return;
  const left = keysDown.has('a') || keysDown.has('arrowleft');
  const right = keysDown.has('d') || keysDown.has('arrowright');
  const forward = keysDown.has('w') || keysDown.has('arrowup');
  const backward = keysDown.has('s') || keysDown.has('arrowdown');
  const turn = THREE.MathUtils.clamp((right ? 1 : 0) - (left ? 1 : 0) + gamepad.x, -1, 1);
  const stride = THREE.MathUtils.clamp((forward ? 1 : 0) - (backward ? 1 : 0) - gamepad.y, -1, 1);
  if (!turn && !stride) return;

  if (activeAction !== roarAction || !roarAction?.isRunning()) beginWalk();
  rex.rotation.y -= turn * delta * 1.15;
  const heading = new THREE.Vector3(Math.sin(rex.rotation.y), 0, Math.cos(rex.rotation.y));
  rex.position.addScaledVector(heading, stride * delta * 1.05);
  rex.position.x = THREE.MathUtils.clamp(rex.position.x, rexBasePosition.x - 2.6, rexBasePosition.x + 2.6);
  rex.position.z = THREE.MathUtils.clamp(rex.position.z, rexBasePosition.z - 2.6, rexBasePosition.z + 2.6);
}

function updateIntro(time) {
  sphere.visible = time < 1.35;
  cube.visible = time >= 1.35 && time < 2.7;
  pyramid.visible = time >= 2.7 && time < 4.05;
  sphere.rotation.set(time * 0.25, time * 0.5, time * 0.12);
  cube.rotation.set(time * 0.3, time * 0.55, time * 0.2);
  pyramid.rotation.set(time * 0.4, time * 0.5, 0);
}

function updateGlare() {
  if (!headBone || glareStart < 0) return;
  const progress = (elapsed - glareStart) / 1.5;
  if (progress >= 1) {
    glareStart = -1;
    return;
  }
  const envelope = Math.sin(Math.PI * progress);
  glareEuler.set(-0.2 * envelope, Math.sin(progress * Math.PI * 3) * 0.58 * envelope, 0);
  glareOffset.setFromEuler(glareEuler);
  headBone.quaternion.multiply(glareOffset);
  lastGlareOffset.copy(glareOffset);
  glareOffsetApplied = true;
}

function renderFrame(now) {
  requestAnimationFrame(renderFrame);
  if (now - lastFrame < frameDuration) return;
  const delta = Math.min((now - lastFrame) / 1000, 0.1);
  lastFrame = now;
  elapsed += delta;

  if (mode === 'intro') {
    updateIntro(elapsed);
    if (elapsed >= 4.25) enterRex();
  }
  if (mode === 'rex' && rexApproachStart >= 0) {
    const progress = THREE.MathUtils.clamp((elapsed - rexApproachStart) / 2.6, 0, 1);
    const eased = progress * progress * (3 - 2 * progress);
    rex.position.z = rexBasePosition.z - 3.2 * (1 - eased);
    if (progress >= 1) rexApproachStart = -1;
  }
  if (headBone && glareOffsetApplied) {
    headBone.quaternion.multiply(lastGlareOffset.clone().invert());
    lastGlareOffset.identity();
    glareOffsetApplied = false;
  }
  if (mixer && mode === 'rex') mixer.update(1 / 30);
  updateGlare();
  updateMovement(delta, pollGamepad());
  updateEggs(delta);

  if (visualEffectsEnabled) {
    renderer.setRenderTarget(sceneTarget);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(postScene, postCamera);
  } else {
    renderer.setRenderTarget(null);
    renderer.clear();
    renderer.render(scene, camera);
  }
}

const loader = new GLTFLoader();
loader.load(
  'assets/trex-demo.glb',
  (gltf) => {
    rex = gltf.scene;
    tuneMaterials(rex);
    scene.add(rex);

    rex.updateMatrixWorld(true);
    const rawBounds = new THREE.Box3().setFromObject(rex);
    const rawCenter = rawBounds.getCenter(new THREE.Vector3());
    rex.position.x -= rawCenter.x;
    rex.position.y -= rawBounds.min.y;
    rex.position.z -= rawCenter.z;
    rexBasePosition.copy(rex.position);
    rexBaseYaw = rex.rotation.y;
    rex.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(rex);
    setRexCamera(bounds);

    rex.visible = false;
    mixer = new THREE.AnimationMixer(rex);
    walkAction = mixer.clipAction(THREE.AnimationClip.findByName(gltf.animations, 'Walk'));
    roarAction = mixer.clipAction(THREE.AnimationClip.findByName(gltf.animations, 'Roar'));
    rex.traverse((object) => {
      if (object.isBone && object.name === 'Head') headBone = object;
    });
    mixer.addEventListener('finished', (event) => {
      if (event.action === roarAction && mode === 'rex') beginWalk();
    });
    mode = 'intro';
    intro.visible = true;
    elapsed = 0;
  },
  undefined,
  (error) => {
    console.error('Could not load the original T. rex model.', error);
  }
);

requestAnimationFrame(renderFrame);
