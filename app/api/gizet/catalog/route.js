export const dynamic = 'force-dynamic'

import { getShopifyToken } from '../../../lib/shopifyToken'

const API_VERSION = '2025-10'
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'public, max-age=60, s-maxage=180, stale-while-revalidate=600',
}

const imageFields = `id url altText width height`
const productFields = `
  id
  handle
  title
  description
  productType
  vendor
  tags
  status
  featuredMedia { ... on MediaImage { image { ${imageFields} } } }
  media(first: 50) { nodes { ... on MediaImage { image { ${imageFields} } } } }
  priceRangeV2 { minVariantPrice { amount currencyCode } }
  variants(first: 100) {
    nodes {
      id
      title
      inventoryPolicy
      inventoryQuantity
      inventoryItem { tracked }
      selectedOptions { name value }
      price
      compareAtPrice
    }
  }
`

const productsQuery = `
  query GizetCatalogProducts(
    $first: Int!
    $after: String
    $query: String
    $sortKey: ProductSortKeys!
    $reverse: Boolean!
  ) {
    products(first: $first, after: $after, query: $query, sortKey: $sortKey, reverse: $reverse) {
      nodes { ${productFields} }
      pageInfo { hasNextPage endCursor }
    }
  }
`

const collectionsQuery = `
  query GizetCatalogCollections($first: Int!, $after: String, $query: String) {
    collections(first: $first, after: $after, query: $query, sortKey: TITLE) {
      nodes {
        id
        handle
        title
        description
        image { ${imageFields} }
        products(first: 10) { nodes { ${productFields} } }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`

const collectionProductsQuery = `
  query GizetCollectionProducts(
    $first: Int!
    $after: String
    $collectionQuery: String!
    $sortKey: ProductCollectionSortKeys!
    $reverse: Boolean!
  ) {
    collections(first: 1, query: $collectionQuery) {
      nodes {
        id
        handle
        title
        description
        image { ${imageFields} }
        products(first: $first, after: $after, sortKey: $sortKey, reverse: $reverse) {
          nodes { ${productFields} }
          pageInfo { hasNextPage endCursor }
        }
      }
    }
  }
`

const variantsQuery = `
  query GizetVariantAvailability($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on ProductVariant {
        id
        title
        inventoryPolicy
        inventoryQuantity
        inventoryItem { tracked }
        product { title status }
      }
    }
  }
`

function json(data, init = {}) {
  return Response.json(data, { ...init, headers: { ...corsHeaders, ...(init.headers || {}) } })
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: corsHeaders })
}

function numberParam(value, fallback, maximum) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.max(1, Math.min(maximum, Math.floor(number))) : fallback
}

function safeHandle(value) {
  const handle = String(value || '').trim().toLowerCase()
  return /^[a-z0-9][a-z0-9-]*$/.test(handle) ? handle : ''
}

function variantAvailable(variant) {
  return !variant?.inventoryItem?.tracked
    || Number(variant?.inventoryQuantity || 0) > 0
    || variant?.inventoryPolicy === 'CONTINUE'
}

function image(value) {
  if (!value?.url) return null
  return {
    id: value.id,
    url: value.url,
    altText: value.altText,
    width: value.width,
    height: value.height,
  }
}

function product(value) {
  if (!value) return null
  const images = (value.media?.nodes || []).map(node => image(node?.image)).filter(Boolean)
  const featuredImage = image(value.featuredMedia?.image) || images[0] || null
  const variants = (value.variants?.nodes || []).map(variant => ({
    id: variant.id,
    title: variant.title,
    availableForSale: variantAvailable(variant),
    currentlyNotInStock: variant?.inventoryPolicy === 'CONTINUE' && Number(variant?.inventoryQuantity || 0) <= 0,
    selectedOptions: variant.selectedOptions || [],
    price: { amount: String(variant.price), currencyCode: value.priceRangeV2?.minVariantPrice?.currencyCode || 'ETB' },
    compareAtPrice: variant.compareAtPrice
      ? { amount: String(variant.compareAtPrice), currencyCode: value.priceRangeV2?.minVariantPrice?.currencyCode || 'ETB' }
      : null,
    image: featuredImage,
  }))

  return {
    id: value.id,
    handle: value.handle,
    title: value.title,
    description: value.description || '',
    productType: value.productType || '',
    vendor: value.vendor || 'Gizet seller',
    tags: value.tags || [],
    availableForSale: value.status === 'ACTIVE' && variants.some(item => item.availableForSale),
    featuredImage,
    images: { nodes: images.length ? images : featuredImage ? [featuredImage] : [] },
    priceRange: { minVariantPrice: value.priceRangeV2?.minVariantPrice || { amount: '0', currencyCode: 'ETB' } },
    variants: { nodes: variants },
  }
}

function collection(value, products = value?.products?.nodes || []) {
  return {
    id: value.id,
    handle: value.handle,
    title: value.title,
    description: value.description || '',
    image: image(value.image),
    products: { nodes: products.filter(item => item?.status === 'ACTIVE').map(product).filter(Boolean) },
  }
}

