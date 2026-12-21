export function createSubmissionGate() {
  let active = false;
  return async function runExclusive<T>(operation: () => Promise<T>): Promise<T | undefined> {
    if (active) return undefined;
    active = true;
    try {
      return await operation();
    } finally {
      active = false;
    }
  };
}

export async function runWithSubmissionState<T>(
  setBusy: (busy: boolean) => void,
  operation: () => Promise<T>,
): Promise<T> {
  setBusy(true);
  try {
    return await operation();
  } finally {
    setBusy(false);
  }
}
