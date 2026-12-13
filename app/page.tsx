import App from '@/src/App';

// Server-rendered shell (Arabic RTL hero + chrome in the first HTML for
// SEO and fast first paint); the interactive board hydrates on top and
// talks to the same /api/* Route Handlers as before.
export default function HomePage() {
  return <App />;
}
