# hono-custom-domains

Let the customers of your [Hono](https://hono.dev) app use their own domains. This package does the part that fills support
inboxes: it cleans the name a customer typed, looks at the DNS, and says in one sentence which record is missing or wrong.
Then it finds the customer that belongs to a request.

The whole subject, with or without this package: [custom domains for SaaS, step by step](https://arabyhost.com/en/guides/custom-domains-for-saas/).

```sh
npm install hono-custom-domains
```

```js
import { Hono } from 'hono'
import { customDomains } from 'hono-custom-domains'

const domains = customDomains({
  target: 'customers.example-saas.com', // what a subdomain points to
  addresses: ['203.0.113.10'],          // for domains without a subdomain
  own: ['example-saas.com'],            // your own names
})

const app = new Hono()
app.route('/api/domains', domains.routes)
app.use('/shop/*', domains.tenant((name, c) => findShopByDomain(name)))
app.get('/shop/*', (c) => c.text(`Welcome to ${c.get('tenant').name}`))
```

`GET /api/domains?domain=https://Shop.Example.com/` answers:

```json
{
  "name": "shop.example.com",
  "readable": "shop.example.com",
  "zone": "example.com",
  "ready": false,
  "records": [
    { "type": "CNAME", "host": "shop", "name": "shop.example.com", "value": "customers.example-saas.com", "ok": false }
  ],
  "problems": [
    {
      "code": "other_server",
      "found": ["198.51.100.7"],
      "message": "shop.example.com leads to another server (198.51.100.7). Change its record to the one below."
    }
  ]
}
```

It runs on Cloudflare Workers, Node.js, Bun and Deno, with Hono 4.6 or later and Hono 5, and has no other dependency. DNS
questions go over HTTPS to Cloudflare, and to Google when Cloudflare does not answer. No account and no key are needed.

## What it finds

| `code` | What happened |
| --- | --- |
| `not_registered` | nobody owns the domain, or it has no nameservers yet |
| `no_record` | the name has no record |
| `other_server` | the name leads elsewhere, with the addresses in `found` |
| `old_address_left` | the right address is there, and an old one next to it: some visitors reach the old server |
| `old_ipv6_left` | the A record is right, but a forgotten AAAA record still sends IPv6 visitors to the old server |
| `behind_cloudflare` | Cloudflare's proxy is on, so nobody outside can see where the name leads |
| `proof_missing`, `proof_differs` | the TXT record that proves ownership is missing, or holds another value |
| `certificate_blocked` | a CAA record, often on the parent domain, does not let your certificate authority issue |

`records` is the list to show the customer. `host` is what most DNS panels want in their "host" field: `@`, `shop`,
`_verify.shop`. A domain without a subdomain cannot hold a CNAME, so it gets your `addresses`; without `addresses` it gets an
`ALIAS`, which only some DNS providers offer.

The end of the customer's domain (`example.com`, `example.com.eg`) is read from the DNS itself, so there is no list of
endings to keep up to date.

## Names as people type them

`cleanDomain()` accepts `https://Shop.Example.com/cart`, `shop.example.com.`, `متجر.com` or a name pasted with invisible
direction marks, and returns the form servers compare next to the form people read:

```js
cleanDomain('متجر.com') // { name: 'xn--pgbep1f.com', readable: 'متجر.com' }
cleanDomain('192.0.2.1') // { error: 'address' }
```

As a validator in front of your own handler, it answers 422 with a sentence, or hands you the clean name:

```js
app.post('/connect', domains.field('json'), async (c) => {
  const { domain } = c.req.valid('json')
  await save(domain.name)
  return c.json(await domains.check(domain.name))
})
```

## Prove that the domain is theirs

Without a proof, any customer can type a domain that already leads to you and belongs to another customer. With `proof`, each
customer gets a TXT record of their own. The value is computed from your secret, the domain and the account, so there is
nothing to store:

```js
customDomains({
  target: 'customers.example-saas.com',
  proof: { secret: process.env.CUSTOM_DOMAINS_SECRET }, // 32 characters or more
  account: (c) => c.get('user').id,
})
```

## Certificates with Caddy

[Caddy](https://caddyserver.com/docs/automatic-https#on-demand-tls) can create a certificate when the first visitor of a new
domain arrives, and asks your app first. `ask` is that address:

```js
app.get('/caddy/ask', domains.ask((name) => isConnected(name)))
```

```
{
  on_demand_tls {
    ask http://localhost:3000/caddy/ask
  }
}
```

Give `certificateAuthority: 'letsencrypt.org'` as an option, and the check also finds CAA records that would refuse it.

## Options

| Option | |
| --- | --- |
| `target` | the name customers point a CNAME to |
| `addresses` | your fixed IPv4 and IPv6 addresses |
| `own` | your own names: nobody may connect them, and `tenant` lets them pass |
| `certificateAuthority` | one or more, as written in CAA records: `letsencrypt.org`, `pki.goog`, … |
| `proof` | `{ secret, label }`; the label is `_verify` unless you change it |
| `account(c)` | the customer behind a request, for the proof |
| `lang` | language of the messages: `en` or `ar` |
| `dns` | `{ resolvers, timeout, fetch }` |

`tenant(find, options)` and `ask(find, options)` keep each answer for 30 seconds (`ttl`) and at most 1,000 names (`size`), so
a busy shop does not ask your database at every request. `tenant` reads the name from the request's address. Behind a proxy
of your own, give `header: 'x-forwarded-host'`, and only then: without a proxy that sets it, visitors could write it
themselves.

`check(domain, { account, lang })` is the same check for your own code, such as a job that looks again every few minutes.
DNS answers are cached around the world, so a corrected record can take as long as its old TTL to be seen.

## Good to know

- `routes` has no sign-in of its own. Put yours in front, so that strangers cannot use your app to ask the DNS.
- The names your visitors open are never sent anywhere. Only `routes` and `check` ask the DNS.
- To look at one domain by hand: [ArabyHost's DNS lookup](https://arabyhost.com/en/tools/dns-lookup/).

## Licence

MIT. Made by [ArabyHost](https://arabyhost.com/en/), an Arabic-first web host and domain seller in Cairo.
