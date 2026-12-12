const SENSE_COLORS = {
  sight: "blue",
  sound: "purple",
  smell: "green",
  taste: "orange",
  touch: "pink",
  body: "yellow",
  kinesthesis: "cyan",
};

function readPalette(rules, supportsColor) {
  const common = new Map();
  const light = new Map();
  const dark = new Map();

  for (const { selectorText, style } of rules) {
    if (!selectorText || !style) continue;
    for (const selector of selectorText.split(",").map((value) => value.trim())) {
      const targets = /^(?:body|html|:root)$/.test(selector) ? common
        : /^(?:body|html|:root)?\.theme-light$/.test(selector) ? light
        : /^(?:body|html|:root)?\.theme-dark$/.test(selector) ? dark
        : null;
      if (!targets) continue;
      for (let i = 0; i < style.length; i++) {
        const name = style.item(i);
        if (name.startsWith("--")) targets.set(name, style.getPropertyValue(name).trim());
      }
    }
  }

  function expand(value, variables, visited) {
    if (!value || visited.size > 12) return "";
    return value.replace(/var\(\s*(--[\w-]+)(?:\s*,\s*([^()]*))?\s*\)/g,
      (reference, name, fallback) => {
        if (!visited.has(name)) {
          const resolved = expand(variables.get(name), variables, new Set([...visited, name]));
          if (resolved && !resolved.includes("var(")) return resolved;
        }
        return fallback?.trim() || reference;
      });
  }

  function literalColor(value, variables, name) {
    const color = expand(value, variables, new Set([name]));
    // Filter out declarations, URLs, and contextual functions before color validation.
    return /^(?:#[\da-f]{3,8}|(?:rgba?|hsla?|oklch|oklab|lch|lab|color-mix)\([\w#.%+/,()\s-]+\))$/i.test(color)
      && !/\b(?:var|url|attr|env)\s*\(/i.test(color)
      && supportsColor(color) ? color : undefined;
  }

  const props = {};
  for (const [scheme, overrides] of [["light", light], ["dark", dark]]) {
    const variables = new Map([...common, ...overrides]);
    for (const [sense, color] of Object.entries(SENSE_COLORS)) {
      const name = `--color-${color}`;
      const value = literalColor(variables.get(name), variables, name)
        || literalColor(variables.get(`--${color}`), variables, name);
      if (value) props[`--sensometer-${sense}-${scheme}`] = value;
    }
  }
  return props;
}

export { readPalette };
