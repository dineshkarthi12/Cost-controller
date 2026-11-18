/**
 * Real-time 3D background of the login page: a procedural architectural city whose buildings rise out of
 * the ground (GSAP timeline), their edges lighting up as they rise, then settling with lit windows.
 * Everything is drawn behind the HTML page; it never takes pointer events from the login form.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import gsap from 'gsap';
import * as THREE from 'three';
import { BLUEPRINT, buildCity, CAMERA, HERO, type Building, type Tone } from './cityLayout';

export const COLORS = {
  background: '#061633',
  building: '#0A2047',
  outline: '#28518A',
  teal: '#19B6B5',
  orange: '#E65B35',
};

const TONE: Record<Tone, { base: string; edge: string; edgeBoost: number; lit: number }> = {
  navy: { base: COLORS.building, edge: COLORS.outline, edgeBoost: 1, lit: 0.32 },
  glass: { base: '#0d2a5a', edge: '#3a6fb8', edgeBoost: 1.1, lit: 0.42 },
  concrete: { base: '#1b2a45', edge: COLORS.outline, edgeBoost: 0.8, lit: 0.5 },
  teal: { base: '#13707c', edge: COLORS.teal, edgeBoost: 2.6, lit: 0.6 },
  orange: { base: '#6a2a18', edge: COLORS.orange, edgeBoost: 2.6, lit: 0.65 },
};

/** Standard material extended with procedural windows, floor bands and glowing architectural edges. */
function useBuildingMaterial() {
  const uniforms = useMemo(() => ({ uTime: { value: 0 } }), []);
  const material = useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.35, metalness: 0.45 });
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = uniforms.uTime;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute vec3 aSize; attribute vec3 aEdge; attribute float aProg; attribute float aSeed; attribute float aLit;
          varying vec3 vLocal; varying vec3 vSize; varying vec3 vObjN; varying vec3 vEdge; varying float vProg; varying float vSeed; varying float vLit;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vLocal = position * aSize; vSize = aSize; vObjN = normal; vEdge = aEdge; vProg = aProg; vSeed = aSeed; vLit = aLit;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;
          varying vec3 vLocal; varying vec3 vSize; varying vec3 vObjN; varying vec3 vEdge; varying float vProg; varying float vSeed; varying float vLit;
          float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          vec3 L = vLocal; vec3 S = vSize;
          float ex = 0.5 * S.x - abs(L.x);
          float ez = 0.5 * S.z - abs(L.z);
          float ey = S.y - L.y;
          float th = 0.11 + 0.0015 * S.y;
          float edge = max(step(ex, th) * step(ez, th), max(step(ex, th), step(ez, th)) * step(ey, th));
          // Edges light up as the building rises, peak near the top of the rise, then settle to a restrained glow.
          float glow = 0.12 + 1.1 * vProg - 0.62 * smoothstep(0.8, 1.0, vProg);
          float side = 1.0 - step(0.5, abs(vObjN.y));
          // Floor bands
          float band = side * (1.0 - step(0.07, fract(L.y / 1.9))) * 0.5;
          // Windows on the facades
          float u = abs(vObjN.x) > 0.5 ? L.z : L.x;
          vec2 cell = vec2(floor(u / 1.3), floor(L.y / 1.9));
          vec2 f = vec2(fract(u / 1.3), fract(L.y / 1.9));
          float win = side * step(0.16, f.x) * step(f.x, 0.84) * step(0.22, f.y) * step(f.y, 0.82) * step(1.4, L.y) * step(0.5, ex + ez);
          float rnd = hash12(cell + vSeed + vObjN.xz * 7.0);
          float flick = hash12(cell + floor(uTime * 0.07 + rnd * 9.0));
          float lit = win * step(1.0 - vLit * smoothstep(0.65, 1.0, vProg), mix(rnd, flick, 0.25));
          vec3 warm = vec3(1.0, 0.76, 0.42); vec3 cool = vec3(0.62, 0.86, 1.0);
          vec3 winCol = mix(warm, cool, step(0.55, fract(rnd * 13.0)));
          diffuseColor.rgb += win * vec3(0.03, 0.06, 0.12);
          totalEmissiveRadiance += lit * winCol * 0.5;
          totalEmissiveRadiance += vEdge * (edge * glow + band * glow * 0.22 + side * 0.07 * vProg);
          // Roofs read slightly lighter than the facades
          diffuseColor.rgb += step(0.5, vObjN.y) * vec3(0.04, 0.06, 0.1);`,
        );
    };
    return m;
  }, [uniforms]);
  return { material, uniforms };
}

interface AnimState {
  p: number[];
  active: boolean;
}

function Buildings({ buildings, anim }: { buildings: Building[]; anim: AnimState }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const { material, uniforms } = useBuildingMaterial();
  const geometry = useMemo(() => {
    const g = new THREE.BoxGeometry(1, 1, 1);
    g.translate(0, 0.5, 0);
    const n = buildings.length;
    const size = new Float32Array(n * 3), edge = new Float32Array(n * 3), seed = new Float32Array(n), lit = new Float32Array(n), prog = new Float32Array(n);
    const c = new THREE.Color();
    buildings.forEach((b, i) => {
      size.set([b.w, b.h, b.d], i * 3);
      const t = TONE[b.tone];
      c.set(t.edge).multiplyScalar(t.edgeBoost);
      edge.set([c.r, c.g, c.b], i * 3);
      seed[i] = b.seed;
      lit[i] = t.lit;
    });
    g.setAttribute('aSize', new THREE.InstancedBufferAttribute(size, 3));
    g.setAttribute('aEdge', new THREE.InstancedBufferAttribute(edge, 3));
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 1));
    g.setAttribute('aLit', new THREE.InstancedBufferAttribute(lit, 1));
    g.setAttribute('aProg', new THREE.InstancedBufferAttribute(prog, 1).setUsage(THREE.DynamicDrawUsage));
    return g;
  }, [buildings]);

  const m4 = useMemo(() => new THREE.Matrix4(), []);
  const write = () => {
    const im = mesh.current;
    if (!im) return;
    const prog = im.geometry.getAttribute('aProg') as THREE.InstancedBufferAttribute;
    buildings.forEach((b, i) => {
      const p = anim.p[i];
      // Rises out of the ground: the whole building moves up from below y = 0.
      m4.makeScale(b.w, b.h, b.d).setPosition(b.x, -b.h * (1 - p) - 0.05 * (1 - p), b.z);
      im.setMatrixAt(i, m4);
      prog.setX(i, p);
    });
    im.instanceMatrix.needsUpdate = true;
    prog.needsUpdate = true;
  };

  useLayoutEffect(() => {
    const im = mesh.current;
    if (!im) return;
    const c = new THREE.Color();
    buildings.forEach((b, i) => im.setColorAt(i, c.set(TONE[b.tone].base)));
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    write();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buildings]);

  useFrame((s) => {
    uniforms.uTime.value = s.clock.elapsedTime;
    if (anim.active) write();
  });

  return <instancedMesh ref={mesh} args={[geometry, material, buildings.length]} frustumCulled={false} />;
}

/** Ground, roads, lane lines, street lamps and trees. */
function Ground({ roads, trees, lamps }: { roads: Array<[number, number, number, number]>; trees: Array<[number, number, number]>; lamps: Array<[number, number]> }) {
  const roadGeo = useMemo(() => {
    const pts: number[] = [];
    for (const [x1, z1, x2, z2] of roads) pts.push(x1, 0.06, z1, x2, 0.06, z2);
    return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  }, [roads]);
  const lampGeo = useMemo(() => {
    const pts: number[] = [];
    for (const [x, z] of lamps) pts.push(x - 1.2, 0.5, z - 1.2, x + 1.2, 0.5, z + 1.2, x - 1.2, 0.5, z + 1.2, x + 1.2, 0.5, z - 1.2);
    return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  }, [lamps]);
  const lampPoints = useMemo(() => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lamps.flatMap(([x, z]) => [x - 2.4, 1.6, z - 2.4, x + 2.4, 1.6, z + 2.4]), 3)), [lamps]);
  const treeRef = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const im = treeRef.current;
    if (!im) return;
    const m = new THREE.Matrix4();
    trees.forEach(([x, , z], i) => {
      const s = 0.9 + ((i * 37) % 10) / 20;
      im.setMatrixAt(i, m.makeScale(s, s * 1.15, s).setPosition(x, 0.9 * s, z));
    });
    im.instanceMatrix.needsUpdate = true;
  }, [trees]);
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position-y={0}>
        <planeGeometry args={[1200, 1200]} />
        <meshStandardMaterial color="#071a3a" roughness={0.95} metalness={0.05} />
      </mesh>
      {/* Wide asphalt strips under the lane lines */}
      {roads.map(([x1, z1, x2, z2], i) => {
        const horizontal = z1 === z2;
        const len = horizontal ? Math.abs(x2 - x1) : Math.abs(z2 - z1);
        return (
          <mesh key={i} rotation-x={-Math.PI / 2} position={[(x1 + x2) / 2, 0.02, (z1 + z2) / 2]}>
            <planeGeometry args={horizontal ? [len, 4.6] : [4.6, len]} />
            <meshStandardMaterial color="#0c2148" emissive="#0f2a5f" emissiveIntensity={0.25} roughness={0.8} />
          </mesh>
        );
      })}
      <lineSegments geometry={roadGeo}>
        <lineBasicMaterial color="#3a6fb8" transparent opacity={0.55} />
      </lineSegments>
      <points geometry={lampPoints}>
        <pointsMaterial color="#ffc46b" size={1.1} sizeAttenuation transparent opacity={0.95} />
      </points>
      <lineSegments geometry={lampGeo}>
        <lineBasicMaterial color="#ffb24d" transparent opacity={0.35} />
      </lineSegments>
      <instancedMesh ref={treeRef} args={[undefined, undefined, trees.length]}>
        <icosahedronGeometry args={[1, 0]} />
        <meshStandardMaterial color="#1f5a3a" emissive="#0f3a26" emissiveIntensity={0.6} roughness={0.9} flatShading />
      </instancedMesh>
    </group>
  );
}

/** Line helper. */
function Lines({ points, color, opacity = 1 }: { points: number[]; color: string; opacity?: number }) {
  const geo = useMemo(() => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3)), [points]);
  return (
    <lineSegments geometry={geo}>
      <lineBasicMaterial color={color} transparent opacity={opacity} />
    </lineSegments>
  );
}

/** Tower crane built from solid members so it reads at any distance. */
function Crane({ position, height, jib, turn, speed = 0.25 }: { position: [number, number, number]; height: number; jib: number; turn: number; speed?: number }) {
  const top = useRef<THREE.Group>(null);
  useFrame((st) => {
    if (top.current) top.current.rotation.y = turn + Math.sin(st.clock.elapsedTime * speed) * 0.3;
  });
  const yellow = <meshStandardMaterial color="#f2b33d" emissive="#c98a12" emissiveIntensity={0.55} roughness={0.6} />;
  return (
    <group position={position}>
      <mesh position={[0, height / 2, 0]}>
        <boxGeometry args={[1.3, height, 1.3]} />
        {yellow}
      </mesh>
      <group ref={top} position={[0, height, 0]}>
        <mesh position={[jib / 2 - 6, 0.5, 0]}>
          <boxGeometry args={[jib + 6, 0.9, 0.9]} />
          {yellow}
        </mesh>
        <mesh position={[-4, -0.4, 0]}>
          <boxGeometry args={[3, 1.8, 2.2]} />
          <meshStandardMaterial color="#5b6475" roughness={0.8} />
        </mesh>
        <mesh position={[0, 2.6, 0]}>
          <boxGeometry args={[0.6, 4.4, 0.6]} />
          {yellow}
        </mesh>
        <Lines points={[0, 4.8, 0, jib - 4, 1, 0, 0, 4.8, 0, -6, 1, 0, jib * 0.7, 0, 0, jib * 0.7, -height * 0.45, 0]} color="#ffe2a0" opacity={0.85} />
        <mesh position={[jib * 0.7, -height * 0.45 - 0.6, 0]}>
          <boxGeometry args={[2.4, 1.2, 2.4]} />
          <meshStandardMaterial color="#d8dee9" emissive="#5b6475" emissiveIntensity={0.3} />
        </mesh>
      </group>
    </group>
  );
}

/** Building under construction: concrete frame (columns and slabs), the top floors still open with scaffolding. */
function ConstructionSite({ progress }: { progress: { site: number } }) {
  const s = HERO.site;
  const ref = useRef<THREE.Group>(null);
  const cols = useRef<THREE.InstancedMesh>(null);
  const nx = 5, nz = 4, storey = 3, slabs = s.levels - 2;
  const colCount = (nx + 1) * (nz + 1) * s.levels;
  useLayoutEffect(() => {
    const im = cols.current;
    if (!im) return;
    const m = new THREE.Matrix4();
    let k = 0;
    for (let l = 0; l < s.levels; l++)
      for (let i = 0; i <= nx; i++)
        for (let j = 0; j <= nz; j++) im.setMatrixAt(k++, m.makeScale(0.9, storey, 0.9).setPosition(-s.w / 2 + (i * s.w) / nx, l * storey + storey / 2, -s.d / 2 + (j * s.d) / nz));
    im.instanceMatrix.needsUpdate = true;
  }, [s]);
  const scaffold = useMemo(() => {
    const p: number[] = [];
    const y0 = slabs * storey, y1 = s.levels * storey + 1.5;
    for (let y = y0; y <= y1; y += 1.5) {
      const w = s.w / 2 + 1, d = s.d / 2 + 1;
      p.push(-w, y, -d, w, y, -d, w, y, -d, w, y, d, w, y, d, -w, y, d, -w, y, d, -w, y, -d);
    }
    for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) p.push((x * (s.w + 2)) / 2, y0, (z * (s.d + 2)) / 2, (x * (s.w + 2)) / 2, y1, (z * (s.d + 2)) / 2);
    return p;
  }, [s, slabs]);
  useFrame(() => {
    if (ref.current) ref.current.scale.y = Math.max(0.001, progress.site);
  });
  return (
    <group position={[s.x, 0, s.z]}>
      <group ref={ref}>
        <instancedMesh ref={cols} args={[undefined, undefined, colCount]}>
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial color="#9aa4b6" emissive="#2e3a52" emissiveIntensity={0.5} roughness={0.85} />
        </instancedMesh>
        {Array.from({ length: slabs }, (_, l) => (
          <mesh key={l} position={[0, (l + 1) * storey, 0]}>
            <boxGeometry args={[s.w + 0.6, 0.55, s.d + 0.6]} />
            <meshStandardMaterial color="#7f899c" emissive="#27324a" emissiveIntensity={0.45} roughness={0.9} />
          </mesh>
        ))}
        {/* Work lights on the finished floors */}
        {Array.from({ length: slabs - 1 }, (_, l) => (
          <mesh key={`w${l}`} position={[0, (l + 1) * storey + 1.4, s.d / 2 - 0.4]}>
            <boxGeometry args={[s.w * 0.85, 1.4, 0.1]} />
            <meshBasicMaterial color="#ffcf7a" transparent opacity={0.22} />
          </mesh>
        ))}
        <Lines points={scaffold} color="#f08a3c" opacity={0.85} />
      </group>
      <Crane position={[s.w / 2 + 4, 0, -s.d / 2 + 3]} height={38} jib={32} turn={2.5} />
      {/* Site cabins, material stacks and fencing */}
      <mesh position={[-s.w / 2 - 4, 1.2, s.d / 2 + 4]}>
        <boxGeometry args={[7, 2.4, 3]} />
        <meshStandardMaterial color="#1f5fbf" emissive="#1f5fbf" emissiveIntensity={0.35} />
      </mesh>
      <mesh position={[s.w / 2 - 3, 0.8, s.d / 2 + 4]}>
        <boxGeometry args={[6, 1.6, 2.4]} />
        <meshStandardMaterial color="#c98a4a" roughness={0.9} />
      </mesh>
      <Lines points={[-s.w / 2 - 7, 0.6, s.d / 2 + 7, s.w / 2 + 7, 0.6, s.d / 2 + 7, s.w / 2 + 7, 0.6, s.d / 2 + 7, s.w / 2 + 7, 0.6, -s.d / 2 - 7, -s.w / 2 - 7, 0.6, s.d / 2 + 7, -s.w / 2 - 7, 0.6, -s.d / 2 - 7]} color="#c9d3e6" opacity={0.55} />
    </group>
  );
}

/** Spire and crown lines on the hero tower; they rise with it. */
function TowerCrown({ anim, index }: { anim: AnimState; index: number }) {
  const t = HERO.tower;
  const ref = useRef<THREE.Group>(null);
  useFrame(() => {
    if (ref.current) ref.current.position.y = -t.h * (1 - (anim.p[index] ?? 1)) - 25 * (1 - (anim.p[index] ?? 1));
  });
  const pts = useMemo(() => {
    const p: number[] = [];
    const top = t.h;
    const ring = (y: number, r: number) => {
      const c = [[-r, -r], [r, -r], [r, r], [-r, r]];
      for (let i = 0; i < 4; i++) p.push(t.x + c[i][0], y, t.z + c[i][1], t.x + c[(i + 1) % 4][0], y, t.z + c[(i + 1) % 4][1]);
    };
    ring(top + 3, t.w * 0.4);
    ring(top + 6, t.w * 0.28);
    for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) p.push(t.x + (dx * t.w) / 2, top, t.z + (dz * t.d) / 2, t.x + dx * t.w * 0.4, top + 3, t.z + dz * t.w * 0.4);
    for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) p.push(t.x + dx * t.w * 0.4, top + 3, t.z + dz * t.w * 0.4, t.x + dx * t.w * 0.28, top + 6, t.z + dz * t.w * 0.28);
    p.push(t.x, top + 6, t.z, t.x, top + 18, t.z);
    return p;
  }, [t]);
  return (
    <group ref={ref}>
      <Lines points={pts} color={COLORS.teal} opacity={0.95} />
    </group>
  );
}

/** Height marker: a dimension line from a roof up to its label. */
function HeightMark({ x, z, h, label, show }: { x: number; z: number; h: number; label: string; show: boolean }) {
  return (
    <group>
      <Lines points={[x, h, z, x, h + 12, z, x - 2.5, h + 12, z, x + 2.5, h + 12, z]} color="#8fd0ff" opacity={show ? 0.8 : 0} />
      <Html position={[x, h + 12, z]} center zIndexRange={[5, 0]} style={{ pointerEvents: 'none' }}>
        <div className={`city-dim ${show ? 'is-on' : ''}`}>{label}</div>
      </Html>
    </group>
  );
}

/** The blueprint floor plan drawn on the ground in the front right. */
function Blueprint() {
  const W = BLUEPRINT.x1 - BLUEPRINT.x0, D = BLUEPRINT.z1 - BLUEPRINT.z0; // drawn at 72 m × 48 m
  const pts = useMemo(() => {
    const p: number[] = [];
    const rect = (x0: number, z0: number, x1: number, z1: number) => p.push(x0, 0, z0, x1, 0, z0, x1, 0, z0, x1, 0, z1, x1, 0, z1, x0, 0, z1, x0, 0, z1, x0, 0, z0);
    rect(0, 0, W, D);
    rect(1.2, 1.2, W - 1.2, D - 1.2);
    for (const x of [12, 24, 36, 44]) p.push(x, 0, 1.2, x, 0, D * 0.62);
    p.push(1.2, 0, D * 0.62, W - 1.2, 0, D * 0.62);
    for (const x of [9, 20, 31, 42]) p.push(x, 0, D * 0.62, x, 0, D - 1.2);
    for (let x = 3; x < W - 3; x += 7) p.push(x, 0, 5.5, x + 4.5, 0, 5.5);
    // Dimension lines
    p.push(0, 0, -4, W, 0, -4, 0, 0, -5.5, 0, 0, -2.5, W, 0, -5.5, W, 0, -2.5);
    p.push(W + 4, 0, 0, W + 4, 0, D, W + 2.5, 0, 0, W + 5.5, 0, 0, W + 2.5, 0, D, W + 5.5, 0, D);
    return p;
  }, []);
  return (
    <group position={[BLUEPRINT.x0, 0.3, BLUEPRINT.z0]} rotation-y={0.04}>
      <Lines points={pts} color="#9fd8ff" opacity={0.85} />
      <Html position={[W / 2, 0, -4]} center zIndexRange={[5, 0]} style={{ pointerEvents: 'none' }}>
        <div className="city-dim is-on">72.00 m</div>
      </Html>
      <Html position={[W + 4, 0, D / 2]} center zIndexRange={[5, 0]} style={{ pointerEvents: 'none' }}>
        <div className="city-dim is-on" style={{ marginLeft: 44 }}>48.00 m</div>
      </Html>
    </group>
  );
}

interface CalloutProps {
  position: [number, number, number];
  show: boolean;
  tone: 'teal' | 'orange' | 'blue';
  children: React.ReactNode;
}

function Callout({ position, show, tone, children }: CalloutProps) {
  return (
    <Html position={position} zIndexRange={[6, 0]} style={{ pointerEvents: 'none' }}>
      <div className={`city-callout city-callout--${tone} ${show ? 'is-on' : ''}`}>{children}</div>
    </Html>
  );
}

/** Fixed architectural camera with a very slow horizontal drift and a little pointer parallax. */
function CameraRig({ still }: { still: boolean }) {
  const { camera, pointer } = useThree();
  const target = useMemo(() => new THREE.Vector3(...CAMERA.target), []);
  const base = useMemo(() => new THREE.Vector3(...CAMERA.position), []);
  useFrame((s) => {
    const t = s.clock.elapsedTime;
    const drift = still ? 0 : Math.sin(t * 0.045) * 8;
    const px = still ? 0 : pointer.x * 4;
    const py = still ? 0 : pointer.y * 2;
    camera.position.x += (base.x + drift + px - camera.position.x) * 0.04;
    camera.position.y += (base.y + py - camera.position.y) * 0.04;
    camera.position.z = base.z;
    camera.lookAt(target.x + drift * 0.4, target.y, target.z);
  });
  return null;
}

function City({ reducedMotion, showLabels, onReady }: { reducedMotion: boolean; showLabels: boolean; onReady?: () => void }) {
  const city = useMemo(() => buildCity(), []);
  const anim = useMemo<AnimState>(() => ({ p: city.buildings.map(() => (reducedMotion ? 1 : 0)), active: !reducedMotion }), [city, reducedMotion]);
  const extra = useRef({ site: reducedMotion ? 1 : 0 });
  const [labels, setLabels] = useState(reducedMotion);

  useEffect(() => {
    if (reducedMotion) {
      onReady?.();
      return;
    }
    const tl = gsap.timeline({
      onComplete: () => {
        anim.active = false;
        onReady?.();
      },
    });
    city.buildings.forEach((b, i) => {
      const proxy = { p: 0 };
      tl.to(proxy, { p: 1, duration: b.duration, ease: b.h > 30 ? 'power2.inOut' : 'power3.out', onUpdate: () => { anim.p[i] = proxy.p; } }, b.delay);
    });
    tl.to(extra.current, { site: 1, duration: 2.2, ease: 'power2.out' }, 1.2);
    tl.call(() => setLabels(true), [], 3.2);
    return () => {
      tl.kill();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [city, reducedMotion]);

  const heroIndex = useMemo(() => city.buildings.findIndex((b) => b.x === HERO.tower.x && b.z === HERO.tower.z), [city]);
  const t = HERO.tower, o = HERO.orange, m = HERO.midTeal, s2 = HERO.second, th = HERO.third, site = HERO.site;
  const show = showLabels && labels;
  return (
    <>
      <Buildings buildings={city.buildings} anim={anim} />
      <Ground roads={city.roads} trees={city.trees} lamps={city.lamps} />
      <ConstructionSite progress={extra.current} />
      <Crane position={[-150, 0, -170]} height={44} jib={30} turn={0.4} speed={0.18} />
      <Crane position={[-118, 0, -250]} height={52} jib={34} turn={2.2} speed={0.22} />
      <TowerCrown anim={anim} index={heroIndex} />
      <Blueprint />
      {showLabels && (
        <>
          <HeightMark x={t.x} z={t.z} h={t.h + 18} label="+162.50 m" show={show} />
          <HeightMark x={s2.x} z={s2.z} h={s2.h} label="+118.00 m" show={show} />
          <HeightMark x={th.x} z={th.z} h={th.h} label="+94.50 m" show={show} />
          <HeightMark x={m.x} z={m.z} h={m.h} label="+36.00 m" show={show} />
          <Callout position={[t.x + t.w / 2 + 14, t.h - 2, t.z]} show={show} tone="teal">
            <span className="city-callout__title"><i className="dot dot--ok" />Budget</span>
            <b>₹ 42.80 Cr</b>
            <small className="ok">✓ Approved</small>
          </Callout>
          <Callout position={[o.x + o.w / 2 + 2, o.h + 24, o.z]} show={show} tone="orange">
            <span className="city-callout__title"><i className="dot dot--warn" />Variation</span>
            <b>₹ 3.28 Cr</b>
          </Callout>
          <Callout position={[site.x + site.w / 2 + 2, site.levels * 3 + 2, site.z + site.d / 2]} show={show} tone="blue">
            <span className="city-callout__title">BOQ</span>
            <small>Qty: 12,460 m³</small>
            <small>Cost: ₹ 28.76 Cr</small>
          </Callout>
        </>
      )}
    </>
  );
}

export default function CityScene({ reducedMotion = false, showLabels = true }: { reducedMotion?: boolean; showLabels?: boolean }) {
  return (
    <Canvas
      className="city-canvas"
      dpr={[1, 1.75]}
      gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      camera={{ fov: CAMERA.fov, near: 1, far: 1600, position: [...CAMERA.position] }}
      onCreated={({ gl, scene }) => {
        gl.toneMapping = THREE.ACESFilmicToneMapping;
        gl.toneMappingExposure = 1.15;
        scene.fog = new THREE.Fog('#10295a', 260, 760);
      }}
      aria-hidden
    >
      <hemisphereLight args={['#9cc4ff', '#061633', 0.75]} />
      <directionalLight position={[-60, 120, 80]} intensity={1.1} color="#cfe2ff" />
      <directionalLight position={[120, 40, -60]} intensity={0.5} color="#19B6B5" />
      <CameraRig still={reducedMotion} />
      <City reducedMotion={reducedMotion} showLabels={showLabels} />
    </Canvas>
  );
}
