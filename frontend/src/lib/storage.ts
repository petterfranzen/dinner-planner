/**
 * A browser can block saved data for the site, and every read or write of what
 * it keeps then throws. Anything that touches storage goes through here, so the
 * page still works and simply forgets.
 */
export function safely<T>(act: () => T, ifOff: T): T {
  try {
    return act();
  } catch {
    return ifOff;
  }
}
