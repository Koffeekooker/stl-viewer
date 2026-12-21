// =====================================================================
//  Icons in Bauhaus style: plain geometric shapes (circle, square,
//  triangle, bar), black/white outlines from the current text colour
//  plus one or two filled shapes in the Bauhaus primaries.
//  All 24 × 24, inline SVG, so they scale sharply and follow the theme.
// =====================================================================

export const RED = '#e3342f', YELLOW = '#f5c518', BLUE = '#2563c9';

const svg = body =>
  `<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2"
     stroke-linejoin="miter" stroke-linecap="square" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  // sheet of paper: rectangle, yellow folded corner, red dot
  file: svg(`<path d="M5 3h10l4 4v14H5z"/><path d="M15 3v4h4z" fill="${YELLOW}" stroke="none"/>
             <circle cx="12" cy="14" r="2.6" fill="${RED}" stroke="none"/>`),
  // eye: circle with a blue pupil
  view: svg(`<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.6" fill="${BLUE}" stroke="none"/>`),
  // compass needle: circle, red/blue triangles
  orient: svg(`<circle cx="12" cy="12" r="9"/><path d="M12 4.5 15 12H9z" fill="${RED}" stroke="none"/>
               <path d="M12 19.5 9 12h6z" fill="${BLUE}" stroke="none"/>`),
  // magnifier: circle with yellow lens, square bar as handle
  check: svg(`<circle cx="10" cy="10" r="6.5"/><circle cx="10" cy="10" r="3" fill="${YELLOW}" stroke="none"/>
              <path d="M15 15l5.5 5.5" stroke-width="3"/>`),
  // set square: triangle with ticks, blue square in the corner
  measure: svg(`<path d="M4 4v16h16z"/><path d="M8 20v-2.5M12 20v-3.5M16 20v-2.5"/>
                <rect x="5.8" y="13" width="3.4" height="3.4" fill="${BLUE}" stroke="none"/>`),
  // printer: body, yellow paper on top, red status dot
  print: svg(`<rect x="3.5" y="9" width="17" height="9"/><rect x="7" y="3.5" width="10" height="5.5" fill="${YELLOW}" stroke="none"/>
              <rect x="7" y="15" width="10" height="5.5"/><circle cx="17" cy="12" r="1.6" fill="${RED}" stroke="none"/>`),
  // settings: circle, blue square inside, four short bars
  settings: svg(`<circle cx="12" cy="12" r="6"/><rect x="9.5" y="9.5" width="5" height="5" fill="${BLUE}" stroke="none"/>
                 <path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5"/>`),
  // fit to screen: four corners and a red square
  fit: svg(`<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/><rect x="9.5" y="9.5" width="5" height="5" fill="${RED}" stroke="none"/>`),
};
