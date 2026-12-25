// The same small app for Node.js, Bun, Deno and Cloudflare Workers. It asks the real DNS.
import { Hono } from 'hono'
import { customDomains } from '../../index.js'

const domains = customDomains({ target: 'example.com', certificateAuthority: 'letsencrypt.org' })
const app = new Hono()
app.route('/domains', domains.routes)
app.get('/shop', domains.tenant((name) => name === 'xn--pgbep1f.com' && { shop: 'B' }, { header: 'x-forwarded-host' }), (c) => c.json(c.get('tenant')))
export default app
