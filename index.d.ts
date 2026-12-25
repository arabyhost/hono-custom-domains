import type { Context, Env, Handler, Hono, MiddlewareHandler } from 'hono'

export type ProblemCode =
  | 'not_registered'
  | 'no_record'
  | 'other_server'
  | 'old_address_left'
  | 'old_ipv6_left'
  | 'behind_cloudflare'
  | 'proof_missing'
  | 'proof_differs'
  | 'certificate_blocked'

export type NameError = 'empty' | 'address' | 'one_label' | 'private' | 'invalid' | 'reserved'

export interface DomainRecord {
  type: 'A' | 'AAAA' | 'CNAME' | 'ALIAS' | 'TXT' | 'CAA'
  /** What to type in the DNS panel's "host" field: `@`, `shop`, … */
  host: string
  /** The same place written in full. */
  name: string
  value: string
  /** The DNS holds it already. */
  ok: boolean
}

export interface DomainStatus {
  /** In the form servers compare: `xn--…` for an Arabic name. */
  name?: string
  /** As its owner reads it. */
  readable?: string
  /** Where the customer manages the records: `example.com` for `shop.example.com`. Empty when it is not registered. */
  zone?: string
  ready: boolean
  records: DomainRecord[]
  problems: { code: ProblemCode | NameError; message: string; found?: string[] }[]
}

export interface CustomDomainsOptions {
  /** The name customers point a CNAME to, such as `customers.example-saas.com`. */
  target?: string
  /** Your fixed IPv4 and IPv6 addresses, for domains without a subdomain: those cannot hold a CNAME. */
  addresses?: string[]
  /** Names of your own that nobody may connect, and that `tenant` lets pass. */
  own?: string[]
  /** Who issues your certificates, such as `letsencrypt.org`: finds CAA records that would refuse it. */
  certificateAuthority?: string | string[]
  /** Asks for a TXT record that proves the domain belongs to this customer. Nothing is stored: the value is computed. */
  proof?: {
    /** 32 characters or more. Default: the variable CUSTOM_DOMAINS_SECRET (in `routes`). */
    secret?: string
    /** Default: `_verify`. */
    label?: string
  }
  /** The customer behind a request, so that each one gets a value of their own. */
  account?: (c: Context) => string | number | Promise<string | number>
  /** Language of the sentences. Default: `en`. */
  lang?: 'en' | 'ar'
  dns?: {
    /** Default: Cloudflare, then Google when Cloudflare does not answer. */
    resolvers?: string[]
    /** Milliseconds for one question. Default: 5000. */
    timeout?: number
    fetch?: typeof fetch
  }
}

export interface Memory {
  /** Seconds an answer is kept, also "unknown". Default: 30. */
  ttl?: number
  /** Names kept at most. Default: 1000. */
  size?: number
}

export interface CleanDomain {
  name: string
  readable: string
}

export interface CustomDomains {
  /** `GET /?domain=shop.example.com` answers a {@link DomainStatus}. Put your own sign-in in front of it. */
  routes: Hono
  /** The same check from your own code. */
  check: (domain: string, more?: { account?: string; lang?: 'en' | 'ar' }) => Promise<DomainStatus>
  /** Validates one field of a request: `domains.field('json')`, then `c.req.valid('json').domain.name`. */
  field: <T extends 'json' | 'form' | 'query' | 'param', K extends string = 'domain'>(
    where: T,
    key?: K,
  ) => MiddlewareHandler<
    any,
    string,
    { in: { [P in T]: { [P in K]: string } }; out: { [P in T]: { [P in K]: CleanDomain } & Record<string, unknown> } }
  >
  /** Finds the customer of the domain a visitor opened, in `c.get('tenant')`; answers 404 for an unknown one. */
  tenant: <T>(
    find: (name: string, c: Context) => T | null | undefined | false | Promise<T | null | undefined | false>,
    options?: Memory & {
      /** Read the name from this header, set by a proxy of yours. Without such a proxy visitors could write it themselves. */
      header?: string
    },
  ) => MiddlewareHandler<{ Variables: { tenant: T } }>
  /** The address Caddy asks before it creates a certificate. */
  ask: (find: (name: string, c: Context) => unknown, options?: Memory) => Handler
}

export declare function customDomains<E extends Env = any>(
  options: CustomDomainsOptions | ((c?: Context<E>) => CustomDomainsOptions),
): CustomDomains

/** Accepts what people paste and returns the name, or why it is not one. */
export declare function cleanDomain(input: unknown): (CleanDomain & { error?: undefined }) | { error: Exclude<NameError, 'reserved'>; name?: undefined }

/** `xn--mgbh0fb.com` becomes `مثال.com`. */
export declare function readableName(name: string): string
