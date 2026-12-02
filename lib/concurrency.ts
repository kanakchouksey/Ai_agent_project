/**
 * Simple async concurrency limiter so we never exceed API rate/parallelism caps.
 */
export function createLimiter(maxConcurrent: number) {
  let active = 0;
  const queue: Array<() => void> = [];

  const next = () => {
    if (active >= maxConcurrent || queue.length === 0) return;
    const resolve = queue.shift();
    if (resolve) {
      active++;
      resolve();
    }
  };

  return async function run<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= maxConcurrent) {
      await new Promise<void>((resolve) => queue.push(resolve));
    } else {
      active++;
    }

    try {
      return await fn();
    } finally {
      active--;
      next();
    }
  };
}
