export const dynamic = 'force-dynamic'

import { getShopifyToken } from '../../../lib/shopifyToken'

const GIZET_DB_ID = '32b16f746a51809eb396fc634b0e528b'
const MAX_RECEIPT_BYTES = 4 * 1024 * 1024
const RECEIPT_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'application/pdf',
])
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

async function attachReceiptToDraftOrder({ orderId, receiptUrl, paymentMode, amountPaid, remainingBalance }) {
  const store = process.env.GIZET_SHOPIFY_STORE
  if (!store || !orderId) return false

  const token = await getShopifyToken()
  const endpoint = `https://${store}/admin/api/2024-01/draft_orders/${orderId}.json`
  const currentResponse = await fetch(endpoint, {
    headers: { 'X-Shopify-Access-Token': token },
  })
  if (!currentResponse.ok) return false
  const current = (await currentResponse.json()).draft_order
  const attributes = Array.isArray(current.note_attributes) ? [...current.note_attributes] : []
  const setAttribute = (name, value) => {
    const index = attributes.findIndex(attribute => attribute.name === name)
    const next = { name, value: String(value ?? '') }
    if (index >= 0) attributes[index] = next
    else attributes.push(next)
  }

  setAttribute('payment_status', 'submitted')
  setAttribute('payment_mode', paymentMode || 'prepaid')
  setAttribute('amount_paid', amountPaid || 0)
  setAttribute('remaining_balance', remainingBalance || 0)
  if (receiptUrl) setAttribute('payment_receipt_url', receiptUrl)

  const tags = [...new Set([
    ...String(current.tags || '').split(',').map(tag => tag.trim()).filter(Boolean),
    'payment-submitted',
  ])].join(', ')

  const updateResponse = await fetch(endpoint, {
    method: 'PUT',
    headers: {
      'X-Shopify-Access-Token': token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      draft_order: {
        id: current.id,
        note_attributes: attributes,
        tags,
        note: [current.note, `Payment submitted: ${amountPaid || 0} ETB`, receiptUrl && `Receipt: ${receiptUrl}`]
          .filter(Boolean).join(' | '),
      },
    }),
  })
  return updateResponse.ok
}

async function uploadToCloudinary(file) {
  const CLOUD_NAME = process.env.CLOUDINARY_CLOUD_NAME
  const UPLOAD_PRESET = process.env.CLOUDINARY_UPLOAD_PRESET
  if (!CLOUD_NAME || !UPLOAD_PRESET) {
    throw new Error('Receipt storage is not configured. Please contact Gizet support.')
  }

  if (!RECEIPT_TYPES.has(file.type)) {
    throw new Error('Please upload a JPG, PNG, WEBP, HEIC, GIF, or PDF receipt.')
  }
  if (!file.size) throw new Error('The selected receipt is empty.')
  if (file.size > MAX_RECEIPT_BYTES) {
    throw new Error('The receipt is too large. Please upload a file smaller than 4 MB.')
  }

  const fd = new FormData()
  fd.append('file', file, file.name || `gizet-receipt-${Date.now()}`)
  fd.append('upload_preset', UPLOAD_PRESET)
  fd.append('folder', 'gizet-receipts')

  const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUD_NAME}/image/upload`, {
    method: 'POST',
    body: fd,
  })

  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.secure_url) {
    throw new Error(data?.error?.message || 'The receipt could not be stored. Please try again.')
  }
  return data.secure_url
}

async function findNotionRowByOrder(orderNumber, token) {
  const res = await fetch(`https://api.notion.com/v1/databases/${GIZET_DB_ID}/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Notion-Version': '2022-06-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      filter: {
        property: 'Name',
        title: { equals: orderNumber },
      },
      page_size: 1,
    }),
  })

  if (!res.ok) return null
  const data = await res.json()
  return data.results?.[0] || null
}

