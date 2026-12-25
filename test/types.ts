import { Hono } from 'hono'
import { cleanDomain, customDomains } from '../index.js'

const domains = customDomains({ target: 'customers.example-saas.com', addresses: ['203.0.113.10'], lang: 'ar' })
const shops = new Map<string, { id: number }>()

const app = new Hono()
app.route('/domains', domains.routes)
app.get('/ask', domains.ask((name) => shops.has(name)))
app.post('/connect', domains.field('json'), (c) => c.text(c.req.valid('json').domain.name.toUpperCase()))
app.get('/shop', domains.tenant((name) => shops.get(name)), (c) => c.text(c.get('tenant').id.toFixed()))

const status = await domains.check('shop.example.com', { account: '42' })
const missing: string[] = status.records.filter((r) => !r.ok).map((r) => `${r.type} ${r.host} ${r.value}`)
const found = cleanDomain(missing[0])
export const name: string = found.error ? '' : found.readable
// @ts-expect-error there is no such language
customDomains({ target: 'a.example.com', lang: 'xx' })
export default app
