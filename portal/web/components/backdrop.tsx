// Site-wide decorative background: soft drifting colour glows over a 3D perspective grid. Pure CSS (transforms
// and gradients only, no blur filters or scripts) so it stays smooth on low-end phones. Hidden from screen readers.
export function Backdrop() {
  return (
    <div className="bd" aria-hidden="true">
      <div className="bd-orb o1" /><div className="bd-orb o2" /><div className="bd-orb o3" /><div className="bd-orb o4" /><div className="bd-orb o5" />
      <div className="bd-floor"><div className="bd-grid" /></div>
      <div className="bd-noise" />
    </div>
  );
}

// Floating glass cubes beside the home page hero.
function Cube({ className }: { className: string }) {
  return (
    <div className={`cube ${className}`}>
      <div className="cube-in">{["f", "b", "l", "r", "t", "u"].map((s) => <span key={s} className={`face ${s}`} />)}</div>
    </div>
  );
}
export function HeroShapes() {
  return (
    <div className="shapes" aria-hidden="true">
      <Cube className="c1" /><Cube className="c2" /><Cube className="c3" />
      <div className="ring r1" /><div className="ring r2" />
    </div>
  );
}
