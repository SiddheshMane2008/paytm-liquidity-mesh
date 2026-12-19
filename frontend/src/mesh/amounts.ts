export const defaults = ['20,000', '5,00,000']
export const format = (n: number) =>
  n.toLocaleString('en-IN', {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })
export const rupees = (paise: number) => '₹' + format(paise / 100)
export function parse(s: string) {
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(s.trim()))
    return 0
  const value = Number(s.replaceAll(',', ''))
  return value <= 999999999 ? Math.round(value * 100) : 0
}
