// Keeps the kitbash page's work while the app is open, so closing the page or
// switching to Merge blocks does not lose it. The parts' meshes are too big for
// local storage, so the work is gone when the app closes.
let saved = null;

export const kept = () => saved;
export const keep = (state) => (saved = state);
