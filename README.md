# Sensometer

Sensometer is a fiction writing tool for Obsidian. It maps sensory detail across a draft. You might notice that you’ve described every inch of a crowded bar without mentioning a single sound.

[ProWritingAid’s Sensory Report](https://cdn.prowritingaid.com/ebook/ProWritingAid_EBook11.pdf#page=54) highlights sensory words. [Musical Text](https://community.obsidian.md/plugins/musical-text-highlighter) shows sentence rhythm through color. Sensometer reads whole sentences and plots how the mix of senses changes as a scene unfolds.

## Reading the map

Open a note in editing view and choose **Open sensory map** from the ribbon or command palette. The top of the map is the start of your note. Wider bands mean more of the surrounding prose evokes a sense.

The seven colors represent sight, sound, smell, taste, touch, internal sensation, and kinesthesis (the feeling of movement). A sentence can contribute to several bands. A narrow stretch might be exactly right for a fast exchange of dialogue.

Hover over the map to color the corresponding sentences, drag to inspect a passage, or click to jump there. Click a sense in the legend to isolate it. Move the slider toward **Detail** to see short passages or **Smooth** to see longer trends.

## Editor controls

Sentence colors and the mini map are off by default in 0.4. In **Settings → Sensometer**, enable **Show sentence color button** or **Show mini map button**, then use the ribbon buttons to switch them on and off.

The mini map can sit over the scrollbar, in the top right of the editor, or both. Click or drag in the corner map to scroll without moving the caret. The scrollbar can show stacked curves, a blended strip, or individual sentence markers.

## Installation and privacy

Install **Sensometer** from Obsidian's community plugins. It requires Obsidian 1.13 or later and works with English prose.

**Compact** works offline immediately. **Contextual** downloads about 110 MB of [BGE-base weights](https://huggingface.co/Xenova/bge-base-en-v1.5) on first use and applies a bundled LoRA adapter. Both models run locally. Your notes stay on your device.

To build from source with Node.js 24, run `npm ci --ignore-scripts` and `npm run check`. See [NOTICE.md](NOTICE.md) for credits.
