// Observe the pane itself so split editors can remain active together. A
// background window may keep its layout even though its document is hidden.
export function watchVisibility(el: HTMLElement, change: (visible: boolean) => void) {
  const doc = el.ownerDocument;
  let intersecting = false;
  let visible = false;
  let stopped = false;
  const update = () => {
    if (stopped) return;
    const next = intersecting && !doc.hidden && el.isShown();
    if (next === visible) return;
    visible = next;
    change(next);
  };
  const observer = new IntersectionObserver(entries => {
    const entry = entries.at(-1);
    intersecting = !!entry?.isIntersecting && entry.intersectionRatio > 0;
    update();
  });
  observer.observe(el);
  doc.addEventListener("visibilitychange", update);
  return () => {
    stopped = true;
    observer.disconnect();
    doc.removeEventListener("visibilitychange", update);
  };
}
