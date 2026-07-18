(function () {
  var params = new URLSearchParams(window.location.search)
  if (!params.has('cart')) return

  var status = document.getElementById('gizet-checkout-status')
  var nativeFetch = window.fetch.bind(window)

  function text(value, maximum) {
    return String(value === undefined || value === null ? '' : value).trim().slice(0, maximum || 500)
  }

  function fail(message) {
    if (!status) return
    status.textContent = message
    status.classList.add('error')
  }

  function parseCart() {
    var payload = JSON.parse(params.get('cart'))
    var source = Array.isArray(payload.items) ? payload.items : []
    var items = source.map(function (item) {
      var variantId = text(item && item.variantId, 100).split('/').pop()
      var quantity = Math.floor(Number(item && item.quantity))
      var price = Number(item && item.price)
      if (!/^\d+$/.test(variantId) || !Number.isFinite(quantity) || quantity < 1 || quantity > 99) return null
      if (!Number.isFinite(price) || price < 0) price = 0
      var image = text(item && item.imageUrl, 1200)
      return {
        variant_id: Number(variantId),
        quantity: quantity,
        product_id: text(item && item.productId, 200),
        product_title: text(item && item.title, 240) || 'Gizet product',
        final_price: Math.round(price * 100),
        image: image,
        featured_image: { url: image },
      }
    }).filter(Boolean)
    if (!items.length) throw new Error('No valid products were found in this cart.')

    return {
      cart: {
        item_count: items.reduce(function (sum, item) { return sum + item.quantity }, 0),
        total_price: items.reduce(function (sum, item) { return sum + item.final_price * item.quantity }, 0),
        items: items,
      },
      attribution: {
        affiliateCreatorId: text(payload.affiliateCreatorId, 200),
        affiliateCreatorHandle: text(payload.affiliateCreatorHandle, 200),
        affiliateClickId: text(payload.affiliateClickId, 200),
        affiliateSource: text(payload.affiliateSource, 100) || 'creator-storefront',
        discountCode: text(payload.discountCode, 200),
        utm_source: text(payload.utmSource, 200),
        utm_medium: text(payload.utmMedium, 200),
        utm_campaign: text(payload.utmCampaign, 200),
        utm_content: text(payload.utmContent, 200),
        utm_term: text(payload.utmTerm, 200),
        utm_id: text(payload.utmId, 200),
        fbclid: text(payload.fbclid, 500),
        gclid: text(payload.gclid, 500),
        ttclid: text(payload.ttclid, 500),
        msclkid: text(payload.msclkid, 500),
        landing_page: text(payload.landingPage, 1500),
        product_page: text(payload.landingPage, 1500),
        referrer: text(payload.referrer, 1500),
      },
      meta: {
        fbp: text(payload.fbp, 500),
        fbc: text(payload.fbc, 500),
        adId: text(payload.adId, 200),
        adsetId: text(payload.adsetId, 200),
        campaignId: text(payload.campaignId, 200),
      },
    }
  }

  function money(value) {
    return Math.ceil(Number(value) || 0).toLocaleString() + ' ETB'
  }

  function renderItems(cart) {
    var modal = document.querySelector('.gz-modal.open')
    var first = modal && modal.querySelector('.gz-prod')
    if (!first) return false
    modal.querySelectorAll('.gz-prod').forEach(function (row, index) { if (index > 0) row.remove() })
    var last = first
    cart.items.forEach(function (item, index) {
      var row = index === 0 ? first : first.cloneNode(true)
      var image = row.querySelector('.gz-img')
      var imageUrl = item.image || ''
      row.querySelector('.gz-title').textContent = item.product_title
      row.querySelector('.gz-qty').textContent = String(item.quantity)
      row.querySelector('.gz-price').textContent = money((item.final_price / 100) * item.quantity)
      image.src = imageUrl
      image.style.display = imageUrl ? 'block' : 'none'
      if (index > 0) {
        last.parentNode.insertBefore(row, last.nextSibling)
        last = row
      }
    })
    if (status) status.hidden = true
    return true
  }

  var parsed
  try {
    parsed = parseCart()
  } catch (error) {
    fail((error && error.message) || 'This checkout link is invalid.')
    return
  }

  window.fetch = function (input, options) {
    var url = String(input)
    if (url === '/cart.js' || /\/cart\.js(?:\?|$)/.test(url)) {
      return Promise.resolve({ ok: true, json: function () { return Promise.resolve(parsed.cart) } })
    }
    if (url === '/cart/clear.js' || /\/cart\/clear\.js(?:\?|$)/.test(url)) {
      return Promise.resolve({ ok: true, json: function () { return Promise.resolve({}) } })
    }
    if (url.indexOf('/api/gizet/draft-order') !== -1 && options && options.body) {
      var body = JSON.parse(options.body)
      body.lineItems = (body.lineItems || []).filter(function (item) { return item && item.variant_id }).map(function (item) {
        return { variant_id: Number(item.variant_id), quantity: Number(item.quantity) || 1 }
      })
      Object.assign(body, parsed.attribution)
      body.metaTracking = Object.assign({}, body.metaTracking || {}, parsed.meta)
      options = Object.assign({}, options, { body: JSON.stringify(body) })
    }
    return nativeFetch(input, options)
  }

  var observer = new MutationObserver(function () {
    if (renderItems(parsed.cart)) observer.disconnect()
  })
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })

  var trigger = document.createElement('button')
  trigger.type = 'button'
  trigger.className = 'cart__checkout-button'
  trigger.hidden = true
  document.body.appendChild(trigger)
  trigger.click()
  trigger.remove()
  window.setTimeout(function () {
    renderItems(parsed.cart)
    observer.disconnect()
  }, 1000)
})()
