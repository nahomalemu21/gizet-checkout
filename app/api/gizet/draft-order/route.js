export const dynamic = 'force-dynamic'

import { getShopifyToken } from '../../../lib/shopifyToken'

const GIZET_DB_ID = '32b16f746a51809eb396fc634b0e528b'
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

async function findCustomerByPhone({ store, token, phone }) {
  if (!phone) return null
  const query = encodeURIComponent(`phone:${phone}`)
  const res = await shopifyAdmin(store, token, `/customers/search.json?query=${query}`, { method: 'GET' })
  if (!res.ok) return null
  const data = await res.json()
  return data.customers?.[0] || null
}

async function createCustomerIfNeeded({ store, token, customer, shippingAddress }) {
  const phone = cleanText(customer?.phone)
  const email = cleanText(customer?.email)
  const existing = await findCustomerByPhone({ store, token, phone })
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
  } = body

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
  addAttr('fbclid', fbclid)
  addAttr('gclid', gclid)
  addAttr('ttclid', ttclid)
  addAttr('msclkid', msclkid)
  addAttr('landing_page', landing_page)
  addAttr('product_page', product_page)
  addAttr('referrer', referrer)
  addAttr('order_note', noteExtra)

  const tags = [
    utm_source ? `utm:${utm_source}` : '',
    utm_campaign ? `campaign:${utm_campaign}` : '',
    'gizet-one-page-form',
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
    line_items: lineItems || [],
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
    confirmUrl: `/pay-confirm.html`
      + `?order=${encodeURIComponent(order.name)}`
      + `&amount=${encodeURIComponent(order.total_price)}`
      + `&phone=${encodeURIComponent(customer?.phone || '')}`
      + (utm_source   ? `&utm_source=${encodeURIComponent(utm_source)}`     : '')
      + (utm_medium   ? `&utm_medium=${encodeURIComponent(utm_medium)}`     : '')
      + (utm_campaign ? `&utm_campaign=${encodeURIComponent(utm_campaign)}` : ''),
  })
}
