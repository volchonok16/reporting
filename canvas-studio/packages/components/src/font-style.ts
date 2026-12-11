/** Font style name → weight and italic ("Semi Bold Italic" → 600, true). */
export function parseFontStyle(style: string | undefined): { weight: number; italic: boolean } {
  const s = (style ?? 'Regular').toLowerCase().replace(/[\s_-]+/g, '');
  const italic = /italic|oblique/.test(s);
  const table: [RegExp, number][] = [
    [/hairline|thin/, 100],
    [/extralight|ultralight/, 200],
    [/semibold|demibold/, 600],
    [/extrabold|ultrabold/, 800],
    [/black|heavy/, 900],
    [/light/, 300],
    [/medium/, 500],
    [/bold/, 700],
  ];
  const found = table.find(([re]) => re.test(s));
  const numeric = /(\d{3})/.exec(s);
  return { weight: found ? found[1] : numeric ? Number(numeric[1]) : 400, italic };
}
