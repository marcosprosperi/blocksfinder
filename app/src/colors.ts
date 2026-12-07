// Colores comunes con su ID de Rebrickable (para exportar) y un RGB de referencia
// (para sugerir el color de una pieza a partir de la foto).

export interface PieceColor {
  id: number; // ID de color en Rebrickable
  name: string; // nombre en español
  hex: string;
  /** Color usado para comparar con la foto, si difiere del de referencia. */
  matchHex?: string;
}

export const COLORS: PieceColor[] = [
  { id: 0, name: 'Negro', hex: '#05131D', matchHex: '#1A1A1A' },
  { id: 15, name: 'Blanco', hex: '#FFFFFF' },
  { id: 71, name: 'Gris claro', hex: '#A0A5A9' },
  { id: 72, name: 'Gris oscuro', hex: '#6C6E68' },
  { id: 14, name: 'Amarillo', hex: '#F2CD37' },
  { id: 4, name: 'Rojo', hex: '#C91A09' },
  { id: 25, name: 'Naranja', hex: '#FE8A18' },
  { id: 1, name: 'Azul', hex: '#0055BF' },
  { id: 73, name: 'Azul medio', hex: '#5A93DB' },
  { id: 272, name: 'Azul oscuro', hex: '#0A3463' },
  { id: 2, name: 'Verde', hex: '#237841' },
  { id: 288, name: 'Verde oscuro', hex: '#184632' },
  { id: 27, name: 'Lima', hex: '#BBE90B' },
  { id: 320, name: 'Rojo oscuro', hex: '#720E0F' },
  { id: 70, name: 'Marrón', hex: '#582A12' },
  { id: 19, name: 'Tostado', hex: '#E4CD9E' },
];

export function colorById(id: number): PieceColor | undefined {
  return COLORS.find((c) => c.id === id);
}

export function colorByName(name: string): PieceColor | undefined {
  const n = name.trim().toLowerCase();
  return COLORS.find((c) => c.name.toLowerCase() === n);
}

function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/** sRGB (0-255) a CIE Lab. */
export function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const lin = (c: number) => {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const R = lin(r), G = lin(g), B = lin(b);
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const PALETTE_LAB = COLORS.map((c) => ({ c, lab: rgbToLab(...hexToRgb(c.matchHex ?? c.hex)) }));

/** Color de la paleta más parecido a un RGB medido en la foto. */
export function nearestColor(r: number, g: number, b: number): PieceColor {
  // Las fotos con el celu suelen salir más oscuras que el color real de la pieza:
  // se compensa con una ganancia fija.
  const gain = 1.2;
  const [L, A, B] = rgbToLab(Math.min(255, r * gain), Math.min(255, g * gain), Math.min(255, b * gain));
  let best = PALETTE_LAB[0];
  let bestD = Infinity;
  for (const p of PALETTE_LAB) {
    // La luz de la foto cambia mucho la luminosidad: le damos menos peso.
    const d = 0.6 * (L - p.lab[0]) ** 2 + (A - p.lab[1]) ** 2 + (B - p.lab[2]) ** 2;
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best.c;
}
