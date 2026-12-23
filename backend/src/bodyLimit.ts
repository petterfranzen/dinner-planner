/**
 * The JSON body cap: above the largest recipe the size rules allow (about 300 KB
 * when all of it is Chinese, at three bytes a character), so a far too large body is refused with a 413 before it is even parsed. It used to be
 * 1mb, which let one request carry a recipe far larger than anything the app
 * should store (see services/recipeLimits.ts). REQUEST_BODY_LIMIT to change.
 */
export function requestBodyLimit(): string {
  return process.env.REQUEST_BODY_LIMIT?.trim() || "512kb";
}
