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
    draftOrder.customer = {
      first_name: customer.first_name || '',
      last_name:  customer.last_name  || '',
      phone:      customer.phone      || '',
      email:      customer.email      || '',
    }
    draftOrder.billing_address = {
      first_name: customer.first_name || '',
      last_name:  customer.last_name  || '',
      phone:      customer.phone      || '',
      address1:   shippingAddress?.address1 || '',
      address2:   shippingAddress?.address2 || '',
      city:       shippingAddress?.city || 'Addis Ababa',
      country:    'Ethiopia',
      country_code: 'ET',
    }
    draftOrder.shipping_address = {
      first_name: customer.first_name || '',
      last_name:  customer.last_name  || '',
      phone:      customer.phone      || '',
      address1:   shippingAddress?.address1 || '',
      address2:   shippingAddress?.address2 || '',
      city:       shippingAddress?.city || 'Addis Ababa',
      country:    'Ethiopia',
      country_code: 'ET',
    }
  }

  const res = await fetch(`https://${SHOPIFY_STORE}/admin/api/2024-01/draft_orders.json`, {
    method: 'POST',
    headers: {
      'X-Shopify-Access-Token': SHOPIFY_TOKEN,
      'Content-Type': 'application/json',
    },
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

    const fullName = customer
      ? `${customer.first_name || ''} ${customer.last_name || ''}`.trim()
      : ''

    await createNotionRow({
      orderNumber:  order.name,
      fullName,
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
