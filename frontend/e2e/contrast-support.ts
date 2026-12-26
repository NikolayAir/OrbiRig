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

// Check solid SVG paints and legend borders against selected backdrops. Each backdrop lists
// overlapping fills in paint order. Callers establish where they overlap.
// The sRGB calculation uses colour alpha and fill/stroke opacity. Rasterisation
// and compositing of whole elements or groups are outside this check.
export function plotPaintContrast(root: Element, options: {
  surface: string; backdrops: Record<string, string[]>; strokes: string[]; fills?: string[]; borders?: string[];
}) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  function colour(value: string) {
    if (!CSS.supports("color", value)) throw new Error(`Expected a solid colour, got ${value}`);
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = value;
    context.fillRect(0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data].map(channel => channel / 255);
  }
  function composite(paint: number[], surface: number[], opacity: number) {
    const alpha = paint[3] * opacity;
    return paint.slice(0, 3).map((value, index) => value * alpha + surface[index] * (1 - alpha));
  }
  function luminance(channels: number[]) {
    const [red, green, blue] = channels.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  }
  const surface = root.querySelector(options.surface);
  if (!surface) throw new Error(`Missing background element: ${options.surface}`);
  const backgroundLayers: number[][] = [];
  for (let element: Element | null = surface; element; element = element.parentElement) {
    const layer = colour(getComputedStyle(element).backgroundColor);
    backgroundLayers.push(layer);
    if (layer[3] === 1) break;
  }
  const background = backgroundLayers.reverse().reduce((surface, layer) => composite(layer, surface, 1), [1, 1, 1]);
  const surfaces = Object.entries(options.backdrops).map(([name, layers]) => [
    name,
    layers.reduce((surface, selector) => {
      const style = getComputedStyle(root.querySelector(selector)!);
      return composite(colour(style.fill), surface, parseFloat(style.fillOpacity));
    }, background),
  ] as const);
  function contrast(selector: string, property: "stroke" | "fill" | "borderTopColor") {
    const elements = [...root.querySelectorAll(selector)];
    if (elements.length === 0) throw new Error(`No elements for ${property} selector: ${selector}`);
    return elements.map(element => {
      const style = getComputedStyle(element);
      const paint = colour(style[property]);
      const opacity = property === "borderTopColor" ? 1 : parseFloat(style[`${property}Opacity`]);
      return {
        selector,
        ratios: Object.fromEntries(surfaces.map(([name, surface]) => {
          const foreground = luminance(composite(paint, surface, opacity));
          const background = luminance(surface);
          return [name, (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05)];
        })),
      };
    });
  }
  return {
    backdropLuminance: Object.fromEntries(surfaces.map(([name, surface]) => [name, luminance(surface)])),
    paints: [...options.strokes.flatMap(selector => contrast(selector, "stroke")),
      ...(options.fills ?? []).flatMap(selector => contrast(selector, "fill")),
      ...(options.borders ?? []).flatMap(selector => contrast(selector, "borderTopColor"))],
  };
}

// A forced-colours engine may leave the page's background colour unchanged.
// Resolve the system Canvas colour directly instead of using the page theme.
export function systemCanvas() {
  const probe = document.createElement("div");
  probe.style.backgroundColor = "Canvas";
  document.body.append(probe);
  const colour = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return colour;
}
