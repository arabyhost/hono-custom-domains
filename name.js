// A domain name as people type it, brought to the one form a server compares.

/** Names no customer can own on the public internet (RFC 2606, RFC 6761, RFC 6762, ICANN 2024). */
const PRIVATE = /\.(alt|example|internal|invalid|local|localhost|onion|test)$/

/** Punycode to Unicode (RFC 3492): "xn--mgbh0fb" becomes "مثال". Returns the label unchanged when it is not valid. */
function decodeLabel(label) {
  if (!label.startsWith('xn--')) return label
  const text = label.slice(4)
  const cut = text.lastIndexOf('-')
  const output = cut > 0 ? Array.from(text.slice(0, cut), (ch) => ch.codePointAt(0)) : []
  let n = 128
  let i = 0
  let bias = 72
  let at = cut > 0 ? cut + 1 : 0
  while (at < text.length) {
    const before = i
    for (let weight = 1, k = 36; ; k += 36) {
      if (at >= text.length) return label
      const ch = text.charCodeAt(at++)
      const digit = ch >= 97 && ch <= 122 ? ch - 97 : ch >= 48 && ch <= 57 ? ch - 22 : 99
      if (digit > 35) return label
      i += digit * weight
      const limit = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias
      if (digit < limit) break
      weight *= 36 - limit
    }
    const size = output.length + 1
    let delta = before === 0 ? Math.floor(i / 700) : (i - before) >> 1
    delta += Math.floor(delta / size)
    let k = 0
    for (; delta > 455; k += 36) delta = Math.floor(delta / 35)
    bias = k + Math.floor((36 * delta) / (delta + 38))
    n += Math.floor(i / size)
    i %= size
    if (n > 0x10ffff) return label
    output.splice(i++, 0, n)
  }
  return String.fromCodePoint(...output)
}

/** The name as its owner reads it: "xn--mgbh0fb.com" becomes "مثال.com". */
export const readableName = (name) => name.split('.').map(decodeLabel).join('.')

/**
 * Accepts what customers paste ("https://Shop.Example.com/cart", "متجر.com.", a name with invisible direction marks)
 * and returns { name, readable }, or { error }: "empty", "address" (an IP), "one_label", "private" or "invalid".
 */
export function cleanDomain(input) {
  let text = String(input ?? '')
    .replace(/[\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, '')
    .trim()
  if (!text) return { error: 'empty' }
  text = text.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^[^/?#@]*@/, '')
  text = text.split(/[/?#]/)[0].replace(/:\d+$/, '')
  let name
  try {
    // URL is in every runtime, and applies the same rules as a browser's address bar (UTS #46).
    name = new URL(`http://${text}`).hostname.replace(/\.$/, '')
  } catch {
    return { error: 'invalid' }
  }
  if (!name) return { error: 'empty' }
  if (name.startsWith('[') || /^[\d.]+$/.test(name)) return { error: 'address' }
  if (!name.includes('.')) return { error: 'one_label' }
  if (PRIVATE.test(name)) return { error: 'private' }
  const labels = name.split('.')
  const good = labels.every((label) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  if (!good || name.length > 253 || /^\d+$/.test(labels.at(-1))) return { error: 'invalid' }
  return { name, readable: readableName(name) }
}
