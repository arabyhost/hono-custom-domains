import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Hono } from 'hono'
import { cleanDomain, customDomains, readableName } from '../index.js'

const TYPES = { A: 1, CNAME: 5, SOA: 6, TXT: 16, AAAA: 28, CAA: 257 }

/** A small DNS: { 'shop.example.com': { CNAME: ['…'] } }, answered the way Cloudflare and Google answer. */
function dns(records, zones = ['com', 'example.com', 'example.net', 'eg', 'com.eg']) {
  const asked = []
  const get = async (address) => {
    const url = new URL(address)
    const name = url.searchParams.get('name')
    const type = url.searchParams.get('type')
    asked.push(`${type} ${name}`)
    const Answer = []
    let at = name
    while (type !== 'CNAME' && records[at]?.CNAME) {
      Answer.push({ name: at, type: 5, data: `${records[at].CNAME[0]}.` })
      at = records[at].CNAME[0]
    }
    for (const data of records[at]?.[type] ?? []) Answer.push({ name: at, type: TYPES[type], data })
    const zone = zones.filter((z) => at === z || at.endsWith(`.${z}`)).sort((a, b) => b.length - a.length)[0]
    const soa = { name: zone, type: 6, data: 'ns.example. host.example. 1 2 3 4 5' }
    if (type === 'SOA' && at === zone) Answer.push(soa)
    const known = zones.includes(at) || Object.keys(records).some((n) => n === at || n.endsWith(`.${at}`))
    const found = Answer.some((a) => a.type === TYPES[type])
    return Response.json({ Status: known ? 0 : 3, ...(Answer.length ? { Answer } : {}), ...(found ? {} : { Authority: [soa] }) })
  }
  return { fetch: get, asked }
}

const TARGET = { 'to.example.net': { A: ['203.0.113.10'], AAAA: ['2001:db8::10'] } }
const make = (records, more = {}) =>
  customDomains({ target: 'to.example.net', addresses: ['203.0.113.10', '2001:DB8:0::10'], dns: dns({ ...TARGET, ...records }), ...more })
const codes = (status) => status.problems.map((p) => p.code)

test('a subdomain with the right CNAME is ready', async () => {
  const status = await make({ 'shop.example.com': { CNAME: ['to.example.net'] } }).check('https://Shop.Example.com/')
  assert.equal(status.ready, true)
  assert.equal(status.zone, 'example.com')
  assert.deepEqual(status.records, [{ type: 'CNAME', host: 'shop', name: 'shop.example.com', value: 'to.example.net', ok: true }])
})

test('a domain without a subdomain takes addresses, because it cannot hold a CNAME', async () => {
  const status = await make({ 'example.com': { A: ['203.0.113.10'] } }).check('example.com')
  assert.equal(status.ready, true)
  assert.deepEqual(status.records.map((r) => [r.type, r.host, r.ok]), [['A', '@', true], ['AAAA', '@', false]])
  const alias = await make({ 'example.com': { A: ['203.0.113.10'] } }, { addresses: undefined }).check('example.com')
  assert.deepEqual(alias.records.map((r) => [r.type, r.host, r.value, r.ok]), [['ALIAS', '@', 'to.example.net', true]])
})

test('no record yet, another server, and an old address next to the right one', async () => {
  const none = await make({ 'example.com': { A: ['198.51.100.7'] } }).check('shop.example.com')
  assert.deepEqual(codes(none), ['no_record'])
  const other = await make({ 'shop.example.com': { A: ['198.51.100.7'] } }).check('shop.example.com')
  assert.deepEqual(other.problems[0], {
    code: 'other_server',
    found: ['198.51.100.7'],
    message: 'shop.example.com leads to another server (198.51.100.7). Change its record to the one below.',
  })
  const both = await make({ 'example.com': { A: ['203.0.113.10', '198.51.100.7'] } }).check('example.com')
  assert.deepEqual(codes(both), ['old_address_left'])
})

test('a forgotten AAAA record is found', async () => {
  const status = await make({ 'example.com': { A: ['203.0.113.10'], AAAA: ['2001:db8:ffff::1'] } }).check('example.com')
  assert.equal(status.ready, false)
  assert.deepEqual(codes(status), ['old_ipv6_left'])
  assert.deepEqual(status.problems[0].found, ['2001:db8:ffff::1'])
})

