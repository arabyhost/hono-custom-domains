import { Hono } from 'hono'
import { env } from 'hono/adapter'
import { validator } from 'hono/validator'
import { check as compare } from './check.js'
import { say } from './messages.js'
import { cleanDomain, readableName } from './name.js'

export { cleanDomain, readableName }

/**
 * @param {import('./index.d.ts').CustomDomainsOptions | ((c?: import('hono').Context) => import('./index.d.ts').CustomDomainsOptions)} options
 */
export function customDomains(options) {
  const read = (c) => {
    const o = { lang: 'en', ...(typeof options === 'function' ? options(c) : options) }
    if (!o.target && !o.addresses?.length) throw new Error('hono-custom-domains: give a target, addresses, or both')
    if (o.target) {
      const { name } = cleanDomain(o.target)
      if (!name) throw new Error(`hono-custom-domains: "${o.target}" is not a domain name`)
      o.target = name
    }
    if (o.proof) {
      const secret = o.proof.secret ?? (c ? env(c).CUSTOM_DOMAINS_SECRET : undefined)
      if (!secret || secret.length < 32) {
        throw new Error('hono-custom-domains: proof.secret (or CUSTOM_DOMAINS_SECRET) needs 32 characters or more')
      }
      o.proof = { label: '_verify', ...o.proof, secret }
    }
    o.own = (o.own ?? []).map((name) => cleanDomain(name).name ?? name)
    return o
  }

  /** The cleaner, plus your own names: nobody may connect "admin.example-saas.com" as "their" domain. */
  const clean = (input, o) => {
    const found = cleanDomain(input)
    if (found.error) return found
    const taken = [o.target, ...o.own].filter(Boolean)
    return taken.some((name) => found.name === name || found.name.endsWith(`.${name}`)) ? { error: 'reserved' } : found
  }

  const refusal = (error, o) => ({ error, message: say(error, o.lang) })

  /** For your own code: a job that asks again every few minutes, for example. */
  const check = async (input, more = {}) => {
    const o = { ...read(), ...more }
    const found = clean(input, o)
    if (found.error) return { ready: false, records: [], problems: [{ code: found.error, message: say(found.error, o.lang) }] }
    return compare(found.name, found.readable, o)
  }

  const routes = new Hono()
  routes.get('/', async (c) => {
    const o = read(c)
    const found = clean(c.req.query('domain'), o)
    if (found.error) return c.json(refusal(found.error, o), 422)
    try {
      const account = o.account ? String(await o.account(c)) : ''
      return c.json(await compare(found.name, found.readable, { ...o, account }))
    } catch (error) {
      if (!String(error?.message).startsWith('DNS did not answer')) throw error
      c.header('Retry-After', '30')
      return c.json({ error: 'dns_unavailable' }, 503)
    }
  })

  /** Hono's validator: reads one field, answers 422 with a sentence, or gives the handler { name, readable }. */
  const field = (where, key = 'domain') =>
    validator(where, (value, c) => {
      const o = read(c)
      const found = clean(value?.[key], o)
      return found.error ? c.json(refusal(found.error, o), 422) : { ...value, [key]: found }
    })

  /** One lookup for a name, kept for a while, and shared by the requests that arrive together. */
  const remember = (find, { ttl = 30, size = 1000 } = {}) => {
    const kept = new Map()
    return (name, c) => {
      const now = Date.now()
      const old = kept.get(name)
      if (old && old.until > now) return old.answer
      const answer = Promise.resolve(find(name, c)).catch((error) => {
        kept.delete(name)
        throw error
      })
      kept.delete(name)
      kept.set(name, { until: now + ttl * 1000, answer })
      // A Map keeps its order, so the first one is the oldest.
      if (kept.size > size) kept.delete(kept.keys().next().value)
      return answer
    }
  }

  /** Whose site is this? Puts what `find` returns into c.get('tenant'), or answers 404. */
  const tenant = (find, { header, ...memory } = {}) => {
    const look = remember(find, memory)
    return async (c, next) => {
      const host = header ? (c.req.header(header) ?? '').split(',')[0] : new URL(c.req.url).host
      const { name } = cleanDomain(host)
      if (name && read(c).own.includes(name)) return next()
      const found = name ? await look(name, c) : null
      if (!found) return c.text('Unknown domain', 404)
      c.set('tenant', found)
      await next()
    }
  }

  /** Caddy asks here before it creates a certificate (`on_demand_tls { ask … }`): 200 for a known name, 404 otherwise. */
  const ask = (find, memory) => {
    const look = remember(find, memory)
    return async (c) => {
      const { name } = cleanDomain(c.req.query('domain'))
      return name && (await look(name, c)) ? c.body(null, 200) : c.text('Unknown domain', 404)
    }
  }

  return { routes, check, field, tenant, ask }
}
