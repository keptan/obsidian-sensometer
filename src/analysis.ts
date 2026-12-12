const SENSES = [
  { id: "sight", label: "Sight" },
  { id: "sound", label: "Sound" },
  { id: "smell", label: "Smell" },
  { id: "taste", label: "Taste" },
  { id: "touch", label: "Touch" },
  { id: "body", label: "Internal sensation" },
  { id: "kinesthesis", label: "Kinesthesis" },
];

const sentenceSegmenter = typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter("en", { granularity: "sentence" })
  : {
    *segment(text: string) {
      for (const match of text.matchAll(/.+?(?:[.!?]+["’”']*(?=\s)|$)/gu)) {
        yield { segment: match[0], index: match.index };
      }
    },
  };
function maskInlineMarkdown(line: string) {
  // Keep UTF-16 offsets intact so the results can be applied to the source editor.
  const blank = (text: string) => " ".repeat(text.length);
  const marker = "\uE000";
  const hide = (text: string) => marker.repeat(text.length);
  return line
    .replace(/(`+).*?\1(?!`)/g, hide)
    .replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, hide)
    .replace(/\[\[([^\]\n]*)\]\]/g, (text, inside: string) => {
      const alias = inside.lastIndexOf("|");
      if (alias < 0) return blank("[[") + inside.replace(/[#^]/g, " ") + blank("]]");
      return " ".repeat(3 + alias) + inside.slice(alias + 1) + blank("]]");
    })
    .replace(/\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g,
      (text, label: string) => " " + label + " ".repeat(text.length - label.length - 1))
    .replace(/https?:\/\/[^\s<>]*[^\s<>.,!?;:)'"]/gi, hide)
    .replace(/<\/?[a-z][^>]*>/gi, blank)
    .replace(/^\s{0,3}(?:#{1,6}\s+|(?:>\s*)+|(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)/, blank)
    .replace(/[*_~]/g, " ");
}

function* proseBlocks(source: string) {
  let offset = 0;
  let blockStart = 0;
  let lines: string[] = [];
  let fence = null;
  let frontmatter = false;
  for (const rawLine of source.split("\n")) {
    const line = rawLine.replace(/\r$/, " ");
    const trimmed = line.trim();
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
    const opensFrontmatter = offset === 0 && trimmed === "---";
    const startsBlock = /^\s{0,3}(?:#{1,6}\s|>|(?:[-+*]|\d+[.)])\s)/.test(line);
    const hidden = opensFrontmatter || frontmatter || fence || fenceMatch
      || /^(?: {4}|\t)|^\s*\[[^\]]+\]:/.test(line)
      || /^(?:[-*_]\s*){3,}$/.test(trimmed);
    if ((hidden || !trimmed || startsBlock) && lines.length) {
      yield { offset: blockStart, text: lines.join(" ") };
      lines = [];
    }
    if (opensFrontmatter) frontmatter = true;
    else if (frontmatter) frontmatter = trimmed !== "---" && trimmed !== "...";
    else if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence[0]
          && fenceMatch[1].length >= fence.length && !fenceMatch[2]) fence = null;
    } else if (fenceMatch) {
      fence = fenceMatch[1];
    } else if (!hidden && trimmed) {
      if (!lines.length) blockStart = offset;
      lines.push(maskInlineMarkdown(line));
    }
    offset += rawLine.length + 1;
  }
  if (lines.length) yield { offset: blockStart, text: lines.join(" ") };
}

function sentenceSpans(source: string) {
  const spans = [];
  for (const block of proseBlocks(source)) {
    const splitText = block.text.replace(/\b(Mr|Mrs|Ms|Dr|Prof|Gen|Capt)\./g, "$1\uE001");
    for (const { segment: proxy, index } of sentenceSegmenter.segment(splitText)) {
      const segment = block.text.slice(index, index + proxy.length);
      if (!/\p{L}/u.test(segment)) continue;
      const from = segment.search(/[^\s\uE000]/);
      const to = segment.replace(/[\s\uE000]+$/, "").length;
      spans.push({
        from: block.offset + index + from,
        to: block.offset + index + to,
        text: segment.replace(/[\s\uE000]+/g, " ").trim(),
      });
    }
  }
  return spans;
}

export { sentenceSpans, SENSES };
