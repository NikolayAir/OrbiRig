export function wordsSplitAcrossLines(elements: Element[]) {
  const range = document.createRange();
  return elements.flatMap(element => {
    const splitWords: string[] = [];
    const textNodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = textNodes.nextNode(); node; node = textNodes.nextNode()) {
      for (const { 0: word, index } of (node.textContent ?? "").matchAll(/\S+/g)) {
        range.setStart(node, index);
        range.setEnd(node, index + word.length);
        const lines = new Set([...range.getClientRects()].map(rect => Math.round(rect.top)));
        if (lines.size > 1) splitWords.push(word);
      }
    }
    return splitWords;
  });
}
