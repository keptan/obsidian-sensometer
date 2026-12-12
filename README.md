# Sensometer

<img width="890" height="349" alt="image" src="https://github.com/user-attachments/assets/e09991dd-6e15-4c9b-9b04-4cc60c6de709" />


Sensometer colors sentences in the Obsidian editor by the sense they evoke. The scrollbar shows where those details cluster, so you can spot a page of visual description that goes by without a sound.

It recognizes sight, sound, smell, taste, touch, internal sensation, and kinesthesis (the feeling of movement). Each sentence gets one color at most. Hover over it to see the label, or run **Show sensory breakdown** for a count by sense. Your Markdown stays unchanged.

Use the eye icon in the ribbon to toggle coloring. In settings, you can switch sentence colors and scrollbar markers on or off independently and borrow a palette from any installed theme.

## Models and privacy

**Compact** comes with the plugin and works offline immediately. **Contextual** uses BGE-base with a LoRA adapter trained for Sensometer. Selecting it downloads about 110 MB from [Hugging Face](https://huggingface.co/Xenova/bge-base-en-v1.5) and caches the weights on your device. It takes longer to process a note.

Both models analyze English prose locally. No note text is sent anywhere.

## Installation

Requires Obsidian 1.13 or later. Copy `main.js`, `manifest.json`, and `styles.css` from the latest release into `.obsidian/plugins/sensometer/` in your vault, then enable Sensometer under **Community plugins**.

To build from source with Node.js 24, run `npm ci --ignore-scripts` and `npm run check`. See [NOTICE.md](NOTICE.md) for model and dataset credits.
