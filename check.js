// What is missing between a customer's domain and your server, record by record.
import { ask } from './dns.js'
import { say } from './messages.js'

/** Zones where people register names. A name that stops here has no owner yet, or no nameservers. */
const isRegistry = (zone) =>
  !zone.includes('.') || /^(ac|biz|co|com|edu|gen|go|gov|gob|gouv|info|me|mil|ne|net|nom|or|org|sch|web)\.[a-z]{2}$/.test(zone)

/** https://www.cloudflare.com/ips-v4 */
const CLOUDFLARE = (
  '173.245.48.0/20 103.21.244.0/22 103.22.200.0/22 103.31.4.0/22 141.101.64.0/18 108.162.192.0/18 190.93.240.0/20 ' +
  '188.114.96.0/20 197.234.240.0/22 198.41.128.0/17 162.158.0.0/15 104.16.0.0/13 104.24.0.0/14 172.64.0.0/13 131.0.72.0/22'
).split(' ')

const number = (ip) => ip.split('.').reduce((sum, part) => sum * 256 + Number(part), 0)
const inCloudflare = (ip) =>
  CLOUDFLARE.some((range) => {
    const [base, bits] = range.split('/')
    const size = 2 ** (32 - Number(bits))
    return Math.floor(number(ip) / size) === Math.floor(number(base) / size)
  })

/** One spelling for an address: "2001:DB8:0::1" and "2001:db8::1" are the same. */
const oneForm = (ip) => (ip.includes(':') ? new URL(`http://[${ip}]`).hostname.slice(1, -1) : ip)

/** The zone a name lives in, read from the DNS itself, so there is no list of endings to keep up to date. */
async function zoneOf(name, dns) {
  for (let at = name; at.includes('.'); at = at.slice(at.indexOf('.') + 1)) {
    const { zone, aliases } = await ask(at, 'SOA', dns)
    // Behind an alias the answer is about the alias's target, so ask about the name above it.
    if (!aliases.length && zone && (at === zone || at.endsWith(`.${zone}`))) return zone
  }
  return ''
}

/** The CAA records that decide who may issue a certificate: the nearest name that has any (RFC 8659). */
async function caaOf(name, zone, dns) {
  for (let at = name; ; at = at.slice(at.indexOf('.') + 1)) {
    const { values } = await ask(at, 'CAA', dns)
    if (values.length || at === zone || !at.includes('.')) return { at, values }
  }
}

const mayIssue = (records, authorities) => {
  const issuers = records.map((r) => r.match(/^\d+\s+issue\s+"?([^";]*)/i)).filter(Boolean).map((m) => m[1].trim().toLowerCase())
  return !issuers.length || issuers.some((issuer) => authorities.includes(issuer))
}

export async function token(secret, name, account) {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(JSON.stringify([name, account]))))
  return Array.from(bytes.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** `name` is already clean. See index.d.ts for the options and the answer. */
export async function check(name, readable, options) {
  const { target, addresses = [], certificateAuthority = [], proof, account = '', lang = 'en', dns } = options
  const own = addresses.map(oneForm)
  const problems = []
  const problem = (code, found) => problems.push({ code, ...(found?.length ? { found } : {}) })

  const [zone, a, aaaa, targetA, targetAaaa] = await Promise.all([
    zoneOf(name, dns),
    ask(name, 'A', dns),
    ask(name, 'AAAA', dns),
    target ? ask(target, 'A', dns) : { values: [] },
    target ? ask(target, 'AAAA', dns) : { values: [] },
  ])

  const registered = zone !== '' && !(isRegistry(zone) && !a.exists)
  const host = (at) => (at === zone ? '@' : at.slice(0, -zone.length - 1))
  const records = []

  // Where the name leads. The target's own addresses count too: some DNS panels flatten an alias into them.
  const ours = new Set([...own, ...targetA.values, ...targetAaaa.values.map(oneForm)])
  const aliased = Boolean(target) && a.aliases.includes(target)
  const wrong = aliased ? [] : a.values.filter((ip) => !ours.has(ip))
  const wrong6 = aliased ? [] : aaaa.values.map(oneForm).filter((ip) => !ours.has(ip))
  const right = aliased || (a.values.length > 0 && !wrong.length)

  if (target && name !== zone) {
    records.push({ type: 'CNAME', host: host(name), name, value: target, ok: right && !wrong6.length })
  } else if (own.length) {
    for (const ip of own) {
      const v6 = ip.includes(':')
      const there = v6 ? aaaa.values.map(oneForm).includes(ip) : a.values.includes(ip)
      records.push({ type: v6 ? 'AAAA' : 'A', host: host(name), name, value: ip, ok: there })
    }
  } else {
    // A name on its own cannot hold a CNAME (RFC 1034), so without fixed addresses it takes the DNS panel's ALIAS.
    records.push({ type: 'ALIAS', host: host(name), name, value: target, ok: right && !wrong6.length })
  }

  if (!registered) problem('not_registered')
  else if (!a.values.length && !aliased) problem('no_record')
  else if (wrong.length && wrong.every(inCloudflare)) problem('behind_cloudflare', wrong)
  else if (wrong.length && wrong.length < a.values.length) problem('old_address_left', wrong)
  else if (wrong.length) problem('other_server', wrong)
  // Browsers and certificate authorities try IPv6 first, so one forgotten AAAA keeps sending them to the old server.
  if (registered && right && wrong6.length) problem('old_ipv6_left', wrong6)

  if (proof) {
    const at = `${proof.label}.${name}`
    const value = await token(proof.secret, name, account)
    const { values } = registered ? await ask(at, 'TXT', dns) : { values: [] }
    const ok = values.includes(value)
    records.push({ type: 'TXT', host: host(at), name: at, value, ok })
    if (registered && !ok) problem(values.length ? 'proof_differs' : 'proof_missing')
  }

  const authorities = [certificateAuthority].flat().map((ca) => ca.toLowerCase())
  if (registered && authorities.length) {
    const caa = await caaOf(name, zone, dns)
    if (!mayIssue(caa.values, authorities)) {
      problem('certificate_blocked', caa.values)
      // Next to the ones that refuse us: a name with a CNAME cannot hold a CAA record of its own.
      records.push({ type: 'CAA', host: host(caa.at), name: caa.at, value: `0 issue "${authorities[0]}"`, ok: false })
    }
  }

  return {
    name,
    readable,
    zone: registered ? zone : '',
    ready: problems.length === 0,
    // Nobody can add a record to a domain that is not there yet.
    records: registered ? records : [],
    problems: problems.map((p) => ({ ...p, message: say(p.code, lang, { name: readable, found: p.found }) })),
  }
}
