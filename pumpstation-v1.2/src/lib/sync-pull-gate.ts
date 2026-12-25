type Waiter = { mode: "action" | "pull"; resolve: (release: () => void) => void };
const queue: Waiter[] = [];
let activeActions = 0;
let pullActive = false;

function drain() {
  if (pullActive || !queue.length) return;
  if (queue[0].mode === "pull") {
    if (activeActions !== 0) return;
    const waiter = queue.shift()!;
    pullActive = true;
    waiter.resolve(() => { pullActive = false; drain(); });
    return;
  }
  while (queue[0]?.mode === "action" && !pullActive) {
    const waiter = queue.shift()!;
    activeActions += 1;
    waiter.resolve(() => { activeActions -= 1; drain(); });
  }
}

async function withGate<T>(mode: Waiter["mode"], operation: () => Promise<T>): Promise<T> {
  const release = await new Promise<() => void>((resolve) => {
    queue.push({ mode, resolve });
    drain();
  });
  try { return await operation(); }
  finally { release(); }
}

/** Normal secondary mutations/pushes share the reader side; primary-data replacement is exclusive. */
export function withSyncActionGate<T>(operation: () => Promise<T>) {
  return withGate("action", operation);
}

export function withSyncPullGate<T>(operation: () => Promise<T>) {
  return withGate("pull", operation);
}
