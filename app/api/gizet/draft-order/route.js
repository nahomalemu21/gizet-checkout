export const dynamic = 'force-dynamic'

import { createHash } from 'node:crypto'
import { getShopifyToken } from '../../../lib/shopifyToken'

const GIZET_DB_ID = '32b16f746a51809eb396fc634b0e528b'
const OUTSIDE_ADDIS_DELIVERY_FEE = 800
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

function json(data, init = {}) {
  return Response.json(data, { ...init, headers: { ...corsHeaders, ...(init.headers || {}) } })
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: corsHeaders })
}

function cleanText(value) {
  return value === undefined || value === null ? '' : String(value).trim()
}

function customerFullName(customer) {
  return `${cleanText(customer?.first_name)} ${cleanText(customer?.last_name)}`.trim()
}

function sha256(value) {
  return createHash('sha256').update(String(value)).digest('hex')
}

function normalizedPhone(value) {
  let phone = cleanText(value).replace(/\D/g, '')
  if (phone.startsWith('0')) phone = `251${phone.slice(1)}`
  else if (phone.length === 9) phone = `251${phone}`
  return phone
}

function requestIp(request) {
  return cleanText(request.headers.get('x-forwarded-for')).split(',')[0].trim()
    || cleanText(request.headers.get('x-real-ip'))
}

async function sendMetaLead({ request, order, customer, lineItems, tracking }) {
  const pixelId = process.env.META_PIXEL_ID
  const token = process.env.META_CAPI_ACCESS_TOKEN
  if (!pixelId || !token) return { sent: false, reason: 'not_configured' }

  const phone = normalizedPhone(customer?.phone)
  const eventId = cleanText(tracking?.eventId) || `gizet_lead_${order.id}_${Date.now()}`
  const userData = {}
  if (phone) userData.ph = [sha256(phone)]
  if (tracking?.fbp) userData.fbp = cleanText(tracking.fbp)
  if (tracking?.fbc) userData.fbc = cleanText(tracking.fbc)
  const ip = requestIp(request)
  if (ip) userData.client_ip_address = ip
  const userAgent = cleanText(tracking?.userAgent) || cleanText(request.headers.get('user-agent'))
  if (userAgent) userData.client_user_agent = userAgent

  const items = Array.isArray(lineItems) ? lineItems : []
  const event = {
    event_name: 'Lead',
    event_time: Math.floor(Date.now() / 1000),
    event_id: eventId,
    event_source_url: cleanText(tracking?.eventSourceUrl) || cleanText(tracking?.landingPage),
    action_source: 'website',
    user_data: userData,
    custom_data: {
      currency: 'ETB',
      value: Number(order.total_price || 0),
      order_id: order.name,
      content_type: 'product',
      content_ids: items.map(item => cleanText(item.variant_id)).filter(Boolean),
      num_items: items.reduce((sum, item) => sum + Number(item.quantity || 0), 0),
    },
  }

  const payload = { data: [event], partner_agent: 'gizet_custom_checkout' }
  if (process.env.META_TEST_EVENT_CODE) payload.test_event_code = process.env.META_TEST_EVENT_CODE

  const response = await fetch(
    `https://graph.facebook.com/${encodeURIComponent(pixelId)}/events?access_token=${encodeURIComponent(token)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  )
  const result = await response.json().catch(() => ({}))
  if (!response.ok || result.error) {
    console.error('Meta Lead event failed:', result?.error?.message || response.status)
    return { sent: false, eventId, error: result?.error?.message || `Meta returned ${response.status}` }
  }
  return { sent: true, eventId, eventsReceived: result.events_received || 0 }
}

function tagList(value) {
  return cleanText(value).toLowerCase().split(',').map(tag => tag.trim()).filter(Boolean)
}

function includesAny(values, expected) {
  return expected.some(item => values.includes(item))
}

function paymentPolicy({ deliveryType, paymentPreference, customerRecord, riskSignals }) {
  const customerTags = tagList(customerRecord?.tags)
  const productSignals = (Array.isArray(riskSignals) ? riskSignals : [])
    .map(value => cleanText(value).toLowerCase())
    .filter(Boolean)
  const blocked = includesAny(customerTags, ['gizet-blocked', 'gizet-cod-blocked', 'failed-delivery-block'])
  const trusted = Number(customerRecord?.orders_count || 0) > 0
    || includesAny(customerTags, ['gizet-cod-approved', 'trusted-customer', 'repeat-customer'])
  const risky = includesAny(productSignals, ['deposit-required', 'high-risk', 'no-cod', 'prepaid-only'])

  if (deliveryType === 'outside') {
    return { mode: 'prepaid', reason: 'Outside Addis orders are paid before shipping.', trusted, blocked }
  }
  if (blocked) {
    return { mode: 'prepaid', reason: 'Pay on Delivery is unavailable for this account.', trusted, blocked }
  }
  if (paymentPreference === 'prepaid') {
    return { mode: 'prepaid', reason: 'Customer selected Pay now.', trusted, blocked }
  }
  if (risky) {
    return { mode: 'deposit', reason: 'A deposit is required for this item before dispatch.', trusted, blocked }
  }
  return {
    mode: 'cod',
    reason: trusted ? 'Pay on Delivery approved for a returning customer.' : 'Gizet will call to confirm before dispatch.',
    trusted,
    blocked,
  }
}

function paymentAmounts(mode, totalPrice) {
  const total = Number(totalPrice || 0)
  if (mode === 'cod') return { dueNow: 0, remaining: total }
  if (mode === 'prepaid') return { dueNow: total, remaining: 0 }

  const configuredRate = Number(process.env.GIZET_DEPOSIT_RATE || 0.2)
  const rate = Number.isFinite(configuredRate) ? Math.min(1, Math.max(0.05, configuredRate)) : 0.2
  const configuredMinimum = Number(process.env.GIZET_MIN_DEPOSIT || 500)
  const minimum = Number.isFinite(configuredMinimum) ? Math.max(0, configuredMinimum) : 500
  const dueNow = Math.min(total, Math.ceil(Math.max(total * rate, minimum) / 10) * 10)
  return { dueNow, remaining: Math.max(0, total - dueNow), depositRate: rate }
}

function shopifyAddress(customer, shippingAddress) {
  return {
    first_name: cleanText(customer?.first_name),
    last_name: cleanText(customer?.last_name),
    phone: cleanText(customer?.phone),
    address1: cleanText(shippingAddress?.address1),
    address2: cleanText(shippingAddress?.address2),
    city: cleanText(shippingAddress?.city) || 'Addis Ababa',
    country: 'Ethiopia',
    country_code: 'ET',
  }
}

async function shopifyAdmin(store, token, path, options = {}) {
  return fetch(`https://${store}/admin/api/2024-01${path}`, {
    ...options,
    headers: {
      'X-Shopify-Access-Token': token,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  })
}

