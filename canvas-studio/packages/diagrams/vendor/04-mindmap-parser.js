// Узел интеллект-карты
class MindMapNode {
    constructor(text) {
        this.text = text;
        this.children = [];
        this.parent = null;
        this.level = 0;
        this.angle = 0;
        this.x = 0; this.y = 0;
        this.weight = 1;
        this.color = '#333';
        this.width = 0; this.height = 30;
        this.done = false;          // флаг выполненности
        this.lines = null;
        this.href = null;           // http(s)/mailto — клик только в PDF
        this.assignee = null;       // @ответственный
        this.initials = null;
        this.deadlineLabel = null;  // !дедлайн
        this.deadlineDate = null;
        this.overdue = false;
        this.note = null;           // // подпись под блоком
        this.sourceLine = null;
    }
}

/** Подпись узла: «Текст // заметка» (пробел перед // обязателен — не путать с http://). */
function extractInlineNodeNote(str) {
    const s = String(str == null ? '' : str);
    const m = s.match(/^(.*?)\s+\/\/\s*(.+)$/);
    if (!m) return { text: s, note: null };
    const note = String(m[2] || '').trim();
    return { text: String(m[1] || '').trim(), note: note || null };
}

// Очистка текста узла от маркеров статуса (единый набор: готово/выполнено/done/ok/…)
function cleanNodeText(str) {
    const extracted = typeof extractInlineNodeNote === 'function'
        ? extractInlineNodeNote(str)
        : { text: str, note: null };
    let base;
    if (typeof parseDiagramDoneMarker === 'function') {
        base = parseDiagramDoneMarker(extracted.text);
    } else {
        let done = false;
        let text = extracted.text;
        const statusMatch = text.match(/Статус:\s*(готово|выполнено)/i);
        if (statusMatch) {
            done = true;
            text = text.replace(/Статус:\s*(готово|выполнено)/i, '').trim();
        }
        if (!done) {
            const suffixMatch = text.match(/\s*[\(\[ ]?(готово|выполнено)[\)\] ]?\s*$/i);
            if (suffixMatch) {
                done = true;
                text = text.replace(/\s*[\(\[ ]?(готово|выполнено)[\)\] ]?\s*$/i, '').trim();
            }
        }
        base = { text, done };
    }
    if (typeof parseDiagramNodeMeta === 'function') {
        const meta = parseDiagramNodeMeta(base.text);
        return {
            text: meta.text,
            done: base.done,
            assignee: meta.assignee,
            initials: meta.initials,
            deadlineLabel: meta.deadlineLabel,
            deadlineDate: meta.deadlineDate,
            overdue: meta.overdue,
            note: extracted.note
        };
    }
    return {
        text: base.text,
        done: base.done,
        assignee: null,
        initials: null,
        deadlineLabel: null,
        deadlineDate: null,
        overdue: false,
        note: extracted.note
    };
}

// Парсинг текста с отступами в дерево.
// Одинаковый отступ — соседи; больший — дети строки выше (и для → Горизонт, и для ↓ Вертикаль).
// Подпись под блоком: «Узел // текст» или отдельная строка «// текст» (как в BPMN).
const TREE_ID_SUFFIX = /\s+\[@(?:id|ид)\s+([\p{L}\p{N}_-]+)\]\s*$/iu;
const TREE_LINK_DIRECTIVE = /^@(?:link|связь)(?:\s|$)/iu;
const TREE_LINK = /^@(?:link|связь)\s+([\p{L}\p{N}_-]+)\s*->\s*([\p{L}\p{N}_-]+)$/iu;

function treeExtraLinks(root, declarations, diagnostics) {
    const byId = new Map();
    const outgoing = new Map();
    const walk = (node) => {
        outgoing.set(node, node.children.slice());
        if (node.referenceId) {
            if (byId.has(node.referenceId)) {
                byId.set(node.referenceId, null);
                diagnostics.push(diag('warning', `Повторяется ID «${node.referenceId}»`, { line: node.sourceLine, code: 'tree_duplicate_id' }));
            } else byId.set(node.referenceId, node);
        }
        node.children.forEach(walk);
    };
    walk(root);
    const links = [];
    for (const { text, line } of declarations) {
        const match = TREE_LINK.exec(text);
        if (!match) {
            diagnostics.push(diag('warning', 'Запишите связь как @связь предок -> потомок или @link parent -> child', { line, code: 'tree_bad_link' }));
            continue;
        }
        const from = byId.get(match[1]);
        const to = byId.get(match[2]);
        if (!from || !to) {
            diagnostics.push(diag('warning', 'Связь требует двух существующих уникальных ID', { line, code: 'tree_missing_id' }));
            continue;
        }
        if (outgoing.get(from).includes(to)) {
            diagnostics.push(diag('warning', 'Такая связь уже есть', { line, code: 'tree_duplicate_link' }));
            continue;
        }
        const seen = new Set();
        const pending = [to];
        while (pending.length && !seen.has(from)) {
            const node = pending.pop();
            if (seen.has(node)) continue;
            seen.add(node);
            for (const child of outgoing.get(node)) pending.push(child);
        }
        if (seen.has(from)) {
            diagnostics.push(diag('warning', 'Связь образует цикл', { line, code: 'tree_cyclic_link' }));
            continue;
        }
        outgoing.get(from).push(to);
        links.push({ from, to });
    }
    return links;
}

