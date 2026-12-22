// Runs in the browser so contrast is measured against the actual painted colours.
export function visibleTextContrast(elements: Element[], backgroundSelector?: string) {
  function parseColour(value: string) {
    const rgb = /^rgba?\((\d+(?:\.\d+)?), (\d+(?:\.\d+)?), (\d+(?:\.\d+)?)(?:, ([\d.]+))?\)$/.exec(value);
    if (rgb) return [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255, Number(rgb[4] ?? 1)];
    const srgb = /^color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.]+))?\)$/.exec(value);
    if (srgb) return [Number(srgb[1]), Number(srgb[2]), Number(srgb[3]), Number(srgb[4] ?? 1)];
    throw new Error(`Unsupported colour ${value}`);
  }

  function composite([red, green, blue, alpha]: number[], surface: number[]) {
    return [red, green, blue].map((channel, index) => channel * alpha + surface[index] * (1 - alpha));
  }

  function luminance(channels: number[]) {
    const [red, green, blue] = channels.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  }

  return elements.filter(element => element.getClientRects().length > 0).map(element => {
    // A mirrored label can be painted over a sibling control's background.
    const backingControl = backgroundSelector ? element.parentElement?.querySelector(backgroundSelector) : null;
    if (backgroundSelector && !backingControl) throw new Error(`Missing background element ${backgroundSelector}`);
    const layers: number[][] = [];
    for (let node: Element | null = element; node; node = node === element && backingControl ? backingControl : node.parentElement) {
      const layer = parseColour(getComputedStyle(node).backgroundColor);
      if (layer[3] > 0) layers.push(layer);
      if (layer[3] === 1) break;
    }

    const background = layers.reverse().reduce((surface, layer) => composite(layer, surface), [1, 1, 1]);
    const foreground = luminance(composite(parseColour(getComputedStyle(element).color), background));
    const surface = luminance(background);
    return (Math.max(foreground, surface) + 0.05) / (Math.min(foreground, surface) + 0.05);
  });
}
