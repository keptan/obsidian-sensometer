# Sensometer
Sensometer is a fiction writing tool for Obsidian. It maps sensory detail across a draft. You might notice that you’ve described every inch of a crowded bar without mentioning a single sound.

<img width="430" height="1254" alt="image" src="https://github.com/user-attachments/assets/a2e2a687-924b-43c8-87a8-d59c82e788d1" />


[ProWritingAid’s Sensory Report](https://cdn.prowritingaid.com/ebook/ProWritingAid_EBook11.pdf#page=54) highlights sensory words. [Musical Text](https://community.obsidian.md/plugins/musical-text-highlighter) shows sentence rhythm through color. Sensometer reads whole sentences and plots how the mix of senses changes as a scene unfolds.

## Reading the map

Open the sensory map from the ribbon or command palette. Read it from top to bottom, following the draft. Wider bands show where a sense is more prominent.

Each color represents one of seven senses — sight, sound, smell, taste, touch, internal sensation, and kinesthesis (the feeling of movement). A sentence can contribute to several bands.

Use the map to find passages worth rereading. A quiet stretch might be exactly right for a fast exchange of dialogue.

Optional sentence colors and a mini map are available in **Settings → Sensometer**.

## Installation and privacy

Install **Sensometer** from Obsidian's community plugins. It requires Obsidian 1.13 or later and works with English prose.

**Compact** works offline immediately. **Contextual** downloads about 110 MB of [BGE-base weights](https://huggingface.co/Xenova/bge-base-en-v1.5) on first use and applies a bundled LoRA adapter. Both models run locally. Your notes stay on your device.

To speed up repeat visits, Sensometer saves sentence hashes, model scores, and last-use times in local storage. The cache contains no sentence text. Entries expire after 30 days without use.

To build from source with Node.js 24, run `npm ci --ignore-scripts` and `npm run check`. See [NOTICE.md](NOTICE.md) for credits.