function productSort(value) {
  if (value === 'newest') return { sortKey: 'CREATED_AT', reverse: true, localPriceSort: null }
  if (value === 'price-asc') return { sortKey: 'ID', reverse: false, localPriceSort: 1 }
  if (value === 'price-desc') return { sortKey: 'ID', reverse: false, localPriceSort: -1 }
  return { sortKey: 'UPDATED_AT', reverse: true, localPriceSort: null }
}

function collectionProductSort(value) {
  if (value === 'newest') return { sortKey: 'CREATED', reverse: true }
  if (value === 'price-asc') return { sortKey: 'PRICE', reverse: false }
  if (value === 'price-desc') return { sortKey: 'PRICE', reverse: true }
  return { sortKey: 'COLLECTION_DEFAULT', reverse: false }
}

async function shopifyGraphql(query, variables) {
  const store = process.env.GIZET_SHOPIFY_STORE
  if (!store) throw new Error('GIZET_SHOPIFY_STORE is not configured')
  const token = await getShopifyToken()
  const response = await fetch(`https://${store}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': token,
    },
    body: JSON.stringify({ query, variables }),
  })
  const payload = await response.json()
  if (!response.ok || payload.errors?.length) {
    throw new Error(payload.errors?.map(error => error.message).join(' · ') || `Shopify returned ${response.status}`)
  }
  return payload.data
}

export async function GET(request) {
  try {
    const params = new URL(request.url).searchParams
    const resource = params.get('resource') || 'products'
    const first = numberParam(params.get('first'), 24, 100)
    const after = params.get('after') || null

    if (resource === 'products' || resource === 'product') {
      const handle = resource === 'product' ? safeHandle(params.get('handle')) : ''
      if (resource === 'product' && !handle) return json({ error: 'A valid product handle is required.' }, { status: 400 })
      const search = String(params.get('search') || '').trim().replace(/["'\\]/g, ' ').replace(/\s+/g, ' ')
      const searchQuery = handle
        ? `status:active AND handle:${handle}`
        : ['status:active', search].filter(Boolean).join(' AND ')
      const sorting = productSort(params.get('sort'))
      const data = await shopifyGraphql(productsQuery, {
        first: handle ? 1 : first,
        after: handle ? null : after,
        query: searchQuery,
        sortKey: search ? 'RELEVANCE' : sorting.sortKey,
        reverse: search ? false : sorting.reverse,
      })
      let nodes = data.products.nodes.map(product).filter(Boolean)
      if (sorting.localPriceSort) {
        nodes = nodes.sort((a, b) => sorting.localPriceSort * (Number(a.priceRange.minVariantPrice.amount) - Number(b.priceRange.minVariantPrice.amount)))
      }
      if (resource === 'product') {
        if (!nodes[0]) return json({ error: 'This product is no longer available.' }, { status: 404 })
        return json({ product: nodes[0] })
      }
      return json({ products: { nodes, pageInfo: data.products.pageInfo } })
    }

    if (resource === 'collections') {
      const data = await shopifyGraphql(collectionsQuery, { first, after, query: null })
      return json({
        collections: {
          nodes: data.collections.nodes.map(value => collection(value)),
          pageInfo: data.collections.pageInfo,
          totalCount: data.collections.nodes.length,
        },
      })
    }

    if (resource === 'collection') {
      const handle = safeHandle(params.get('handle'))
      if (!handle) return json({ error: 'A valid collection handle is required.' }, { status: 400 })
      const sorting = collectionProductSort(params.get('sort'))
      const data = await shopifyGraphql(collectionProductsQuery, {
        first,
        after,
        collectionQuery: `handle:${handle}`,
        ...sorting,
      })
      const live = data.collections.nodes[0]
      if (!live) return json({ error: 'This collection is not available.' }, { status: 404 })
      const activeProducts = live.products.nodes.filter(item => item.status === 'ACTIVE')
      return json({ collection: collection(live, activeProducts), pageInfo: live.products.pageInfo })
    }

    if (resource === 'variants') {
      const ids = params.getAll('id').filter(value => value.startsWith('gid://shopify/ProductVariant/')).slice(0, 100)
      if (!ids.length) return json({ nodes: [] })
      const data = await shopifyGraphql(variantsQuery, { ids })
      return json({
        nodes: data.nodes.map(value => value ? {
          id: value.id,
          title: value.title,
          availableForSale: value.product?.status === 'ACTIVE' && variantAvailable(value),
          currentlyNotInStock: value.inventoryPolicy === 'CONTINUE' && Number(value.inventoryQuantity || 0) <= 0,
          product: { title: value.product?.title || '' },
        } : null),
      })
    }

    return json({ error: 'Unknown catalog resource.' }, { status: 400 })
  } catch (error) {
    console.error('Gizet catalog request failed:', error)
    return json({ error: error instanceof Error ? error.message : 'Catalog request failed.' }, { status: 502 })
  }
}
