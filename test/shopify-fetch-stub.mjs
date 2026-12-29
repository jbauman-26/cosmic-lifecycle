// CLI tests load this with --import so cosmic doctor never leaves the machine.
const spec = process.env.COSMIC_SHOPIFY_STUB ? JSON.parse(process.env.COSMIC_SHOPIFY_STUB) : null

if (spec) {
  const real = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = String(input)
    if (!url.includes('.myshopify.com')) return real(input, init)
    if (spec.blockNetwork) throw new Error('no network in this test')
    const json = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body ?? {}), { status, headers: { 'content-type': 'application/json' } })
    if (url.includes('/admin/oauth/access_token')) {
      if (spec.tokenStatus && spec.tokenStatus !== 200) return json(spec.tokenStatus, spec.tokenBody ?? { error: 'invalid_client' })
      return json(200, spec.grant ?? { access_token: 'shpat_qa_fake_offline_token_northwind', scope: 'read_orders', expires_in: 86399 })
    }
    if (url.includes('/graphql.json')) {
      if (spec.probeStatus && spec.probeStatus !== 200) return json(spec.probeStatus, spec.probeBody ?? { errors: 'unauthorized' })
      return json(200, spec.probe ?? { data: { shop: { name: 'Northwind' }, currentAppInstallation: { accessScopes: [{ handle: 'read_orders' }] } } })
    }
    throw new Error(`unexpected Shopify URL in stub: ${url}`)
  }
}
