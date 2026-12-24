/** Swedish compounds can be longer than a phone is wide: long words get a smaller size. */
export function sizeOf(title: string): "s" | "m" | "l" {
  const longest = Math.max(...title.split(/[\s-]+/).map((word) => word.length));
  if (longest > 14 || title.length > 52) return "s";
  return longest > 11 || title.length > 30 ? "m" : "l";
}
