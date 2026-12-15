/** Decimal string arithmetic: never round the saved weight through binary floats. */
export function remainingSplitWeight(
  received: unknown,
  returned: unknown,
  weights: unknown[],
): string | undefined {
  const values = [received, returned, ...weights].map((v) =>
    String(v ?? "")
      .trim()
      .replace(/^\./, "0."),
  );
  if (values.some((v) => !/^\d+(?:\.\d+)?$/.test(v))) return undefined;
  const scale = Math.max(...values.map((v) => (v.split(".")[1] || "").length));
  const amounts = values.map((v) => {
    const [whole, fraction = ""] = v.split(".");
    return BigInt(whole + fraction.padEnd(scale, "0"));
  });
  const result = amounts.slice(1).reduce((total, n) => total - n, amounts[0]);
  if (result < 0n) return undefined;
  const text = result.toString().padStart(scale + 1, "0");
  return scale ? (text.slice(0, -scale) + "." + text.slice(-scale)).replace(/\.?0+$/, "") : text;
}
