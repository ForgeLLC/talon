import { frameInterval } from "./devicePolicy";
import * as T from "three";
import { SVGLoader } from "three/examples/jsm/loaders/SVGLoader.js";
import source from "../assets/mark-white.svg?raw";

export function createScene(
  host: HTMLDivElement,
  intro: boolean,
  signal: {
    active: boolean;
    paused: boolean;
    skip: boolean;
    mini?: boolean;
    activity?: "listen" | "work" | "speak";
    refresh?: () => void;
  },
  ready: () => void,
  finish: () => void,
) {
  const renderer = new T.WebGLRenderer({
    alpha: true,
    antialias: true,
    powerPreference: "low-power",
  });
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 3000);
  camera.position.z = 1500;
  let width = 0,
    height = 0,
    anchor = 0,
    size = 0,
    dirty = true;
  const metal = new T.ShaderMaterial({
    uniforms: { time: { value: 0 } },
    vertexShader: `
varying vec3 n;
varying vec2 p;
void main(){
  n=normalMatrix*normal;
  p=position.xy;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}`,
    fragmentShader: `
varying vec3 n;
varying vec2 p;
uniform float time;
void main(){
  vec3 N=normalize(n);
  float d=dot(p,vec2(.49,.83))+N.x*.41+N.y*.36+.08*sin(time);
  float shine=exp(-pow(abs(d-.05),2.)*62.);
  float rim=pow(1.-abs(N.z),1.4);
  vec3 silver=mix(vec3(.30,.56,.92),vec3(.95,.985,1.),.5+.5*sin(10.*d-1.3));
  silver+=shine*.19;
  silver=mix(silver,vec3(.08,.21,.51),rim*.93);
  silver+=rim*pow(max(0.,dot(N,normalize(vec3(-.6,.75,.2)))),5.)*1.8;
  silver+=.38*exp(-pow(abs(p.x+p.y*.3-.87*sin(time*.56)),2.)*160.);
  gl_FragColor=vec4(silver,1.);
}`,
  });
  const logo = new T.Group();
  const pieces = new SVGLoader().parse(source).paths.map((path) => {
    const shapes = SVGLoader.createShapes(path);
    const g = new T.ExtrudeGeometry(shapes, {
      depth: 72,
      bevelEnabled: true,
      bevelSize: 7,
      bevelThickness: 10,
      bevelSegments: 4,
      curveSegments: 3,
    });
    g.translate(-512, -512, -36);
    g.rotateX(Math.PI);
    g.scale(0.001, 0.001, 0.001);
    const part = new T.Mesh(g, metal);
    logo.add(part);
    return part;
  });
  scene.add(logo);
  const uniforms = {
    time: { value: 0 },
    offset: { value: 0 },
    aspect: { value: 1 },
    power: { value: 0 },
    fade: { value: 0 },
    density: { value: 1 },
  };
  const water = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    vertexShader: `
uniform float offset,time,aspect,power,density;
varying float alpha;
void main(){
float x=position.x, k=position.y, t=time*.41;
float side=smoothstep(.055,.91,abs(x));
float wave=sin(x*5.3+t+k*2.0)*.134+sin(x*9.-t*.71+k*3.2)*.071;
float h=(k-.5)*.40+wave*(.8+power*.45)+.046*cos(x*15.+k*1.4+t);
h*=.42+.65*side;
h+=.055*sin(6.*x-t);
alpha=(.08+.92*side)*(.19+.81*pow(sin(k*3.14159),2.))*(.6+.4*cos(x*4.+t+k*3.));
gl_Position=vec4(x,offset+h*min(1.4,aspect),.9,1.);
gl_PointSize=density*(1.+.6*alpha);
}`,
    fragmentShader: `uniform float fade; varying float alpha;
void main(){ gl_FragColor=vec4(.26,.58,1.,alpha*fade*.77); }`,
  });
  const coords = [];
  if (!intro && !signal.mini)
    for (let j = 0; j < 48; j++)
      for (let i = 0; i <= 620; i++) coords.push(i / 310 - 1, j / 48, 0);
  const dots = new T.BufferGeometry();
  dots.setAttribute("position", new T.Float32BufferAttribute(coords, 3));
  const wave = new T.Points(dots, water);
  wave.frustumCulled = false;
  if (!intro && !signal.mini) scene.add(wave);
  const el = host.parentElement!.querySelector(".anchor")!;
  function resize() {
    width = host.clientWidth;
    height = host.clientHeight;
    if (!width || !height) return;
    const box = el.getBoundingClientRect();
    anchor =
      height / 2 -
      (box.top + box.height / 2 - host.getBoundingClientRect().top);
    size = box.height;
    const dpi = Math.min(devicePixelRatio, signal.mini ? 1.5 : 1.25);
    renderer.setPixelRatio(dpi);
    renderer.setSize(width, height, false);
    camera.left = -width / 2;
    camera.right = width / 2;
    camera.top = height / 2;
    camera.bottom = -height / 2;
    camera.updateProjectionMatrix();
    uniforms.aspect.value = width / height;
    uniforms.density.value = dpi;
    dirty = true;
    signal.refresh?.();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  observer.observe(el);
  host.append(renderer.domElement);
  resize();
  let wake = 0,
    raf = 0,
    previous = -100,
    x = 0,
    y = 0,
    angleX = 0,
    angleY = 0,
    elapsed = 0,
    done = !intro;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let inView = true;
  function move(e: PointerEvent) {
    if (!signal.active) return;
    x = e.clientX / innerWidth - 0.5;
    y = e.clientY / innerHeight - 0.5;
  }
  const ease = (v: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, v)), 3);
  const start = performance.now();
  function frame(now: number) {
    const paused = reduced.matches || signal.paused;
    if (!inView || document.hidden || !width || !height) return;
    const animate = !paused && (!done || signal.active);
    if (!dirty && !animate) return;
    const interval = done
      ? Math.max(signal.mini ? 65 : 50, frameInterval(signal.active, paused, 0))
      : 32;
    if (animate)
      wake = window.setTimeout(() => {
        raf = requestAnimationFrame(frame);
      }, interval - 4);
    dirty = false;
    const dt = Math.min(60, now - previous) * 0.001;
    previous = now;
    elapsed += dt;
    const t = done || paused || signal.skip ? 3 : (now - start) / 1000;
    const settle = ease((t - 1.16) / 0.78);
    if (!done && t >= 1.94) {
      done = true;
      finish();
    }
    angleX += (x - angleX) * 0.09;
    angleY += (y - angleY) * 0.09;
    const breathe = signal.active ? Math.sin(elapsed * 5) * 0.055 : 0;
    logo.scale.setScalar(size * (1.36 - 0.36 * settle + breathe));
    logo.position.y = anchor + 3 * Math.sin(elapsed * 1.2);
    logo.rotation.set(
      0.11 * Math.sin(elapsed) + angleY * 0.34,
      0.17 * Math.cos(elapsed * 0.8) + angleX * 0.54,
      0.035 * Math.sin(elapsed * 0.8),
    );
    if (signal.mini && animate) {
      const work = signal.activity === "work",
        speech = signal.activity === "speak";
      logo.position.y = anchor + (speech ? Math.sin(elapsed * 9) : 0);
      logo.rotation.set(
        0,
        work ? Math.sin(elapsed * 3.4) * 0.46 : 0,
        work ? 0.065 * Math.cos(elapsed * 3.4) : 0,
      );
      logo.scale.setScalar(
        size * (1 + 0.048 * Math.sin(elapsed * (speech ? 10 : 4))),
      );
    }
    if (done && !signal.active) {
      logo.rotation.set(0, 0, 0);
      logo.position.y = anchor;
    }
    pieces.forEach((piece, i) => {
      const a = 1 - ease((t - 0.06 - i * 0.14) / 0.85);
      piece.position.set((i ? 0.53 : -0.44) * a, (i ? -0.48 : 0.41) * a, 0);
      piece.rotation.set(
        0.4 * a,
        (i ? 1 : -1) * 1.52 * a,
        (i ? -0.6 : 0.55) * a,
      );
    });
    metal.uniforms.time.value = elapsed * 1.22;
    uniforms.offset.value = (logo.position.y * 2) / height;
    uniforms.time.value = elapsed;
    uniforms.power.value = signal.active ? 1 : 0;
    uniforms.fade.value = 0.25 + 0.75 * settle;
    renderer.render(scene, camera);
  }
  window.addEventListener("pointermove", move);
  function refresh() {
    clearTimeout(wake);
    cancelAnimationFrame(raf);
    dirty = true;
    if (!document.hidden && inView) raf = requestAnimationFrame(frame);
  }
  signal.refresh = refresh;
  const visibility = new IntersectionObserver((entries) => {
    inView = !!entries[0]?.isIntersecting;
    refresh();
  });
  visibility.observe(host);
  document.addEventListener("visibilitychange", refresh);
  reduced.addEventListener("change", refresh);
  frame(start);
  ready();
  return () => {
    clearTimeout(wake);
    cancelAnimationFrame(raf);
    signal.refresh = undefined;
    visibility.disconnect();
    document.removeEventListener("visibilitychange", refresh);
    reduced.removeEventListener("change", refresh);
    observer.disconnect();
    window.removeEventListener("pointermove", move);
    pieces.forEach((p) => p.geometry.dispose());
    metal.dispose();
    water.dispose();
    dots.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  };
}