test('Cloudflare’s proxy is named, not called "another server"', async () => {
  assert.deepEqual(codes(await make({ 'example.com': { A: ['104.21.3.4', '172.67.1.2'] } }).check('example.com')), ['behind_cloudflare'])
})

test('names nobody registered, also under com.eg', async () => {
  for (const name of ['nobody.com', 'shop.nobody.com', 'shop.nobody.com.eg']) {
    const status = await make({}).check(name)
    assert.deepEqual(codes(status), ['not_registered'], name)
    assert.deepEqual(status.records, [])
  }
})

test('each customer proves a domain with a value of their own', async () => {
  const proof = { secret: 'a sentence of more than 32 characters', label: '_saas' }
  const first = await make({ 'shop.example.com': { CNAME: ['to.example.net'] } }, { proof }).check('shop.example.com', { account: '1' })
  assert.deepEqual(codes(first), ['proof_missing'])
  const wanted = first.records.find((r) => r.type === 'TXT')
  assert.equal(wanted.host, '_saas.shop')
  assert.match(wanted.value, /^[0-9a-f]{32}$/)
  for (const written of [`"${wanted.value}"`, wanted.value, `"${wanted.value.slice(0, 9)}" "${wanted.value.slice(9)}"`]) {
    const records = { 'shop.example.com': { CNAME: ['to.example.net'] }, '_saas.shop.example.com': { TXT: ['"other"', written] } }
    assert.equal((await make(records, { proof }).check('shop.example.com', { account: '1' })).ready, true)
    assert.deepEqual(codes(await make(records, { proof }).check('shop.example.com', { account: '2' })), ['proof_differs'])
  }
})

test('CAA records that refuse the certificate authority are found on the parent, where the new one belongs', async () => {
  const records = { 'shop.example.com': { CNAME: ['to.example.net'] }, 'example.com': { CAA: ['0 issue "ca.example; policy=ev"', '0 iodef "mailto:a@example.com"'] } }
  const status = await make(records, { certificateAuthority: 'letsencrypt.org' }).check('shop.example.com')
  assert.deepEqual(codes(status), ['certificate_blocked'])
  assert.deepEqual(status.records.at(-1), { type: 'CAA', host: '@', name: 'example.com', value: '0 issue "letsencrypt.org"', ok: false })
  // The same record in the form of RFC 3597: 0 issue "letsencrypt.org"
  records['example.com'].CAA.push('\\# 22 00 05 69 73 73 75 65 6c 65 74 73 65 6e 63 72 79 70 74 2e 6f 72 67')
  assert.equal((await make(records, { certificateAuthority: 'letsencrypt.org' }).check('shop.example.com')).ready, true)
})

test('the second resolver answers when the first one does not', async () => {
  const good = dns({ ...TARGET, 'shop.example.com': { CNAME: ['to.example.net'] } })
  const flaky = async (address, init) => (address.startsWith('https://first') ? new Response('', { status: 500 }) : good.fetch(address, init))
  const options = { target: 'to.example.net', dns: { resolvers: ['https://first/', 'https://second/'], fetch: flaky } }
  assert.equal((await customDomains(options).check('shop.example.com')).ready, true)
  const dead = customDomains({ target: 'to.example.net', dns: { fetch: async () => Promise.reject(new Error('no network')) } })
  const app = new Hono().route('/domains', dead.routes)
  const answer = await app.request('/domains?domain=shop.example.com')
  assert.equal(answer.status, 503)
  assert.deepEqual(await answer.json(), { error: 'dns_unavailable' })
})

test('the address answers, in Arabic too, and keeps your own names', async () => {
  const app = new Hono()
  app.route('/domains', make({}, { lang: 'ar', own: ['example-saas.com'] }).routes)
  const get = async (domain) => {
    const answer = await app.request(`/domains?domain=${encodeURIComponent(domain)}`)
    return [answer.status, await answer.json()]
  }
  assert.deepEqual((await get('متجر.com'))[1].problems[0].message, 'الدومين \u2066متجر.com\u2069 غير مسجل، أو لم تُضبط سيرفرات أسمائه بعد.')
  assert.equal((await get('متجر.com'))[1].name, 'xn--pgbep1f.com')
  assert.deepEqual((await get('admin.example-saas.com')).map((x) => x.error ?? x), [422, 'reserved'])
  assert.deepEqual((await get('x.to.example.net')).map((x) => x.error ?? x), [422, 'reserved'])
  assert.deepEqual((await get('')).map((x) => x.error ?? x), [422, 'empty'])
})