function parseTree(text, opts) {
    opts = opts || {};
    const clean = text.replace(/·/g, ' ')
                      .replace(/\t/g, '    ');
    const rawLines = clean.split('\n');
    const lines = [];
    const declarations = [];
    rawLines.forEach((l, idx) => {
        const t = l.trim();
        if (!t || t.charAt(0) === '#') return; // # — только файл-комментарий; // обрабатываем ниже
        if (TREE_LINK_DIRECTIVE.test(t)) declarations.push({ text: t, line: idx + 1 });
        else lines.push({ text: l, line: idx + 1 });
    });
    if (!lines.length) return null;

    const diagnostics = [];

    // Опционально: заголовок: … — метаданные (не корень дерева)
    let startIdx = 0;
    const firstTrim = lines[0].text.trim();
    const titleVal = typeof parseDiagramTitleLine === 'function'
        ? parseDiagramTitleLine(firstTrim)
        : null;
    if (titleVal != null || /^(заголовок|title)\s*:/i.test(firstTrim)) {
        startIdx = 1;
    }
    // Иерархия: направление: вертикаль|горизонт — мета, не узел
    while (startIdx < lines.length
        && /^(направление|direction)\s*:/i.test(lines[startIdx].text.trim())) {
        startIdx++;
    }
    // Пропуск ведущих // до корня
    while (startIdx < lines.length && lines[startIdx].text.trim().slice(0, 2) === '//') {
        startIdx++;
    }
    if (startIdx >= lines.length) return null;

    function applyNoteTo(node, noteText) {
        if (!node || !noteText) return;
        const n = String(noteText).trim();
        if (!n) return;
        node.note = node.note ? (node.note + ' · ' + n) : n;
    }

    // Корень
    const rootLine = lines[startIdx].text.trim();
    const rootClean = cleanNodeText(rootLine.replace(TREE_ID_SUFFIX, ''));
    const rootLink = typeof parseMindmapNodeLink === 'function'
        ? parseMindmapNodeLink(rootClean.text)
        : { text: rootClean.text, href: null };
    const root = new MindMapNode(rootLink.text);
    root.referenceId = TREE_ID_SUFFIX.exec(rootLine)?.[1];
    root.done = rootClean.done;
    root.href = rootLink.href || null;
    root.assignee = rootClean.assignee || null;
    root.initials = rootClean.initials || null;
    root.deadlineLabel = rootClean.deadlineLabel || null;
    root.deadlineDate = rootClean.deadlineDate || null;
    root.overdue = !!rootClean.overdue;
    root.note = rootClean.note || null;
    root.sourceLine = lines[startIdx].line;
    root.level = 0;
    if (titleVal) root.diagramTitle = titleVal;

    let lastNode = root;
    const stack = [{ indent: 0, node: root }];
    for (let i = startIdx + 1; i < lines.length; i++) {
        const line = lines[i].text;
        const lineNo = lines[i].line;
        const trimmed = line.trim();
        if (!trimmed) continue;

        if (trimmed.slice(0, 2) === '//') {
            applyNoteTo(lastNode, trimmed.slice(2));
            continue;
        }

        const indent = line.match(/^[ ]*/)[0].length;
        if (indent % 4 !== 0) {
            diagnostics.push(diag('warning', `Отступ ${indent} пробелов — лучше кратно 4`, {
                line: lineNo,
                code: 'indent_not_multiple',
                hint: 'Используйте таб или 4 пробела на уровень'
            }));
        }
        const cleaned = cleanNodeText(trimmed.replace(TREE_ID_SUFFIX, ''));
        const linked = typeof parseMindmapNodeLink === 'function'
            ? parseMindmapNodeLink(cleaned.text)
            : { text: cleaned.text, href: null };
        const nodeText = linked.text;
        const nodeDone = cleaned.done;
        if (!nodeText) {
            diagnostics.push(diag('warning', 'Пустой узел пропущен', {
                line: lineNo,
                code: 'empty_node',
                hint: 'После маркера (готово) должно остаться имя'
            }));
            continue;
        }
        const node = new MindMapNode(nodeText);
        node.referenceId = TREE_ID_SUFFIX.exec(trimmed)?.[1];
        node.done = nodeDone;
        node.href = linked.href || null;
        node.assignee = cleaned.assignee || null;
        node.initials = cleaned.initials || null;
        node.deadlineLabel = cleaned.deadlineLabel || null;
        node.deadlineDate = cleaned.deadlineDate || null;
        node.overdue = !!cleaned.overdue;
        node.note = cleaned.note || null;
        node.sourceLine = lineNo;

        while (stack.length > 0 && stack[stack.length - 1].indent >= indent) stack.pop();
        const parent = stack.length === 0 ? root : stack[stack.length - 1].node;
        stack.push({ indent, node });

        parent.children.push(node);
        node.parent = parent;
        node.level = (parent.level || 0) + 1;
        lastNode = node;
    }
    root.extraLinks = treeExtraLinks(root, declarations, diagnostics);
    if (diagnostics.length && typeof attachDiagnostics === 'function') {
        attachDiagnostics(root, diagnostics);
    } else {
        root.diagnostics = diagnostics;
    }
    return root;
}

// Назначение цветов узлам
function assignColors(root, theme) {
    const palette = themes[theme];
    root.children.forEach((child, i) => {
        const color = palette[i % palette.length];
        setSubtreeColor(child, color);
    });
    root.color = '#666666';
}
function setSubtreeColor(node, branchColor) {
    const isDark = typeof document !== 'undefined' && document.body && document.body.classList.contains('dark');
    const fadeToward = isDark ? '#0f172a' : '#f1f5f9';
    // Плавное снижение яркости от ветки корня к листьям (мягко, без потери узнаваемости цвета)
    const depth = Math.max(0, (node.level || 1) - 1);
    const t = Math.min(0.36, depth * 0.11);
    node.color = (t <= 0.001 || typeof mixHex !== 'function')
        ? branchColor
        : mixHex(branchColor, fadeToward, t);
    node.children.forEach((ch) => setSubtreeColor(ch, branchColor));
}
