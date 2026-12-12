import { BRAND } from './design/brand';

/**
 * Root component. Task 0.4 replaces this placeholder with the Slate shell
 * (TitleBar, LeftRail, ChatStage, drawers) mounted from `src/components/layout`.
 */
export default function App() {
  return (
    <main className="app-root" aria-label={BRAND.name}>
      <h1 className="app-root__brand">{BRAND.name}</h1>
      <p className="app-root__tagline">{BRAND.tagline}</p>
    </main>
  );
}
