import { useEffect, useRef } from 'react';

/** A real world globe (country map) drawn on a canvas, ported from Spade Haven.
 *  It turns gently all the time and faster while the pointer is over its button. */
function GlobeArt() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const SIZE = 176, dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = SIZE * dpr;
    cv.height = SIZE * dpr;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    let alive = true, raf = 0, last = 0, lastDraw = 0, fast = false;
    let lon = -15; // start over Africa and Europe
    let draw = (_l: number) => {};
    const r = SIZE / 2 - 6, cx = SIZE / 2, cy = SIZE / 2;
    const PALETTE = ['#57c27a', '#e9c55a', '#45b3a3', '#9fd36a', '#f0a95a', '#7fc3e0', '#d9df73', '#c0e08a'];
    void Promise.all([import('d3-geo'), import('topojson-client'), import('world-atlas/countries-110m.json')]).then(([geo, topo, atlas]) => {
      if (!alive) return;
      const world = (atlas as unknown as { default?: unknown }).default ?? atlas;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const w = world as any;
      const countries = (topo.feature(w, w.objects.countries) as unknown as { features: { id?: string }[] }).features;
      const borders = topo.mesh(w, w.objects.countries, (a: unknown, b: unknown) => a !== b);
      const proj = geo.geoOrthographic().scale(r).translate([cx, cy]).clipAngle(90);
      const path = geo.geoPath(proj, ctx);
      const grat = geo.geoGraticule10();
      const colorOf = (id: string | undefined, i: number) => PALETTE[((id ? parseInt(id, 10) : i) * 7 + 3) % PALETTE.length] ?? PALETTE[0]!;
      draw = (l: number) => {
        proj.rotate([l, -18, 0]);
        ctx.clearRect(0, 0, SIZE, SIZE);
        const halo = ctx.createRadialGradient(cx, cy, r * 0.92, cx, cy, r + 6);
        halo.addColorStop(0, 'rgba(120,200,255,.55)');
        halo.addColorStop(1, 'rgba(120,200,255,0)');
        ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(cx, cy, r + 6, 0, Math.PI * 2); ctx.fill();
        const sea = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r);
        sea.addColorStop(0, '#5fb6ff'); sea.addColorStop(0.55, '#1f6fd6'); sea.addColorStop(1, '#0a2a7a');
        ctx.fillStyle = sea; ctx.beginPath(); path({ type: 'Sphere' }); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,.12)'; ctx.lineWidth = 0.6; ctx.beginPath(); path(grat); ctx.stroke();
        countries.forEach((f, i) => { ctx.fillStyle = colorOf(f.id, i); ctx.beginPath(); path(f as never); ctx.fill(); });
        ctx.strokeStyle = 'rgba(20,40,60,.55)'; ctx.lineWidth = 0.6; ctx.beginPath(); path(borders as never); ctx.stroke();
        const shade = ctx.createRadialGradient(cx - r * 0.4, cy - r * 0.45, r * 0.2, cx, cy, r * 1.05);
        shade.addColorStop(0, 'rgba(255,255,255,.18)'); shade.addColorStop(0.55, 'rgba(0,0,0,0)'); shade.addColorStop(1, 'rgba(0,10,40,.6)');
        ctx.fillStyle = shade; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
        ctx.save(); ctx.translate(cx - r * 0.35, cy - r * 0.48); ctx.rotate(-0.45);
        const gloss = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.42);
        gloss.addColorStop(0, 'rgba(255,255,255,.55)'); gloss.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = gloss; ctx.scale(1, 0.55); ctx.beginPath(); ctx.arc(0, 0, r * 0.42, 0, Math.PI * 2); ctx.fill(); ctx.restore();
        ctx.strokeStyle = 'rgba(6,24,80,.9)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      };
      draw(lon);
      if (!still) raf = requestAnimationFrame(tick);
    });
    const still = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const tick = (t: number) => {
      if (!alive) return;
      raf = requestAnimationFrame(tick);
      const paused = document.hidden || document.documentElement.classList.contains('wheel-open');
      if (last && !paused) lon += ((t - last) / 1000) * (fast ? 40 : 10);
      last = t;
      // redraw at about 30 frames a second (20 when idle) to stay light on phones
      if (!paused && t - lastDraw >= (fast ? 33 : 50)) { lastDraw = t; draw(lon); }
    };
    const host = cv.closest('.ring-btn') ?? cv;
    const enter = () => { fast = true; };
    const leave = () => { fast = false; };
    host.addEventListener('pointerenter', enter); host.addEventListener('pointerleave', leave);
    host.addEventListener('focus', enter); host.addEventListener('blur', leave);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      host.removeEventListener('pointerenter', enter); host.removeEventListener('pointerleave', leave);
      host.removeEventListener('focus', enter); host.removeEventListener('blur', leave);
    };
  }, []);
  return (
    <span className="globe-wrap" aria-hidden="true">
      <canvas ref={ref} className="globe-canvas" />
      <svg className="globe-fx" viewBox="0 0 120 120">
        {[0, 1, 2].map((k) => <circle key={k} className={`gl-ripple r${k}`} cx="60" cy="60" r="52" fill="none" stroke="#8fd0ff" strokeWidth="2.5" />)}
        {[[102, 26], [16, 34], [104, 98]].map(([x, y], k) => (
          <path key={k} className={`gl-spark s${k}`} d={`M${x} ${y! - 6} L${x! + 1.6} ${y! - 1.6} L${x! + 6} ${y} L${x! + 1.6} ${y! + 1.6} L${x} ${y! + 6} L${x! - 1.6} ${y! + 1.6} L${x! - 6} ${y} L${x! - 1.6} ${y! - 1.6}Z`} fill="#e8f6ff" />
        ))}
      </svg>
    </span>
  );
}

/** The Online Lobby icon from Spade Haven: the spinning globe in a gold ring with three playing cards orbiting it. */
export function GlobeOrbit() {
  return (
    <span className="globe-orbit" aria-hidden="true">
      <span className="orbit-ring back" />
      <span className="orbit-globe"><GlobeArt /></span>
      <span className="orbit-ring front" />
      <span className="orbit-cards">
        {([['♥', 'red', 0], ['♦', 'blue', 120], ['♠', 'dark', 240]] as const).map(([g, c, a]) => (
          <i key={a} style={{ transform: `rotate(${a}deg) translateY(calc(var(--r) * -0.336)) rotate(${-a}deg)` }}><b className={`oc ${c}`}>{g}</b></i>
        ))}
      </span>
    </span>
  );
}
