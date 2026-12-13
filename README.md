# Sensometer

Sensometer maps sensory detail in English prose. Open a note in editing view and choose **Open sensory map** from the ribbon or command palette. The pane starts in the right sidebar. You can move or resize it like any other Obsidian tab.

Read from top to bottom. Wider areas mean more of the surrounding prose contains sensory detail. The colors show sight, sound, smell, taste, touch, internal sensation, and kinesthesis. A sentence can contribute to several colors.

Hover to temporarily color sentences, drag to inspect a passage, or click to jump to it. Hover over a sense to isolate it, or click to keep it isolated. Move the slider toward **Detail** for shorter passages or **Smooth** for longer trends. Your Markdown stays unchanged.

## Optional editor cues

In Sensometer settings, enable **Show sentence color button** or **Show mini map button**. Use the new ribbon buttons independently, even with the sidebar closed.

The mini map can sit over the scrollbar, in the top right of the editor, or in both places. Click or drag in the corner map to scroll without moving the caret. For the scrollbar, choose stacked curves, a blended strip, or individual sentence markers. Both smoothed styles follow the sidebar slider.

## Models and privacy

**Compact** comes with the plugin and works offline immediately. **Contextual** uses BGE-base with a LoRA adapter trained for Sensometer. Selecting it downloads about 110 MB from [Hugging Face](https://huggingface.co/Xenova/bge-base-en-v1.5) and caches the weights on your device. It takes longer to process a note.

Both models analyze English prose locally. No note text is sent anywhere.

## Installation

Requires Obsidian 1.13 or later. Copy `main.js`, `manifest.json`, and `styles.css` from the release into `.obsidian/plugins/sensometer/` in your vault, then enable Sensometer under **Community plugins**.

To build from source with Node.js 24, run `npm ci --ignore-scripts` and `npm run check`. See [NOTICE.md](NOTICE.md) for model and dataset credits.
