import { fieldSpec, resolveNode } from '#components';
import { tr, type NodeId, type PropKey, type Transaction, type VariableType, type VariableValue } from '#core';

type Fig = Record<string, any>;

const guid = (value: Fig | undefined): string => value ? `${value.sessionID}:${value.localID}` : '';

export function figmaAssetKey(node: Fig): string | null {
  return typeof node.key === 'string' && node.key.length > 0 ? node.key : null;
}

const FIELDS: Record<string, string> = {
  CORNER_RADIUS: 'cornerRadius', PARAGRAPH_SPACING: 'paragraphSpacing', PARAGRAPH_INDENT: 'paragraphIndent',
  STROKE_WEIGHT: 'strokeWeight', STACK_SPACING: 'itemSpacing', STACK_COUNTER_SPACING: 'counterAxisSpacing',
  STACK_PADDING_LEFT: 'paddingLeft', STACK_PADDING_TOP: 'paddingTop', STACK_PADDING_RIGHT: 'paddingRight',
  STACK_PADDING_BOTTOM: 'paddingBottom', VISIBLE: 'visible', TEXT_DATA: 'characters', WIDTH: 'width', HEIGHT: 'height',
  FONT_FAMILY: 'fontFamily', OPACITY: 'opacity', FONT_SIZE: 'fontSize', LETTER_SPACING: 'letterSpacing', LINE_HEIGHT: 'lineHeight',
  RECTANGLE_TOP_LEFT_CORNER_RADIUS: 'cornerRadii/0', RECTANGLE_TOP_RIGHT_CORNER_RADIUS: 'cornerRadii/1',
  RECTANGLE_BOTTOM_RIGHT_CORNER_RADIUS: 'cornerRadii/2', RECTANGLE_BOTTOM_LEFT_CORNER_RADIUS: 'cornerRadii/3',
  BORDER_TOP_WEIGHT: 'strokeWeights/0', BORDER_RIGHT_WEIGHT: 'strokeWeights/1',
  BORDER_BOTTOM_WEIGHT: 'strokeWeights/2', BORDER_LEFT_WEIGHT: 'strokeWeights/3',
  MIN_WIDTH: 'minWidth', MAX_WIDTH: 'maxWidth', MIN_HEIGHT: 'minHeight', MAX_HEIGHT: 'maxHeight',
};

function register(index: Map<string, NodeId>, source: Fig, id: NodeId): void {
  if (source.guid) index.set(guid(source.guid), id);
  const key = figmaAssetKey(source);
  if (key) index.set(key, id);
}

function lookup(index: Map<string, NodeId>, ref: Fig | undefined): NodeId | undefined {
  return index.get(guid(ref?.guid)) ?? index.get(ref?.assetRef?.key);
}

function variableType(type: unknown): VariableType | undefined {
  if (type === 'FLOAT' || type === 'STRING' || type === 'BOOLEAN' || type === 'COLOR') return type;
}

function readValue(raw: Fig, type: VariableType): VariableValue | undefined {
  if (type === 'FLOAT' && Number.isFinite(raw.floatValue)) return raw.floatValue;
  if (type === 'STRING' && typeof raw.textValue === 'string') return raw.textValue;
  if (type === 'BOOLEAN' && typeof raw.boolValue === 'boolean') return raw.boolValue;
  if (type === 'COLOR' && [raw.colorValue?.r, raw.colorValue?.g, raw.colorValue?.b].every(Number.isFinite)) {
    const { r, g, b, a = 1 } = raw.colorValue;
    const clamp = (n: number) => Math.min(1, Math.max(0, n));
    return { r: clamp(r), g: clamp(g), b: clamp(b), a: Number.isFinite(a) ? clamp(a) : 1 };
  }
}

export class FigVariables {
  private readonly collections = new Map<string, NodeId>();
  private readonly variables = new Map<string, NodeId>();
  private readonly bound = new Set<NodeId>();

  private readonly tx: Transaction;
  private readonly skip: (kind: string) => void;

  constructor(tx: Transaction, skip: (kind: string) => void) {
    this.tx = tx;
    this.skip = skip;
  }

