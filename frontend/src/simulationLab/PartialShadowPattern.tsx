// Dots distinguish partial shadow from the diagonal hatching for payload power.
export function PartialShadowPattern({ id }: { id: string }) {
  return (
    <pattern id={id} patternUnits="userSpaceOnUse" width="7" height="7">
      <circle cx="3.5" cy="3.5" r="1" fill="var(--lab-reference-ink)" opacity="0.65" />
    </pattern>
  );
}
