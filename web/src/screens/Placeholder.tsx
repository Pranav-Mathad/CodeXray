import type { ScreenInfo } from "../screens";

/** Stands in for a screen that has not been built. Replace it in App.tsx when it is. */
export function Placeholder({ screen }: { screen: ScreenInfo }) {
  return (
    <section className="placeholder">
      <h1>{screen.label}</h1>
      <p className="muted">Not built yet. spec.md {screen.spec}.</p>
      <p>{screen.shows}</p>
    </section>
  );
}