  import(nodes: Fig[], root: NodeId): void {
    const { tx } = this;
    const active = nodes.filter((node) => node.phase !== 'REMOVED');
    for (const n of active) {
      if (n.type !== 'VARIABLE_SET') continue;
      const modes = new Map<string, string>();
      for (const mode of n.variableSetModes ?? []) {
        if (mode.id) modes.set(guid(mode.id), String(mode.name ?? ''));
      }
      if (!modes.size) {
        this.skip('VARIABLE_SET');
        continue;
      }
      const id = tx.create('VARIABLE_COLLECTION', root, {
        name: String(n.name ?? tr('Коллекция')), modes: [...modes].map(([id, name]) => ({ id, name })),
        figmaAssetKey: figmaAssetKey(n),
      });
      register(this.collections, n, id);
    }
    const created: { source: Fig; id: NodeId; type: VariableType; collection: NodeId }[] = [];
    for (const n of active) {
      if (n.type !== 'VARIABLE') continue;
      const collection = lookup(this.collections, n.variableSetID);
      const type = variableType(n.variableResolvedType ?? n.variableData?.resolvedDataType);
      if (!collection || !type) {
        this.skip('VARIABLE');
        continue;
      }
      const id = tx.create('VARIABLE', collection, { name: String(n.name ?? ''), varType: type, figmaAssetKey: figmaAssetKey(n) });
      register(this.variables, n, id);
      created.push({ source: n, id, type, collection });
    }
    for (const { source, id, type, collection } of created) {
      const modes = new Set(tx.doc.get(collection, 'modes').map((mode) => mode.id));
      const values: Record<string, VariableValue> = {};
      const entries = source.variableDataValues?.entries ?? [];
      for (const entry of entries) {
        const mode = guid(entry.modeID);
        const value = this.value(entry.variableData?.value, type);
        if (modes.has(mode) && value !== undefined) values[mode] = value;
        else this.skip('VARIABLE_VALUE');
      }
      const first = tx.doc.get(collection, 'modes')[0];
      if (!entries.length && first) {
        const fallback = this.value(source.variableData?.value, type);
        if (fallback !== undefined) values[first.id] = fallback;
        else this.skip('VARIABLE_VALUE');
      }
      tx.set(id, 'varValues', values);
    }
  }

  private value(raw: Fig | undefined, type: VariableType): VariableValue | undefined {
    if (!raw) return;
    if (!raw.alias) return readValue(raw, type);
    const id = lookup(this.variables, raw.alias);
    if (id && this.tx.doc.get(id, 'varType') === type) return { type: 'ALIAS', id };
  }

  resolve(): void {
    for (const id of this.bound) resolveNode(this.tx.doc, this.tx, id);
  }

  bind(source: Fig, id: NodeId): PropKey[] {
    const changed: PropKey[] = [];
    const { tx } = this;
    const modes: Record<string, string> = {};
    for (const entry of source.variableModeBySetMap?.entries ?? []) {
      const collection = lookup(this.collections, entry.variableSetID);
      const mode = guid(entry.variableModeID);
      if (collection && !entry.variableSetExtensionID && tx.doc.get(collection, 'modes').some((item) => item.id === mode)) modes[collection] = mode;
      else this.skip('VARIABLE_MODE');
    }
    if (Object.keys(modes).length) {
      tx.set(id, 'variableModes', modes);
      changed.push('variableModes');
    }

    const bindings: Record<string, string> = {};
    const bind = (field: string | undefined, data: Fig | undefined): boolean => {
      const variable = lookup(this.variables, data?.value?.alias);
      const spec = field ? fieldSpec(field) : null;
      if (!field || !spec || !variable || tx.doc.get(variable, 'varType') !== spec.type) return false;
      bindings[field] = variable;
      return true;
    };
    for (const entry of source.variableConsumptionMap?.entries ?? []) {
      const data = entry.variableData;
      if (entry.variableField === 'FONT_STYLE') {
        const style = data?.value?.fontStyleValue?.asString ?? data;
        if (bind('fontStyle/fontWeight', style)) bind('fontStyle/italic', style);
        else this.skip('VARIABLE_BINDING');
      } else if (!bind(FIELDS[entry.variableField], data)) this.skip('VARIABLE_BINDING');
    }
    for (const [sourceKey, targetKey] of [['fillPaints', 'fills'], ['strokePaints', 'strokes']] as const) {
      const paints = source[sourceKey] ?? [];
      // Some Figma paints are omitted by the converter. Preserve indices only if every paint survived.
      const indicesMatch = paints.length === tx.doc.get(id, targetKey).length;
      paints.forEach((paint: Fig, i: number) => {
        if (paint.colorVar && !bind(indicesMatch && paint.type === 'SOLID' ? `${targetKey}/${i}` : undefined, paint.colorVar)) {
          this.skip('VARIABLE_BINDING');
        }
      });
    }
    if (Object.keys(bindings).length) {
      tx.set(id, 'boundVariables', bindings);
      this.bound.add(id);
      changed.push('boundVariables');
    }
    return changed;
  }
}