async function updateNotionRow(pageId, { receiptUrl, phone, token }) {
  const properties = {
    Status: { status: { name: 'Follow up' } },
    'Reminder ': { date: null },
  }
  if (receiptUrl) properties['Receipt URL'] = { url: receiptUrl }
  if (phone) properties['Phone Number '] = { phone_number: phone }

  const res = await fetch(`https://api.notion.com/v1/pages/${pageId}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Notion-Version': '2022-06-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ properties }),
  })

  return res.ok
}

async function createNotionRow({ orderNumber, phone, totalPrice, receiptUrl, token }) {
  const properties = {
    Name: { title: [{ text: { content: orderNumber } }] },
    'Phone Number ': { phone_number: phone || null },
    Status: { status: { name: 'Follow up' } },
    'Shopify Order': { rich_text: [{ text: { content: orderNumber } }] },
    'Reminder ': { date: null },
  }
  if (totalPrice) properties['Total Price '] = { number: Number(totalPrice) }
  if (receiptUrl) properties['Receipt URL'] = { url: receiptUrl }

  const res = await fetch('https://api.notion.com/v1/pages', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Notion-Version': '2022-06-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ parent: { database_id: GIZET_DB_ID }, properties }),
  })

  if (!res.ok) return null
  return res.json()
}

export async function POST(request) {
  const NOTION_TOKEN = process.env.NOTION_TOKEN

  try {
    const formData = await request.formData()
    const orderNumber  = formData.get('orderNumber')?.toString().trim()
    const orderId      = formData.get('orderId')?.toString().trim()
    const phone        = formData.get('phone')?.toString().trim()
    const totalPrice   = formData.get('totalPrice')?.toString().trim()
    const paymentMode  = formData.get('paymentMode')?.toString().trim()
    const amountPaid   = formData.get('amountPaid')?.toString().trim()
    const remainingBalance = formData.get('remainingBalance')?.toString().trim()
    const file         = formData.get('receipt')
    const utmSource   = formData.get('utm_source')   || ''
    const utmMedium   = formData.get('utm_medium')   || ''
    const utmCampaign = formData.get('utm_campaign') || ''
    const utmContent  = formData.get('utm_content')  || ''
    const utmTerm     = formData.get('utm_term')     || ''
    const utmNote = [
      utmSource   && `utm_source: ${utmSource}`,
      utmMedium   && `utm_medium: ${utmMedium}`,
      utmCampaign && `utm_campaign: ${utmCampaign}`,
      utmContent  && `utm_content: ${utmContent}`,
      utmTerm     && `utm_term: ${utmTerm}`,
    ].filter(Boolean).join(' | ')

    if (!orderNumber) {
      return json({ error: 'orderNumber is required' }, { status: 400 })
    }
    if (!file || typeof file === 'string') {
      return json({ error: 'receipt file is required' }, { status: 400 })
    }

    // Never confirm an upload unless Cloudinary returned a permanent receipt URL.
    const receiptUrl = await uploadToCloudinary(file)

    // Try to find the existing Notion row Make created
    let notionPageId
    if (NOTION_TOKEN) {
      const existingRow = await findNotionRowByOrder(orderNumber, NOTION_TOKEN)
      if (existingRow) {
        await updateNotionRow(existingRow.id, { receiptUrl, phone, note: utmNote || undefined, token: NOTION_TOKEN })
        notionPageId = existingRow.id
      } else {
        const page = await createNotionRow({ orderNumber, phone, totalPrice, receiptUrl, note: utmNote || undefined, token: NOTION_TOKEN })
        notionPageId = page?.id
      }
    }

    let shopifyUpdated = false
    try {
      shopifyUpdated = await attachReceiptToDraftOrder({
        orderId,
        receiptUrl,
        paymentMode,
        amountPaid,
        remainingBalance,
      })
    } catch (shopifyError) {
      console.error('Shopify receipt attachment failed:', shopifyError)
    }

    return json({ success: true, notionPageId, receiptUrl, shopifyUpdated })
  } catch (err) {
    console.error('payment-confirm error:', err)
    return json({ error: err.message }, { status: 500 })
  }
}