function variantNumericId(value) {
  return cleanText(value).split('/').pop()
}

async function verifyShopifyLineItems({ store, token, lineItems }) {
  if (!Array.isArray(lineItems) || lineItems.length === 0) {
    throw new Error('At least one Shopify variant is required.')
  }

  const quantities = new Map()
  for (const item of lineItems) {
    const variantId = variantNumericId(item?.variant_id ?? item?.variantId)
    const quantity = Math.floor(Number(item?.quantity))
    if (!/^\d+$/.test(variantId) || !Number.isFinite(quantity) || quantity < 1 || quantity > 99) {
      throw new Error('The cart contains an invalid Shopify variant or quantity.')
    }
    quantities.set(variantId, (quantities.get(variantId) || 0) + quantity)
  }
  if (quantities.size > 50) throw new Error('The cart contains too many different products.')

  const ids = [...quantities.keys()].map(id => `gid://shopify/ProductVariant/${id}`)
  const response = await shopifyAdmin(store, token, '/graphql.json', {
    method: 'POST',
    body: JSON.stringify({
      query: `query VerifyGizetCheckoutVariants($ids: [ID!]!) {
        nodes(ids: $ids) {
          ... on ProductVariant {
            id
            price
            inventoryPolicy
            inventoryQuantity
            inventoryItem { tracked }
            product { title status }
          }
        }
      }`,
      variables: { ids },
    }),
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok || payload.errors?.length) {
    throw new Error(payload.errors?.map(error => error.message).join(' · ') || 'Shopify could not verify this cart.')
  }

  const variants = new Map((payload.data?.nodes || []).filter(Boolean).map(variant => [variantNumericId(variant.id), variant]))
  const verified = []
  let authoritativeSubtotal = 0
  for (const [variantId, quantity] of quantities) {
    const variant = variants.get(variantId)
    const available = variant
      && variant.product?.status === 'ACTIVE'
      && (!variant.inventoryItem?.tracked
        || Number(variant.inventoryQuantity || 0) > 0
        || variant.inventoryPolicy === 'CONTINUE')
    if (!available) throw new Error('One or more products are no longer available.')

    const price = Number(variant.price)
    if (!Number.isFinite(price) || price < 0) throw new Error('Shopify returned an invalid product price.')
    authoritativeSubtotal += price * quantity
    verified.push({ variant_id: Number(variantId), quantity })
  }

  return { lineItems: verified, authoritativeSubtotal }
}

async function findCustomerByPhone({ store, token, phone }) {
  if (!phone) return null
  const query = encodeURIComponent(`phone:${phone}`)
  const res = await shopifyAdmin(store, token, `/customers/search.json?query=${query}`, { method: 'GET' })
  if (!res.ok) return null
  const data = await res.json()
  return data.customers?.[0] || null
}

async function createCustomerIfNeeded({ store, token, customer, shippingAddress, existingCustomer }) {
  const phone = cleanText(customer?.phone)
  const email = cleanText(customer?.email)
  const existing = existingCustomer || await findCustomerByPhone({ store, token, phone })
  if (existing?.id) return existing

  const payloadCustomer = {
    first_name: cleanText(customer?.first_name),
    last_name: cleanText(customer?.last_name),
    phone,
    tags: 'gizet-one-page-form',
    note: [
      customer?.second_phone && `Second phone: ${customer.second_phone}`,
      'Created from Gizet one-page checkout',
    ].filter(Boolean).join(' | '),
    addresses: [shopifyAddress(customer, shippingAddress)],
  }
  if (email) payloadCustomer.email = email

  const res = await shopifyAdmin(store, token, '/customers.json', {
    method: 'POST',
    body: JSON.stringify({ customer: payloadCustomer }),
  })
  if (!res.ok) return null
  const data = await res.json()
  return data.customer || null
}

async function createNotionRow({ orderNumber, fullName, phone, totalPrice, utmNote, callBy, token }) {
  const properties = {
    Name:            { title: [{ text: { content: orderNumber } }] },
    'Full Name ':    { rich_text: [{ text: { content: fullName || '' } }] },
    'Phone Number ': { phone_number: phone || null },
    'Total Price ':  { number: totalPrice ? Number(totalPrice) : null },
    'Shopify Order': { rich_text: [{ text: { content: orderNumber } }] },
    Status:          { status: { name: 'Not Contacted' } },
    'Call By':       { date: { start: callBy } },
  }
  if (utmNote) properties['Note '] = { rich_text: [{ text: { content: utmNote } }] }

  const notionRes = await fetch('https://api.notion.com/v1/pages', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Notion-Version': '2022-06-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ parent: { database_id: GIZET_DB_ID }, properties }),
  })

  if (!notionRes.ok) {
    const err = await notionRes.text()
    console.error('Notion row creation failed:', err)
  }
}

