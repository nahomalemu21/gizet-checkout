export const dynamic = 'force-dynamic'

const GIZET_FEEDBACK_DB_ID = '3470fc0e6288453aa16c5e8542ee5536'
const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024
const ALLOWED_ATTACHMENT_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'audio/mpeg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
  'audio/ogg',
])
const USER_TYPES = new Set(['Customer', 'Seller', 'Creator', 'Delivery', 'Other'])
const CATEGORIES = new Set([
  'Shopping',
  'Selling',
  'Delivery',
  'Product request',
  'Feature idea',
  'Complaint',
  'Bug',
  'Other',
])
const ALLOWED_ORIGINS = new Set([
  'https://gizet.co',
  'https://www.gizet.co',
])

function cleanText(value, maxLength) {
  const text = value === undefined || value === null ? '' : String(value).trim()
  return typeof maxLength === 'number' ? text.slice(0, maxLength) : text
}

function requestOrigin(request) {
  return cleanText(request.headers.get('origin'), 300)
}

function isAllowedOrigin(origin) {
  if (!origin) return true
  if (ALLOWED_ORIGINS.has(origin)) return true
  try {
    const hostname = new URL(origin).hostname
    return hostname.endsWith('.myshopify.com')
  } catch {
    return false
  }
}

function corsHeaders(request) {
  const origin = requestOrigin(request)
  return {
    'Access-Control-Allow-Origin': isAllowedOrigin(origin) && origin ? origin : 'https://gizet.co',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

function json(request, data, init = {}) {
  return Response.json(data, {
    ...init,
    headers: { ...corsHeaders(request), ...(init.headers || {}) },
  })
}

export async function OPTIONS(request) {
  if (!isAllowedOrigin(requestOrigin(request))) {
    return new Response(null, { status: 403, headers: corsHeaders(request) })
  }
  return new Response(null, { status: 204, headers: corsHeaders(request) })
}

function firstFile(formData) {
  for (const key of ['photo', 'voice', 'attachment']) {
    const value = formData.get(key)
    if (value && typeof value !== 'string' && value.size > 0) return value
  }
  return null
}

async function uploadAttachment(file) {
  if (!ALLOWED_ATTACHMENT_TYPES.has(file.type)) {
    throw new Error('Please upload a photo or audio file.')
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    throw new Error('The attachment must be smaller than 8 MB.')
  }

  const cloudName = process.env.CLOUDINARY_CLOUD_NAME
  const uploadPreset = process.env.CLOUDINARY_UPLOAD_PRESET
  if (!cloudName || !uploadPreset) {
    throw new Error('Attachment storage is not configured.')
  }

  const payload = new FormData()
  payload.append('file', file, file.name || `gizet-feedback-${Date.now()}`)
  payload.append('upload_preset', uploadPreset)
  payload.append('folder', 'gizet-feedback')

  const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/auto/upload`, {
    method: 'POST',
    body: payload,
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok || !result.secure_url) {
    throw new Error(result?.error?.message || 'The attachment could not be uploaded.')
  }

  return {
    name: cleanText(file.name, 200) || `gizet-feedback-${Date.now()}`,
    url: result.secure_url,
    contentType: file.type,
  }
}

function titleForFeedback(category, details) {
  const summary = cleanText(details, 80)
  return summary ? `${category}: ${summary}` : `${category} feedback`
}

function priorityForCategory(category) {
  if (category === 'Complaint' || category === 'Bug') return 'High'
  if (category === 'Product request' || category === 'Feature idea') return 'Medium'
  return 'Low'
}

async function createNotionFeedback({ token, userType, category, details, phone, sourcePage, attachment }) {
  const properties = {
    Feedback: { title: [{ text: { content: titleForFeedback(category, details) } }] },
    'User Type': { select: { name: userType } },
    Category: { select: { name: category } },
    Details: { rich_text: details ? [{ text: { content: details } }] : [] },
    Phone: { phone_number: phone || null },
    'Source Page': { url: sourcePage || null },
    Status: { select: { name: 'New' } },
    Priority: { select: { name: priorityForCategory(category) } },
    'Similar Requests': { number: 1 },
    'Customer Notified': { checkbox: false },
  }

  if (attachment) {
    properties.Attachment = {
      files: [{ name: attachment.name, external: { url: attachment.url } }],
    }
  }

  const page = {
    parent: { database_id: GIZET_FEEDBACK_DB_ID },
    properties,
  }

  if (attachment?.contentType?.startsWith('image/')) {
    page.cover = { type: 'external', external: { url: attachment.url } }
    page.children = [
      {
        object: 'block',
        type: 'heading_2',
        heading_2: {
          rich_text: [{ type: 'text', text: { content: 'Customer upload' } }],
        },
      },
      {
        object: 'block',
        type: 'image',
        image: {
          type: 'external',
          external: { url: attachment.url },
          caption: [{ type: 'text', text: { content: attachment.name } }],
        },
      },
    ]
  }

  const response = await fetch('https://api.notion.com/v1/pages', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Notion-Version': '2022-06-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(page),
  })

  if (!response.ok) {
    const errorText = await response.text()
    console.error('Notion feedback creation failed:', response.status, errorText)
    throw new Error('Feedback storage is not available.')
  }

  return response.json()
}

export async function POST(request) {
  if (!isAllowedOrigin(requestOrigin(request))) {
    return json(request, { error: 'Origin is not allowed.' }, { status: 403 })
  }

  const notionToken = process.env.NOTION_TOKEN
  if (!notionToken) {
    return json(request, { error: 'Feedback storage is not configured.' }, { status: 503 })
  }

  try {
    const formData = await request.formData()
    if (cleanText(formData.get('website'), 200)) {
      return json(request, { success: true })
    }

    const userType = cleanText(formData.get('userType'), 30)
    const category = cleanText(formData.get('category'), 40)
    const details = cleanText(formData.get('details'), 2000)
    const phone = cleanText(formData.get('phone'), 32)
    const sourcePage = cleanText(formData.get('sourcePage'), 2000)

    if (!USER_TYPES.has(userType)) {
      return json(request, { error: 'Choose who you are.' }, { status: 400 })
    }
    if (!CATEGORIES.has(category)) {
      return json(request, { error: 'Choose a feedback category.' }, { status: 400 })
    }
    if (sourcePage) {
      try {
        const sourceUrl = new URL(sourcePage)
        if (!['http:', 'https:'].includes(sourceUrl.protocol)) throw new Error('Invalid protocol')
      } catch {
        return json(request, { error: 'Source page is invalid.' }, { status: 400 })
      }
    }

    const file = firstFile(formData)
    const attachment = file ? await uploadAttachment(file) : null
    const notionPage = await createNotionFeedback({
      token: notionToken,
      userType,
      category,
      details,
      phone,
      sourcePage,
      attachment,
    })

    return json(request, {
      success: true,
      feedbackId: notionPage?.id || '',
    })
  } catch (error) {
    console.error('Gizet feedback error:', error)
    const message = error instanceof Error ? error.message : 'Feedback could not be submitted.'
    const status = message.includes('smaller than') || message.includes('photo or audio') ? 400 : 500
    return json(request, { error: message }, { status })
  }
}
