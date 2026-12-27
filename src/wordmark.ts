// Lettering in the style of a stitched sampler. Seven rows per letter.
const GLYPHS: Record<string, string[]> = {
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  r: ['...', '...', '#.#', '##.', '#..', '#..', '#..'],
  o: ['....', '....', '.##.', '#..#', '#..#', '#..#', '.##.'],
  s: ['....', '....', '.###', '#...', '.##.', '...#', '###.'],
  t: ['...', '.#.', '###', '.#.', '.#.', '.#.', '.##'],
  i: ['#', '.', '#', '#', '#', '#', '#'],
  c: ['...', '...', '.##', '#..', '#..', '#..', '.##'],
  h: ['#...', '#...', '###.', '#..#', '#..#', '#..#', '#..#'],
  a: ['....', '....', '.##.', '...#', '.###', '#..#', '.###'],
  k: ['#...', '#...', '#..#', '#.#.', '##..', '#.#.', '#..#'],
  e: ['....', '....', '.##.', '#..#', '####', '#...', '.###'],
  ' ': ['..', '..', '..', '..', '..', '..', '..'],
};

export function wordmark(text: string): SVGSVGElement {
  let x = 0, d = '';
  for (const letter of text) {
    const rows = GLYPHS[letter];
    rows.forEach((row, y) => [...row].forEach((dot, i) => {
      if (dot === '#') d += `M${x + i + 0.2} ${y + 0.2}l.6 .6m0-.6l-.6 .6`;
    }));
    x += rows[0].length + 1;
  }
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${x - 1} 7`);
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path') as SVGPathElement;
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}
