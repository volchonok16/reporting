// Run with real document copies via tools/regress-macos.mjs drag.
const round = (value) => Math.round(value * 10) / 10;
const p95 = (values) => values.slice().sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * 0.95) - 1)] ?? 0;

for (const [index, file] of DRAG_FILES.entries()) {
  const name = index === 0 ? 'Большой свободный фрейм' : 'Фрейм внутри обрезающего родителя';
  await step(name, async () => {
    if (!await until(() => app()?.editor)) throw Error('Редактор не запустился');
    const previous = doc();
    await drive({ op: 'openFiles', paths: [file] });
    await drive({ op: 'key', key: 'k', mods: ['cmd'] });
    await drive({ op: 'type', text: 'Импорт файла Симметрики' });
    await drive({ op: 'key', key: 'Enter' });
    if (!await until(() => doc() !== previous, 30000)) throw Error('Файл не открылся');
    // Opening a document animates its initial fit. Start from a settled camera.
    await settle(750);
    const canvas = app().canvas;
    const editor = ed(), d = doc();
    const frames = [];
    d.store.walk(editor.pageId, (id) => {
      if (!d.get(id, 'visible')) return false;
      if (d.type(id) !== 'FRAME' || !editor.canTransform(id) || editor.inAutoLayout(id)) return;
      const parent = d.parent(id);
      const clipped = [...d.store.ancestors(id)].some((ancestor) => d.get(ancestor, 'clipsContent'));
      if (index === 0 ? parent === editor.pageId : clipped) frames.push(id);
    });
    const area = (id) => d.get(id, 'width') * d.get(id, 'height');
    const id = frames.sort((a, b) => area(b) - area(a))[0];
    if (!id) throw Error('Подходящий фрейм отсутствует');
    const bounds = editor.scene.bounds(id);
    const element = canvas.canvas;
    const rect = element.getBoundingClientRect();
    editor.setSelection([id]);
    editor.viewport.zoom = 1;
    editor.viewport.offsetX = rect.width / 2 - bounds.x - bounds.width / 2;
    editor.viewport.offsetY = rect.height / 2 - bounds.y - bounds.height / 2;
    editor.requestViewport();
    await settle(650);
    if (Math.abs(editor.viewport.zoom - 1) > 0.0001) throw Error('Файл не остался на масштабе 100%');
    const x = rect.x + rect.width / 2 - 65, y = rect.y + rect.height / 2 - 16;

    for (let run = 0; run < 3; run++) {
      const original = canvas.render;
      const originalPointerMove = canvas.onPointerMove;
      const beforeDrag = canvas.tiles?.usable && !canvas.tiles.canvas.hidden ? 'WebGL' : 'Canvas 2D';
      const origin = editor.worldOrigin(id);
      const parent = d.parent(id);
      let input = null, released = null, first = null, handoff = null, release = null, webglAfterRelease = null, last = null, stop = false;
      const intervals = [], work = [];
      const pointerWork = [], pointerWorkPerFrame = [];
      let pendingWork = 0;
      let dragStartWork = null;
      const tick = (now) => {
        if (stop) return;
        if (canvas.mode.kind === 'move' && last !== null) intervals.push(now - last);
        last = now;
        requestAnimationFrame(tick);
      };
      let pressed = false;
      const onDown = () => { pressed = true; };
      const onMove = () => { if (pressed && input === null) input = performance.now(); };
      const onUp = () => { released = performance.now(); };
      element.addEventListener('pointerdown', onDown, true);
      element.addEventListener('pointermove', onMove, true);
      element.addEventListener('pointerup', onUp, true);
      requestAnimationFrame(tick);
      canvas.onPointerMove = function (event) {
        const mode = this.mode.kind;
        const at = performance.now();
        originalPointerMove.call(this, event);
        if (mode === 'pending-move' || mode === 'move') {
          const duration = performance.now() - at;
          if (mode === 'pending-move' && this.mode.kind === 'move') dragStartWork = duration;
          pointerWork.push(duration);
          pendingWork += duration;
        }
      };
      canvas.render = function (...args) {
        if (pendingWork) pointerWorkPerFrame.push(pendingWork);
        pendingWork = 0;
        const at = performance.now();
        original.apply(this, args);
        if (input === null) return;
        const ended = performance.now();
        const duration = ended - at;
        const backend = this.tiles && !this.tiles.canvas.hidden ? 'WebGL' : 'Canvas 2D';
        if (released !== null && !release && this.mode.kind === 'idle') {
          release = { ms: round(ended - released), work: round(duration), backend };
        }
        if (released !== null && this.mode.kind === 'idle' && backend === 'WebGL' && webglAfterRelease === null) {
          webglAfterRelease = { ms: round(ended - released), work: round(duration) };
        }
        if (this.mode.kind !== 'move' || !this.mode.ids.includes(id)) return;
        work.push(duration);
        const now = editor.worldOrigin(id);
        if (!first && (now.x !== origin.x || now.y !== origin.y)) {
          first = { ms: round(ended - input), work: round(duration), backend };
        } else if (first?.backend === 'Canvas 2D' && backend === 'WebGL' && handoff === null) {
          handoff = round(duration);
        }
      };
      try {
        await drive({ op: 'drag', x, y, x2: x + 180, y2: y + 38, steps: 36 });
        const end = editor.worldOrigin(id);
        const delta = Math.hypot(end.x - origin.x, end.y - origin.y);
        if (beforeDrag === 'WebGL') await until(() => webglAfterRelease !== null, 1500);
        check(`${name}, прогон ${run + 1}`, !!first && !!release && work.length > 0 && delta > 165 && delta < 205 && d.parent(id) === parent,
          JSON.stringify({ beforeDrag, first, handoff, release, webglAfterRelease, workP95: round(p95(work)), frameP95: round(p95(intervals)), maxFrame: round(Math.max(0, ...intervals)),
            pointerEvents: pointerWork.length, dragStartWorkMs: dragStartWork === null ? null : round(dragStartWork),
            pointerP95: round(p95(pointerWork)), pointerWorkPerFrameP95: round(p95(pointerWorkPerFrame)),
            over34ms: intervals.filter((ms) => ms > 34).length, over50ms: intervals.filter((ms) => ms > 50).length,
            frames: work.length, delta: round(delta), zoom: editor.viewport.zoom, dpr: devicePixelRatio, viewport: [rect.width, rect.height] }));
      } finally {
        stop = true;
        element.removeEventListener('pointerdown', onDown, true);
        element.removeEventListener('pointermove', onMove, true);
        element.removeEventListener('pointerup', onUp, true);
        canvas.render = original;
        canvas.onPointerMove = originalPointerMove;
      }
      editor.undo();
      const restored = editor.worldOrigin(id);
      if (Math.hypot(restored.x - origin.x, restored.y - origin.y) > 0.01) throw Error('Undo не вернул исходную позицию');
      await settle(400);
    }
  });
}
return results.join('\n');