export async function POST(request) {
  const SHOPIFY_STORE = process.env.GIZET_SHOPIFY_STORE
  const NOTION_TOKEN  = process.env.NOTION_TOKEN

  let SHOPIFY_TOKEN
  try {
    SHOPIFY_TOKEN = await getShopifyToken()
  } catch (err) {
    return json({ error: err.message }, { status: 500 })
  }

  const body = await request.json()
  const {
    lineItems,
    customer,
    shippingAddress,
    noteExtra,
    utm_source,
    utm_medium,
    utm_campaign,
    utm_content,
    utm_term,
    utm_id,
    fbclid,
    gclid,
    ttclid,
    msclkid,
    landing_page,
    product_page,
    referrer,
    deliveryType = 'inside',
    paymentPreference = 'cod',
    riskSignals = [],
    metaTracking = {},
    affiliateCreatorId,
    affiliateCreatorHandle,
    affiliateClickId,
    affiliateSource,
    discountCode,
  } = body

  const effectiveDeliveryType = cleanText(deliveryType).toLowerCase() === 'outside' ? 'outside' : 'inside'
  const effectivePaymentPreference = cleanText(paymentPreference).toLowerCase() === 'prepaid' ? 'prepaid' : 'cod'
  let verifiedCart
  try {
    verifiedCart = await verifyShopifyLineItems({ store: SHOPIFY_STORE, token: SHOPIFY_TOKEN, lineItems })
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'The cart could not be verified.' }, { status: 400 })
  }

  const draftLineItems = [...verifiedCart.lineItems]
  if (effectiveDeliveryType === 'outside') {
    draftLineItems.push({
      title: 'Outside Addis delivery fee',
      price: String(OUTSIDE_ADDIS_DELIVERY_FEE),
      quantity: 1,
    })
  }

  const existingCustomer = await findCustomerByPhone({
    store: SHOPIFY_STORE,
    token: SHOPIFY_TOKEN,
    phone: cleanText(customer?.phone),
  })
  const policy = paymentPolicy({
    deliveryType: effectiveDeliveryType,
    paymentPreference: effectivePaymentPreference,
    customerRecord: existingCustomer,
    riskSignals,
  })

  const noteAttributes = []
  const addAttr = (name, value) => {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      noteAttributes.push({ name, value: String(value) })
    }
  }

  addAttr('customer_name', customerFullName(customer))
  addAttr('customer_phone', customer?.phone)
  addAttr('second_phone', customer?.second_phone)
  addAttr('delivery_address', shippingAddress?.address1)
  addAttr('delivery_landmark', shippingAddress?.address2)
  addAttr('delivery_city_area', shippingAddress?.city)
  addAttr('utm_source', utm_source)
  addAttr('utm_medium', utm_medium)
  addAttr('utm_campaign', utm_campaign)
  addAttr('utm_content', utm_content)
  addAttr('utm_term', utm_term)
  addAttr('utm_id', utm_id)
  addAttr('affiliate_creator_id', affiliateCreatorId)
  addAttr('affiliate_creator_handle', affiliateCreatorHandle)
  addAttr('affiliate_click_id', affiliateClickId)
  addAttr('affiliate_source', affiliateSource)
  addAttr('discount_code', discountCode)
  addAttr('fbclid', fbclid)
  addAttr('gclid', gclid)
  addAttr('ttclid', ttclid)
  addAttr('msclkid', msclkid)
  addAttr('landing_page', landing_page)
  addAttr('product_page', product_page)
  addAttr('referrer', referrer)
  addAttr('order_note', noteExtra)
  addAttr('delivery_type', effectiveDeliveryType)
  addAttr('payment_mode', policy.mode)
  addAttr('payment_rule', policy.reason)
  addAttr('customer_trust', policy.trusted ? 'returning_or_approved' : 'new_or_unverified')
  addAttr('meta_event_id', metaTracking?.eventId)
  addAttr('ad_id', metaTracking?.adId)
  addAttr('adset_id', metaTracking?.adsetId)
  addAttr('campaign_id', metaTracking?.campaignId)
  addAttr('fbp', metaTracking?.fbp)
  addAttr('fbc', metaTracking?.fbc)

  const tags = [
    utm_source ? `utm:${utm_source}` : '',
    utm_campaign ? `campaign:${utm_campaign}` : '',
    affiliateCreatorHandle ? `creator:${affiliateCreatorHandle}` : '',
    'gizet-one-page-form',
    `payment:${policy.mode}`,
    policy.trusted ? 'gizet-returning-customer' : 'gizet-confirmation-call',
  ].filter(Boolean).join(', ')

  const noteLines = [
    `Customer: ${customerFullName(customer)}`,
    customer?.phone && `Phone: ${customer.phone}`,
    customer?.second_phone && `Second phone: ${customer.second_phone}`,
    shippingAddress?.address1 && `Address: ${shippingAddress.address1}`,
    shippingAddress?.address2 && `Landmark: ${shippingAddress.address2}`,
    shippingAddress?.city && `Area: ${shippingAddress.city}`,
    noteExtra,
    ...noteAttributes.map(a => `${a.name}: ${a.value}`),
  ].filter(Boolean)

  const draftOrder = {
    line_items: draftLineItems,
    note_attributes: noteAttributes,
    tags,
    note: noteLines.join(' | '),
  }

  if (customer) {
    const existingOrNewCustomer = await createCustomerIfNeeded({
      store: SHOPIFY_STORE,
      token: SHOPIFY_TOKEN,
      customer,
      shippingAddress,
      existingCustomer,
    })

    if (existingOrNewCustomer?.id) {
      draftOrder.customer = { id: existingOrNewCustomer.id }
    } else {
      draftOrder.customer = {
        first_name: cleanText(customer.first_name),
        last_name:  cleanText(customer.last_name),
        phone:      cleanText(customer.phone),
        email:      cleanText(customer.email),
      }
    }
    if (customer.email) draftOrder.email = cleanText(customer.email)
    draftOrder.billing_address = shopifyAddress(customer, shippingAddress)
    draftOrder.shipping_address = shopifyAddress(customer, shippingAddress)
  }

  const res = await shopifyAdmin(SHOPIFY_STORE, SHOPIFY_TOKEN, '/draft_orders.json', {
    method: 'POST',
    body: JSON.stringify({ draft_order: draftOrder }),
  })

  if (!res.ok) {
    const err = await res.text()
    return json({ error: err }, { status: res.status })
  }

  const data = await res.json()
  const order = data.draft_order
  const amounts = paymentAmounts(policy.mode, order.total_price)

  const paymentAttributes = [
    ...noteAttributes,
    { name: 'amount_due_now', value: String(amounts.dueNow) },
    { name: 'remaining_balance', value: String(amounts.remaining) },
    { name: 'confirmation_required', value: policy.mode === 'cod' && !policy.trusted ? 'yes' : 'no' },
  ]

  await shopifyAdmin(SHOPIFY_STORE, SHOPIFY_TOKEN, `/draft_orders/${order.id}.json`, {
    method: 'PUT',
    body: JSON.stringify({
      draft_order: {
        id: order.id,
        note_attributes: paymentAttributes,
        tags,
        note: [
          ...noteLines,
          `Payment mode: ${policy.mode}`,
          `Due now: ${amounts.dueNow} ETB`,
          `Remaining: ${amounts.remaining} ETB`,
          `Payment rule: ${policy.reason}`,
        ].join(' | '),
      },
    }),
  })

  let metaLead = { sent: false }
  try {
    metaLead = await sendMetaLead({
      request,
      order,
      customer,
      lineItems: verifiedCart.lineItems,
      tracking: {
        ...metaTracking,
        landingPage: landing_page,
      },
    })
  } catch (metaError) {
    console.error('Meta Lead request failed:', metaError)
    metaLead = { sent: false, error: metaError instanceof Error ? metaError.message : 'Unknown Meta error' }
  }

  if (NOTION_TOKEN) {
    const utmNote = [
      utm_source   && `utm_source: ${utm_source}`,
      utm_medium   && `utm_medium: ${utm_medium}`,
      utm_campaign && `utm_campaign: ${utm_campaign}`,
      utm_content  && `utm_content: ${utm_content}`,
      fbclid       && `fbclid: ${fbclid}`,
      noteExtra,
    ].filter(Boolean).join(' | ')

    await createNotionRow({
      orderNumber:  order.name,
      fullName:     customerFullName(customer),
      phone:        customer?.phone || '',
      totalPrice:   order.total_price,
      utmNote:      utmNote || undefined,
      callBy:       new Date(Date.now() + 40 * 60 * 1000).toISOString(),
      token:        NOTION_TOKEN,
    })
  }

  return json({
    success: true,
    orderId: order.id,
    orderNumber: order.name,
    totalPrice: order.total_price,
    phone: customer?.phone || '',
    payment: {
      mode: policy.mode,
      dueNow: amounts.dueNow,
      remaining: amounts.remaining,
      total: Number(order.total_price || 0),
      requiresReceipt: policy.mode !== 'cod',
      confirmationRequired: policy.mode === 'cod' && !policy.trusted,
      trustedCustomer: policy.trusted,
      reason: policy.reason,
    },
    metaLead: { sent: metaLead.sent, eventId: metaLead.eventId || metaTracking?.eventId || '' },
    confirmUrl: `/pay-confirm.html`
      + `?order=${encodeURIComponent(order.name)}`
      + `&amount=${encodeURIComponent(order.total_price)}`
      + `&phone=${encodeURIComponent(customer?.phone || '')}`
      + (utm_source   ? `&utm_source=${encodeURIComponent(utm_source)}`     : '')
      + (utm_medium   ? `&utm_medium=${encodeURIComponent(utm_medium)}`     : '')
      + (utm_campaign ? `&utm_campaign=${encodeURIComponent(utm_campaign)}` : ''),
  })
}
