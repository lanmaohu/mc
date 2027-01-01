// Only these built-in pixel shapes go into SVG. The name and tint are applied separately.
const forms = {
  teleport: `<path d="M6 2h6v2h2v2h2v3h-3V7h-2V5H7v2H5v10h2v2h4v-2h2v-2h3v3h-2v2h-2v2H6v-2H4v-2H2V6h2V4h2z"/>
    <path fill="#d9ffff" d="M6 2h6v2H6zM4 4h2v2H4zM2 6h2v9H2zM18 7h2v2h2v2h2v2h-2v2h-2v2h-2v-3H8v-4h10z"/>
    <path fill="#308ed1" d="M4 18h2v2H4zm2 2h6v2H6zM9 12h9v2H9z"/>`,
  transform: `<path d="M3 2h3v2h2v2h8V4h2V2h3v11h2v3h-3v2h-3v2H7v-2H4v-2H1v-3h2z"/>
    <path fill="#7862bc" d="M4 5h2v2h2v2H4zm16 0h-2v2h-2v2h4zM9 7h6v2h-2v2h-2V9H9z"/>
    <path fill="#f7f2ff" d="M4 13h6v2h4v-2h6v3h-3v2h-2v4H9v-4H7v-2H4z"/>
    <path fill="#1b1b46" d="M5 10h4v3H6v-1H5zm14 0h-4v3h3v-1h1zm-9 6h4v2h-1v1h-2v-1h-1z"/>`,
  rewind: `<path d="M8 2h9v2h3v3h2v10h-2v3h-3v2H7v-2H4v-3H2v-3h3v2h2v2h2v1h7v-2h2v-2h1V8h-2V6h-2V5H9v2H7v1h3v3H1V3h3v3h2V4h2z"/>
    <path fill="#fff4c4" d="M8 2h9v2H8zm9 2h3v3h-3zM11 7h3v5h3v3h-6z"/>
    <path fill="#fc9540" d="M4 17h3v3H4zm3 3h10v2H7z"/>`,
  cube: `<path d="M2 6h4V4h4V2h4v2h4v2h4v12h-4v2h-4v2h-4v-2H6v-2H2z"/>
    <path fill="#fff" opacity=".48" d="M2 6h4V4h4V2h4v2h4v2h4v2h-5v2h-4v2h-2v-2H7V8H2z"/>
    <path fill="#071836" opacity=".4" d="M12 12h1v-2h4V8h5v10h-4v2h-4v2h-2z"/>`,
  crystal: `<path d="M10 1h4v3h3v3h2v10h-3v3h-2v3h-4v-3H8v-3H5V7h2V4h3z"/>
    <path fill="#dcfdff" d="M10 4h2v3h-2v6H8V7h2zM2 13h2v2H2zm17-9h2v2h-2z"/>
    <path fill="#fff" opacity=".42" d="M10 1h4v3h2v3h-4v10h-2V7h2V4h-2z"/>
    <path fill="#081f50" opacity=".48" d="M16 7h3v10h-3v3h-2v3h-2v-6h4z"/>`,
  plant: `<path d="M10 4h4v11h2v-5h6v5h-3v3h-5v5h-4v-8H5v-3H2V6h6v5h2z"/>
    <path fill="#fff" opacity=".6" d="M2 6h5v2H4v3H2zm14 4h6v2h-6zm-6-6h2v17h-2z"/>
    <path fill="#ffb962" d="M9 1h6v3H9z"/>`,
  pillar: `<path d="M5 2h14v4h-2v12h3v4H4v-4h3V6H5z"/>
    <path fill="#fff" opacity=".52" d="M5 2h14v2H5zm2 4h3v12H7zm-3 12h16v2H4z"/>
    <path fill="#091735" opacity=".4" d="M14 6h3v12h-3zm-7 0h7v2H7z"/>`,
  ring: `<path fill-rule="evenodd" d="M7 2h10v3h3v3h2v8h-2v3h-3v3H7v-3H4v-3H2V8h2V5h3zM9 7v2H7v6h2v2h6v-2h2V9h-2V7z"/>
    <path fill="#fff" opacity=".54" d="M7 2h10v2H7zM4 5h3v3H4zm-2 3h2v8H2z"/>`,
  round: `<path d="M9 5h6v4h3v2h2v8h-2v2H6v-2H4v-8h2V9h3z"/>
    <path fill="#fff" opacity=".35" d="M9 5h6v4h3v3h-6v2H4v-3h2V9h3z"/>
    <path fill="#fff" d="M7 12h2v4H7zm7 4h2v2h-2z"/>`,
  flask: `<path d="M9 5h6v6h2v3h2v3h2v5H3v-5h2v-3h2v-3h2z"/>
    <path fill="#fff" opacity=".4" d="M9 5h6v6h2v3H7v-3h2z"/>
    <path fill="#fff" d="M8 15h2v2H8zm-2 2h2v3H6zm8 1h2v2h-2z"/>`,
  tall: `<path d="M9 5h6v3h2v13h-2v2H9v-2H7V8h2z"/>
    <path fill="#fff" opacity=".4" d="M9 5h6v3h2v3H7V8h2z"/>
    <path fill="#fff" d="M9 9h2v7H9zm0 9h2v2H9z"/>`,
  combo: `<path d="M12 1h5v3h-2v4h6v3h-3v3h-3v3h-3v3H9v3H6v-4h2v-5H3v-3h3V8h3V5h3z"/>
    <path fill="#fff7bc" d="M12 3h2v3h-2v3h-2v3H6v-1h2V8h2V6h2z"/>
    <path fill="#ff9d4e" d="M15 11h3v3h-3v3h-3v3H9v-3h3v-3h3z"/>`,
};

const cork = '<path fill="#e09643" d="M9 1h6v4H9z"/><path fill="#daefff" d="M7 4h10v2H7z"/>';

export function shapeMarkup(shape) {
  const bottle = ['round','flask','tall'].includes(shape);
  return '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" shape-rendering="crispEdges">' +
    forms[shape] + (bottle ? cork : '') + '</svg>';
}

export function paintShape(el, {shape = 'combo', color = '#ffcf62'}) {
  if (el.dataset.shape !== shape && Object.hasOwn(forms,shape)) {
    el.dataset.shape = shape;
    el.innerHTML = shapeMarkup(shape);
  }
  el.style.color = color;
}
