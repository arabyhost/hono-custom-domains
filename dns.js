// DNS over HTTPS, in the JSON form Cloudflare and Google both speak. It works where a runtime has no DNS of its own.

export const RESOLVERS = ['https://cloudflare-dns.com/dns-query', 'https://dns.google/resolve']
export const TYPE = { A: 1, NS: 2, CNAME: 5, SOA: 6, TXT: 16, AAAA: 28, CAA: 257 }

const plain = (name) => String(name).toLowerCase().replace(/\.$/, '')

/** "\# 22 00 05 69 73 …" (RFC 3597), the way some resolvers write a CAA record, to `0 issue "ca.example"`. */
function readCaa(data) {
  if (!data.startsWith('\\#')) return data
  const bytes = data.split(/\s+/).slice(2).join('').match(/../g)?.map((h) => parseInt(h, 16)) ?? []
  const text = String.fromCharCode(...bytes.slice(2))
  return `${bytes[0]} ${text.slice(0, bytes[1])} "${text.slice(bytes[1])}"`
}

/** "v=1" "2" becomes v=12: a long TXT record travels in pieces. */
const readTxt = (data) =>
  data.startsWith('"') ? (data.match(/"((?:[^"\\]|\\.)*)"/g) ?? []).map((part) => part.slice(1, -1).replace(/\\(.)/g, '$1')).join('') : data

export async function ask(name, type, { resolvers = RESOLVERS, fetch: get = fetch, timeout = 5000 } = {}) {
  let failure
  for (const resolver of resolvers) {
    try {
      const response = await get(`${resolver}?name=${encodeURIComponent(name)}&type=${type}`, {
        headers: { Accept: 'application/dns-json' },
        signal: AbortSignal.timeout(timeout),
      })
      if (!response.ok) throw new Error(`${resolver} answered ${response.status}`)
      const json = await response.json()
      // 0 = an answer, 3 = the name does not exist. Anything else says nothing about the name: ask the next one.
      if (json.Status !== 0 && json.Status !== 3) throw new Error(`${resolver} answered DNS status ${json.Status}`)
      const answers = json.Answer ?? []
      const wanted = answers.filter((a) => a.type === TYPE[type])
      const soa = [...answers, ...(json.Authority ?? [])].find((a) => a.type === TYPE.SOA)
      return {
        exists: json.Status === 0,
        zone: soa ? plain(soa.name) : '',
        aliases: answers.filter((a) => a.type === TYPE.CNAME).map((a) => plain(a.data)),
        values: wanted.map((a) =>
          type === 'TXT' ? readTxt(a.data) : type === 'CAA' ? readCaa(a.data) : type === 'SOA' ? a.data : plain(a.data),
        ),
      }
    } catch (error) {
      failure = error
    }
  }
  throw new Error(`DNS did not answer for ${name} (${type})`, { cause: failure })
}
