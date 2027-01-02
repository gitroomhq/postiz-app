// Request bodies are checked against this before a schema validates them.
// A long chat with every channel selected stays in the hundreds.
export const MAX_REQUEST_ARRAY_ITEMS = 10_000;

// Counts the items of every array in a parsed JSON value, nested ones
// included, and stops as soon as there are more than `max`.
// Not recursive: the nesting depth comes from the request.
export const hasMoreArrayItemsThan = (
  value: unknown,
  max = MAX_REQUEST_ARRAY_ITEMS
): boolean => {
  const pending: unknown[] = [value];
  let items = 0;

  while (pending.length) {
    const current = pending.pop();
    if (!current || typeof current !== 'object') {
      continue;
    }

    if (Array.isArray(current)) {
      items += current.length;
      if (items > max) {
        return true;
      }
    }

    for (const child of Object.values(current)) {
      if (child && typeof child === 'object') {
        pending.push(child);
      }
    }
  }

  return false;
};
