import { InputRule } from '@tiptap/react';
import { InlineMath, BlockMath } from '@tiptap/extension-mathematics';
import { normalizeLatex } from '@wecamp/messaging';

export const InlineFormula = InlineMath.extend({
  addInputRules() {
    return [new InputRule({ find: /(?<!\$)\$([^$\n]+)\$$/, handler: ({ state, range, match }) => {
      let latex: string;
      try { latex = normalizeLatex(match[1]); } catch { return null; }
      state.tr.replaceWith(range.from, range.to, this.type.create({ latex }));
    } })];
  },
});
export const BlockFormula = BlockMath.extend({
  addInputRules() {
    return [new InputRule({ find: /^\$\$([^$\n]+)\$\$$/, handler: ({ state, range, match }) => {
      const position = state.doc.resolve(range.from);
      if (position.depth !== 1) return null;
      let latex: string;
      try { latex = normalizeLatex(match[1]); } catch { return null; }
      state.tr.replaceWith(position.before(), position.after(), this.type.create({ latex }));
    } })];
  },
});
