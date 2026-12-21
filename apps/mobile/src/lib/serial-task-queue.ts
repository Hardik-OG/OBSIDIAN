export function createSerialTaskQueue() {
  let tail: Promise<void> = Promise.resolve();

  return function run<T>(task: () => Promise<T>): Promise<T> {
    const current = tail.then(task, task);
    tail = current.then(() => undefined, () => undefined);
    return current;
  };
}
