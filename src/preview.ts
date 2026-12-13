import { editorInfoField, type Editor } from "obsidian";
import { StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";

const preview = StateEffect.define<DecorationSet>();
const marks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(current, transaction) {
    if (transaction.docChanged) return Decoration.none;
    for (const effect of transaction.effects) if (effect.is(preview)) return effect.value;
    return current;
  },
  provide: field => EditorView.decorations.from(field),
});

// Match the actual editor, including when two panes show the same file.
export class Editors {
  views = new Set<EditorView>();
  listeners = new Set<() => void>();

  extension() {
    const { views, listeners } = this;
    const notify = () => { for (const listener of listeners) listener(); };
    return [marks, ViewPlugin.fromClass(class {
      view: EditorView;
      constructor(view: EditorView) {
        this.view = view;
        views.add(view);
        notify();
      }
      update(update: ViewUpdate) {
        if (update.viewportChanged || update.selectionSet || update.geometryChanged) notify();
      }
      destroy() {
        views.delete(this.view);
        notify();
      }
    }), EditorView.domEventHandlers({ scroll: notify })];
  }

  find(editor: Editor) {
    for (const view of this.views) {
      if (view.state.field(editorInfoField, false)?.editor === editor) return view;
    }
  }

  show(view: EditorView, doc: Text, value: DecorationSet) {
    if (this.views.has(view) && view.state.doc.eq(doc) && view.state.field(marks, false) !== undefined) {
      view.dispatch({ effects: preview.of(value) });
    }
  }
}
