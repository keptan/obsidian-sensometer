const SENSE_COLORS = {
  sight: "blue",
  sound: "purple",
  smell: "green",
  taste: "orange",
  touch: "pink",
  body: "yellow",
  kinesthesis: "cyan",
};

function readPalette(rules: CSSRuleList, supportsColor: (color: string) => boolean) {
  const common = new Map<string, string>();
  const light = new Map<string, string>();
  const dark = new Map<string, string>();

  for (const rule of rules) {
    if (!("selectorText" in rule) || !("style" in rule)) continue;
    const { selectorText, style } = rule as CSSStyleRule;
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

  function expand(value: string | undefined, variables: Map<string, string>, visited: Set<string>): string {
    if (!value || visited.size > 12) return "";
    return value.replace(/var\(\s*(--[\w-]+)(?:\s*,\s*([^()]*))?\s*\)/g,
      (reference, name: string, fallback?: string) => {
        if (!visited.has(name)) {
          const resolved = expand(variables.get(name), variables, new Set([...visited, name]));
          if (resolved && !resolved.includes("var(")) return resolved;
        }
        return fallback?.trim() || reference;
      });
  }

  function literalColor(value: string | undefined, variables: Map<string, string>, name: string) {
    const color = expand(value, variables, new Set([name]));
    // Filter out declarations, URLs, and contextual functions before color validation.
    return /^(?:#[\da-f]{3,8}|(?:rgba?|hsla?|oklch|oklab|lch|lab|color-mix)\([\w#.%+/,()\s-]+\))$/i.test(color)
      && !/\b(?:var|url|attr|env)\s*\(/i.test(color)
      && supportsColor(color) ? color : undefined;
  }

  const props: Record<string, string> = {};
  for (const [scheme, overrides] of [["light", light], ["dark", dark]] as const) {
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
