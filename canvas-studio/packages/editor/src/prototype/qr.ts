// QR Model 2, version 10-L, byte mode and mask 0. This size holds 271 URL bytes.
export function prototypeQr(url: string): HTMLCanvasElement {
  const bytes = new TextEncoder().encode(url);
  if (bytes.length > 271) throw new Error('QR capacity exceeded');
  const bits: number[] = [];
  const append = (value: number, width: number) => {
    for (let bit = width - 1; bit >= 0; bit--) bits.push((value >>> bit) & 1);
  };
  append(4, 4);
  append(bytes.length, 16);
  for (const byte of bytes) append(byte, 8);
  append(0, Math.min(4, 274 * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  for (let pad = 0; bits.length < 274 * 8; pad++) append(pad % 2 ? 17 : 236, 8);
  const data = Array.from({ length: 274 }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((n, b) => n * 2 + b, 0));
  const blocks = [data.slice(0, 68), data.slice(68, 136), data.slice(136, 205), data.slice(205)];
  const checks = blocks.map(reedSolomon);
  const codewords: number[] = [];
  for (const group of [blocks, checks]) {
    for (let i = 0; i < group[3]!.length; i++) {
      for (const block of group) if (i < block.length) codewords.push(block[i]!);
    }
  }

  const size = 57;
  const modules = Array.from({ length: size }, () => Array<number>(size).fill(-1));
  const set = (x: number, y: number, dark: boolean) => {
    if (x >= 0 && x < size && y >= 0 && y < size) modules[y]![x] = Number(dark);
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [53, 3], [3, 53]] as const) {
    for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
      const distance = Math.max(Math.abs(x), Math.abs(y));
      set(cx + x, cy + y, distance !== 2 && distance !== 4);
    }
  }
  for (const cx of [6, 28, 50]) for (const cy of [6, 28, 50]) {
    if ((cx === 6 && cy !== 28) || (cx === 50 && cy === 6)) continue;
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
      set(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
    }
  }
  const format = (i: number) => Boolean((0x77c4 >>> i) & 1);
  for (let i = 0; i < 6; i++) set(8, i, format(i));
  set(8, 7, format(6));
  set(8, 8, format(7));
  set(7, 8, format(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, format(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, format(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, format(i));
  set(8, size - 8, true);
  for (let i = 0; i < 18; i++) {
    const dark = Boolean((0xa4d3 >>> i) & 1);
    const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    set(a, b, dark);
    set(b, a, dark);
  }
  let bit = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right--;
    for (let i = 0; i < size; i++) {
      const y = ((right + 1) & 2) === 0 ? size - 1 - i : i;
      for (const x of [right, right - 1]) {
        if (modules[y]![x] !== -1) continue;
        const value = ((codewords[bit >>> 3] ?? 0) >>> (7 - (bit & 7))) & 1;
        set(x, y, Boolean(value ^ ((x + y) % 2 === 0 ? 1 : 0)));
        bit++;
      }
    }
  }
  const canvas = document.createElement('canvas');
  const scale = 4;
  canvas.width = canvas.height = (size + 8) * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  modules.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) ctx.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale);
  }));
  return canvas;
}

function multiply(a: number, b: number): number {
  let result = 0;
  while (b) {
    if (b & 1) result ^= a;
    a = (a << 1) ^ ((a & 128) ? 0x11d : 0);
    b >>>= 1;
  }
  return result;
}

function reedSolomon(data: number[]): number[] {
  const degree = 18;
  let polynomial = [1];
  let root = 1;
  for (let i = 0; i < degree; i++) {
    const next = [...polynomial, 0];
    polynomial.forEach((c, j) => { next[j + 1] = next[j + 1]! ^ multiply(c, root); });
    polynomial = next;
    root = multiply(root, 2);
  }
  const result = [...data, ...Array<number>(degree).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const factor = result[i]!;
    polynomial.forEach((c, j) => { result[i + j] = result[i + j]! ^ multiply(c, factor); });
  }
  return result.slice(-degree);
}