test('field() hands the handler a clean name', async () => {
  const domains = make({})
  const app = new Hono()
  app.post('/connect', domains.field('json'), (c) => c.json(c.req.valid('json')))
  const post = (domain) =>
    app.request('/connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ domain, plan: 'pro' }) })
  assert.deepEqual(await (await post(' HTTPS://Shop.example.com ')).json(), {
    domain: { name: 'shop.example.com', readable: 'shop.example.com' },
    plan: 'pro',
  })
  const refused = await post('192.0.2.1')
  assert.equal(refused.status, 422)
  assert.equal((await refused.json()).error, 'address')
})

test('tenant() finds the customer of the domain, and asks once for many visitors', async () => {
  const domains = make({}, { own: ['app.example-saas.com'] })
  let lookups = 0
  const shops = { 'shop.example.com': { shop: 'A' }, 'xn--pgbep1f.com': { shop: 'B' } }
  const app = new Hono()
  app.use(domains.tenant(async (name) => (lookups++, shops[name])))
  app.get('/', (c) => c.text(c.get('tenant')?.shop ?? 'our own site'))
  const open = async (address) => (await app.request(address)).text()
  assert.deepEqual(await Promise.all([1, 2, 3].map(() => open('https://SHOP.example.com:8443/'))), ['A', 'A', 'A'])
  assert.equal(lookups, 1)
  assert.equal(await open('https://متجر.com/'), 'B')
  assert.equal(await open('https://app.example-saas.com/'), 'our own site')
  assert.equal((await app.request('https://unknown.example.org/')).status, 404)
  await app.request('https://unknown.example.org/')
  assert.equal(lookups, 3)
})

test('a lookup that failed is not remembered, and the memory stays small', async () => {
  const domains = make({})
  let broken = true
  const app = new Hono()
  app.use(domains.tenant(async (name) => { if (broken) throw new Error('database'); return name }, { size: 2 }))
  app.get('/', (c) => c.text(c.get('tenant')))
  app.onError((error, c) => c.text(error.message, 500))
  assert.equal((await app.request('https://a.example.com/')).status, 500)
  broken = false
  for (const name of ['a', 'b', 'c', 'a']) assert.equal(await (await app.request(`https://${name}.example.com/`)).text(), `${name}.example.com`)
})

test('behind your own proxy the name comes from its header', async () => {
  const app = new Hono()
  app.use(make({}).tenant((name) => ({ name }), { header: 'x-forwarded-host' }))
  app.get('/', (c) => c.text(c.get('tenant').name))
  const answer = await app.request('http://10.0.0.2/', { headers: { 'X-Forwarded-Host': 'shop.example.com, inner' } })
  assert.equal(await answer.text(), 'shop.example.com')
  assert.equal((await app.request('http://10.0.0.2/')).status, 404)
})

test('Caddy gets its yes or no', async () => {
  const app = new Hono().get('/ask', make({}).ask((name) => name === 'shop.example.com'))
  assert.equal((await app.request('/ask?domain=shop.example.com')).status, 200)
  assert.equal((await app.request('/ask?domain=evil.example.org')).status, 404)
  assert.equal((await app.request('/ask')).status, 404)
})

test('names as people paste them', () => {
  assert.deepEqual(cleanDomain('\u202bمتجر.مصر\u202c'), { name: 'xn--pgbep1f.xn--wgbh1c', readable: 'متجر.مصر' })
  assert.equal(cleanDomain('user@shop.example.com:8443/x?y#z').name, 'shop.example.com')
  for (const [text, error] of [['shop', 'one_label'], ['[::1]', 'address'], ['a_b.com', 'invalid'], ['printer.local', 'private'], ['  ', 'empty'], [null, 'empty'], [`${'a'.repeat(64)}.com`, 'invalid']])
    assert.equal(cleanDomain(text).error, error, String(text))
  assert.equal(readableName('xn--mgbh0fb.xn--r8jz45g'), 'مثال.例え')
})

test('wrong options are refused at once', async () => {
  await assert.rejects(customDomains({}).check('example.com'), /target/)
  await assert.rejects(customDomains({ target: 'no name' }).check('example.com'), /not a domain/)
  await assert.rejects(customDomains({ target: 'to.example.net', proof: { secret: 'short' } }).check('example.com'), /32 characters/)
})
