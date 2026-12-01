import { useEffect, useRef, useState } from "react";

// Each use owns its request and result. App keeps these hooks mounted during
// workflow switches so requests can finish and results remain available.
export function useCancellableRequest<State>(initialState: State) {
  const [state, setState] = useState(initialState);
  const requestRef = useRef<AbortController | null>(null);

  useEffect(() => () => {
    const request = requestRef.current;
    requestRef.current = null;
    request?.abort();
  }, []);

  async function run(
    pendingState: State,
    execute: (signal: AbortSignal) => Promise<State | null>,
  ) {
    setState(pendingState);
    const request = new AbortController();
    const previous = requestRef.current;
    requestRef.current = request;
    previous?.abort();

    const result = await execute(request.signal);
    // Check after all response processing, including JSON parsing. A cancelled
    // request must not replace the result of a later submission.
    if (requestRef.current !== request) return;
    requestRef.current = null;
    if (result !== null) setState(result);
  }

  function cancel(cancelledState: State): boolean {
    const request = requestRef.current;
    if (request === null) return false;
    requestRef.current = null;
    request.abort();
    setState(cancelledState);
    return true;
  }

  return { state, setState, run, cancel };
}
