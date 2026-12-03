import { useEffect, useEffectEvent } from "react";

export function useAbandonResultFocus(isRequestControl: (target: Node) => boolean, abandon: () => void) {
  const checkInteraction = useEffectEvent((event: Event) => {
    if (event.target instanceof Node && isRequestControl(event.target)) return;
    abandon();
  });

  useEffect(() => {
    function onInteraction(event: Event) {
      checkInteraction(event);
    }

    document.addEventListener("focusin", onInteraction);
    document.addEventListener("pointerdown", onInteraction);
    document.addEventListener("click", onInteraction, true);
    window.addEventListener("blur", onInteraction);
    return () => {
      document.removeEventListener("focusin", onInteraction);
      document.removeEventListener("pointerdown", onInteraction);
      document.removeEventListener("click", onInteraction, true);
      window.removeEventListener("blur", onInteraction);
    };
  }, []);
}
