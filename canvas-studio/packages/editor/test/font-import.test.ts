import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bytesToBase64 } from '#core';
import { clearFontLibraryForTests, libraryFaces, rememberFaces } from '../src/font-library.ts';
import { completeImportFonts, fontMime, fontStem, fontsInCss, matchFontFamily } from '../src/html-import/font-css.ts';
import type { H2DNode } from '../src/html-import/build.ts';

function ttf(extra = 0xfb): Uint8Array {
  const bytes = new Uint8Array(32);
  bytes.set([0, 1, 0, 0], 0);
  bytes[4] = extra;
  bytes[5] = 0xff;
  return bytes;
}

test('HTML import reads a font from the page, including a percent-encoded data URL', () => {
  const bytes = ttf();
  const encoded = bytesToBase64(bytes).replace(/\+/g, '%2B').replace(/\//g, '%2F').replace(/=/g, '%3D');
  const html = `<style>@font-face{font-family:"Halvar Breitschrift";font-weight:800;font-style:normal;src:url("data:font/ttf;base64,${encoded}") format("truetype")}</style><p>Привет</p>`;
  const fonts = fontsInCss(html);
  assert.equal(fonts.length, 1);
  assert.equal(fonts[0]!.family, 'Halvar Breitschrift');
  assert.equal(fonts[0]!.weight, 800);
  assert.equal(fonts[0]!.italic, false);
  assert.equal(fontMime(fonts[0]!.bytes), 'font/ttf');
  assert.deepEqual(fonts[0]!.bytes, bytes);
});

test('a weight written into the family name still finds the stored family', () => {
  assert.equal(fontStem('Halvar Breitschrift ExtraBold'), 'halvar breitschrift');
  assert.equal(fontStem('Rooftop-Medium'), 'rooftop');
  assert.equal(matchFontFamily('Halvar Breitschrift ExtraBold', ['Inter', 'Halvar Breitschrift']), 'Halvar Breitschrift');
  assert.equal(matchFontFamily('sans-serif', ['Halvar Breitschrift']), null);
});

test('a font imported once is kept and reused when the next page only names it', async () => {
  clearFontLibraryForTests();
  try {
    const bytes = ttf();
    const html = `<style>@font-face{font-family:"Halvar Breitschrift";font-weight:800;src:url(data:font/ttf;base64,${bytesToBase64(bytes)})}</style>`;
    const first: H2DNode = { t: 'TEXT', chars: 'Заголовок', styles: [{ fam: ['Halvar Breitschrift'], w: 800 }] };
    const imported = await completeImportFonts(first, [], html);
    assert.equal(imported.length, 1);
    assert.equal(libraryFaces('Halvar Breitschrift').length, 1);

    const again: H2DNode = { t: 'TEXT', chars: 'Ещё', styles: [{ fam: ['Halvar Breitschrift ExtraBold'], w: 800 }] };
    const reused = await completeImportFonts(again, []);
    assert.equal(reused.length, 1);
    assert.equal(reused[0]!.family, 'Halvar Breitschrift');
    assert.equal(reused[0]!.weight, 800);
    assert.equal(again.styles?.[0]?.fam?.[0], 'Halvar Breitschrift');
  } finally {
    clearFontLibraryForTests();
  }
});

test('a font already on this computer is not fetched again just because a page names it', async () => {
  clearFontLibraryForTests();
  try {
    rememberFaces([{ family: 'Rooftop', weight: 500, italic: false, mime: 'font/ttf', bytes: ttf(0x11) }]);
    const tree: H2DNode = { t: 'TEXT', chars: 'Текст', styles: [{ fam: ['Rooftop Medium'], w: 500 }] };
    const fonts = await completeImportFonts(tree, [], '<p>Текст</p>');
    assert.equal(fonts.length, 1);
    assert.equal(fonts[0]!.family, 'Rooftop');
    assert.equal(tree.styles?.[0]?.fam?.[0], 'Rooftop');
    const inter: H2DNode = { t: 'TEXT', chars: 'A', styles: [{ fam: ['Inter'], w: 400 }] };
    assert.equal((await completeImportFonts(inter, [])).length, 0);
  } finally {
    clearFontLibraryForTests();
  }
});

test('a fallback later in the list does not replace the family the page names', async () => {
  clearFontLibraryForTests();
  try {
    const halvar = ttf(0x21);
    const roboto = ttf(0x22);
    const html = `<style>
      @font-face{font-family:"T2 Halvar";font-weight:800;src:url(data:font/ttf;base64,${bytesToBase64(halvar)})}
      @font-face{font-family:Roboto;font-weight:400;src:url(data:font/ttf;base64,${bytesToBase64(roboto)})}
    </style>`;
    const tree: H2DNode = { t: 'TEXT', chars: 'Заголовок', styles: [{ fam: ['T2 Halvar', 'Roboto', 'sans-serif'], w: 800 }] };
    const fonts = await completeImportFonts(tree, [], html);
    assert.deepEqual(fonts.map((font) => font.family), ['T2 Halvar']);
    assert.equal(tree.styles?.[0]?.fam?.[0], 'T2 Halvar');
    assert.equal(libraryFaces('Roboto').length, 0);

    clearFontLibraryForTests();
    const missing: H2DNode = { t: 'TEXT', chars: 'А', styles: [{ fam: ['T2 Halvar', 'Roboto'], w: 800 }] };
    const none = await completeImportFonts(missing, [], `<style>@font-face{font-family:Roboto;src:url(data:font/ttf;base64,${bytesToBase64(roboto)})}</style>`);
    assert.equal(none.length, 0);
    assert.equal(missing.styles?.[0]?.fam?.[0], 'T2 Halvar');
  } finally {
    clearFontLibraryForTests();
  }
});

test('HTML import keeps supplied faces for later typography edits, including a custom Inter', async () => {
  clearFontLibraryForTests();
  try {
    const regular = ttf(0x41);
    const italic = ttf(0x42);
    const html = `<style>
      @font-face{font-family:Inter;font-weight:100 900;src:url(data:font/ttf;base64,${bytesToBase64(regular)})}
      @font-face{font-family:Inter;font-weight:600;font-style:italic;src:url(data:font/ttf;base64,${bytesToBase64(italic)})}
    </style>`;
    const tree: H2DNode = { t: 'TEXT', chars: 'Text', styles: [{ fam: ['Inter'], w: 450 }] };
    const fonts = await completeImportFonts(tree, [], html);
    assert.deepEqual(fonts.map(({ italic, weight, weightRange, bytes }) => ({ italic, weight, weightRange, bytes })), [
      { italic: false, weight: 0, weightRange: '100 900', bytes: regular },
      { italic: true, weight: 600, weightRange: undefined, bytes: italic },
    ]);
  } finally {
    clearFontLibraryForTests();
  }
});
