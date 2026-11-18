/**
 * Animated background of the login page, built on the TOPROCK city artwork:
 *  - intro: the city is drawn as a blueprint, then rises into the finished image column by column
 *    (content sliding up behind a glowing front), callouts and height labels fading in as it passes;
 *  - then: teal tower and orange building glow, lit windows twinkle, a light sweeps the ground plan,
 *    the image zooms very slowly and follows the pointer a little.
 * Everything runs on requestAnimationFrame; with reduced motion the finished image is shown, still.
 */
import { useEffect, useRef } from 'react';
import cityData from './city.json';

const BASE = '/login';

interface CityData {
  width: number;
  height: number;
  /** [x, y, r, g, b] of lit windows in image pixels */
  windows: Array<[number, number, number, number, number]>;
  /** Callout boxes in image pixels: [x0, y0, x1, y1] */
  callouts: Record<string, [number, number, number, number]>;
}

const CALLOUTS = ['h162', 'budget', 'h118', 'h94', 'var', 'h36', 'boq'];

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = reject;
    i.src = src;
  });

export function CityBackground({ reducedMotion }: { reducedMotion: boolean }) {
  const stage = useRef<HTMLDivElement>(null);
  const reveal = useRef<HTMLCanvasElement>(null);
  const twinkle = useRef<HTMLCanvasElement>(null);
  const teal = useRef<HTMLImageElement>(null);
  const orange = useRef<HTMLImageElement>(null);
  const sweep = useRef<HTMLDivElement>(null);
  const callouts = useRef<Record<string, HTMLImageElement | null>>({});

  useEffect(() => {
    let raf = 0;
    let cancelled = false;
    const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
    const onMove = (e: PointerEvent) => {
      pointer.tx = (e.clientX / window.innerWidth - 0.5) * 2;
      pointer.ty = (e.clientY / window.innerHeight - 0.5) * 2;
    };

    (async () => {
      const data = cityData as unknown as CityData;
      let city: HTMLImageElement, blueprint: HTMLImageElement;
      try {
        [city, blueprint] = await Promise.all([loadImage(`${BASE}/city.webp`), loadImage(`${BASE}/city-blueprint.webp`)]);
      } catch {
        return; // the plain image (or the navy background) stays
      }
      if (cancelled) return;
      const W = data.width, H = data.height;
      const rc = reveal.current, tc = twinkle.current;
      if (!rc || !tc) return;
      rc.width = tc.width = W;
      rc.height = tc.height = H;
      const rctx = rc.getContext('2d'), tctx = tc.getContext('2d');
      if (!rctx || !tctx) return;

      // Rising columns: buildings in the middle (the tower) rise last and slowest.
      let seed = 11;
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      const groups: Array<{ x: number; w: number; delay: number; dur: number }> = [];
      for (let x = 0; x < W; ) {
        const w = Math.round(22 + rnd() * 46);
        const cx = x + w / 2;
        const tower = cx > 760 && cx < 915;
        groups.push({ x, w: Math.min(w, W - x), delay: 0.25 + rnd() * 0.9 + (Math.abs(cx - 830) / 830) * 0.7, dur: tower ? 2.9 : 1.3 + rnd() * 1.3 });
        x += w;
      }
      const ease = (k: number) => 1 - Math.pow(1 - k, 3);
      const introEnd = reducedMotion ? 0 : Math.max(...groups.map((g) => g.delay + g.dur)) + 0.1;
      // A callout appears once the rising front has passed above it in every column it covers.
      const passTime = (g: (typeof groups)[number], y: number) => {
        const need = (H - y) / (H + 30);
        let lo = 0, hi = 1;
        for (let i = 0; i < 20; i++) {
          const m = (lo + hi) / 2;
          if (ease(m) < need) lo = m;
          else hi = m;
        }
        return g.delay + hi * g.dur;
      };
      const calloutAt = Object.fromEntries(
        CALLOUTS.map((k) => {
          const [x0, y0, x1] = data.callouts[k];
          const cover = groups.filter((g) => g.x < x1 && g.x + g.w > x0);
          return [k, reducedMotion ? 0 : Math.max(...cover.map((g) => passTime(g, y0))) - 0.05];
        }),
      );

      if (!reducedMotion) window.addEventListener('pointermove', onMove);
      const t0 = performance.now();

      const frame = (now: number) => {
        const t = (now - t0) / 1000;
        if (stage.current && !reducedMotion) {
          pointer.x += (pointer.tx - pointer.x) * 0.05;
          pointer.y += (pointer.ty - pointer.y) * 0.05;
          const z = 1 + 0.035 * (0.5 - 0.5 * Math.cos((t / 40) * Math.PI * 2));
          stage.current.style.transform = `translate(${-pointer.x * 7}px, ${-pointer.y * 5}px) scale(${z})`;
        }

        if (t < introEnd) {
          rctx.clearRect(0, 0, W, H);
          for (const g of groups) {
            const k = Math.min(1, Math.max(0, (t - g.delay) / g.dur));
            const e = ease(k);
            const front = H - e * (H + 30);
            const slide = (1 - e) * 70;
            rctx.drawImage(blueprint, g.x, 0, g.w, H, g.x, 0, g.w, H);
            if (front < H) {
              const top = Math.max(front, 0);
              rctx.drawImage(city, g.x, top - slide, g.w, H - top, g.x, top, g.w, H - top);
              if (k < 1 && front > 0) {
                const grad = rctx.createLinearGradient(0, front - 10, 0, front + 6);
                grad.addColorStop(0, 'rgba(25,182,181,0)');
                grad.addColorStop(0.6, 'rgba(120,240,235,0.95)');
                grad.addColorStop(1, 'rgba(25,182,181,0)');
                rctx.fillStyle = grad;
                rctx.fillRect(g.x, front - 10, g.w, 16);
              }
            }
          }
        } else if (rc.style.display !== 'none') {
          rc.style.display = 'none';
        }

        const built = reducedMotion ? 1 : Math.min(1, Math.max(0, (t - introEnd + 0.6) / 1.2));
        const pulse = (phase: number) => (reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(t * 1.5 + phase));
        if (teal.current) teal.current.style.opacity = (built * (0.22 + 0.38 * pulse(0))).toFixed(3);
        if (orange.current) orange.current.style.opacity = (built * (0.2 + 0.4 * pulse(2.1))).toFixed(3);

        if (sweep.current) {
          const pos = reducedMotion ? -50 : -20 + ((((t - introEnd) % 3.6) + 3.6) % 3.6 / 3.6) * 140;
          sweep.current.style.background = `linear-gradient(100deg, rgba(0,0,0,0) ${pos - 12}%, rgba(170,240,255,${0.95 * built}) ${pos}%, rgba(0,0,0,0) ${pos + 12}%)`;
        }

        tctx.clearRect(0, 0, W, H);
        if (built > 0 && !reducedMotion) {
          tctx.globalCompositeOperation = 'lighter';
          data.windows.forEach(([x, y, r, g, b], i) => {
            const s = Math.sin(t * (0.6 + (i % 7) * 0.13) + i * 1.7);
            const a = Math.pow(Math.max(0, s), 8) * 0.85 * built;
            if (a < 0.02) return;
            const rad = (3 + (i % 3)) * 2.2;
            const gr = tctx.createRadialGradient(x, y, 0, x, y, rad);
            gr.addColorStop(0, `rgba(${Math.min(255, r + 40)},${Math.min(255, g + 40)},${Math.min(255, b + 30)},${a})`);
            gr.addColorStop(1, 'rgba(0,0,0,0)');
            tctx.fillStyle = gr;
            tctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
          });
          tctx.globalCompositeOperation = 'source-over';
        }

        for (const k of CALLOUTS) {
          const el = callouts.current[k];
          if (!el) continue;
          const v = reducedMotion ? 1 : Math.min(1, Math.max(0, (t - calloutAt[k]) / 0.45));
          el.style.opacity = v.toFixed(3);
          el.style.transform = `translateY(${(1 - v) * 8}px)`;
        }

        // After the intro, a still frame needs no further drawing when motion is reduced.
        if (!reducedMotion) raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
    };
  }, [reducedMotion]);

  const box = (c?: [number, number, number, number]) => (c ? { left: `${(c[0] / 1672) * 100}%`, top: `${(c[1] / 941) * 100}%`, width: `${((c[2] - c[0]) / 1672) * 100}%` } : undefined);

  return (
    <div className="city-stage" ref={stage} aria-hidden>
      <img className="city-layer" src={`${BASE}/city.webp`} alt="" />
      <img className="city-layer city-glow" ref={teal} src={`${BASE}/glow-teal.webp`} alt="" />
      <img className="city-layer city-glow" ref={orange} src={`${BASE}/glow-orange.webp`} alt="" />
      <div className="city-layer city-sweep" ref={sweep} />
      <canvas className="city-layer" ref={twinkle} />
      <canvas className="city-layer" ref={reveal} />
      {CALLOUTS.map((k) => (
        <img key={k} className="city-callout-img" ref={(el) => void (callouts.current[k] = el)} src={`${BASE}/callout-${k}.webp`} alt="" style={box(CALLOUT_BOXES[k])} />
      ))}
    </div>
  );
}

/** Callout boxes in the 1672 × 941 artwork (same as city.json). */
const CALLOUT_BOXES: Record<string, [number, number, number, number]> = {
  budget: [940, 102, 1086, 193],
  var: [1071, 337, 1172, 403],
  boq: [539, 566, 684, 648],
  h162: [866, 64, 966, 92],
  h118: [672, 202, 744, 224],
  h94: [1024, 257, 1096, 280],
  h36: [1022, 589, 1096, 612],
};
