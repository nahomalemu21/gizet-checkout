(function () {
  var params = new URLSearchParams(window.location.search)
  if (!params.has('cart')) return

  var status = document.getElementById('gizet-checkout-status')
  var nativeFetch = window.fetch.bind(window)
  var creatorOrder = null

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

  function compressReceipt(input) {
    var target = 3.5 * 1024 * 1024
    if (input.size <= target) return Promise.resolve(input)
    if (String(input.type || '').indexOf('image/') !== 0) {
      return Promise.reject(new Error('This file is too large. Please upload a receipt smaller than 4 MB.'))
    }

    return new Promise(function (resolve, reject) {
      var image = new Image()
      var url = URL.createObjectURL(input)
      image.onload = function () {
        try {
          var maxSide = 1800
          var scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight))
          var canvas = document.createElement('canvas')
          canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
          canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
          var context = canvas.getContext('2d')
          context.fillStyle = '#fff'
          context.fillRect(0, 0, canvas.width, canvas.height)
          context.drawImage(image, 0, 0, canvas.width, canvas.height)
          canvas.toBlob(function (blob) {
            URL.revokeObjectURL(url)
            if (!blob) return reject(new Error('This image could not be prepared. Please choose another screenshot.'))
            if (blob.size > 4 * 1024 * 1024) return reject(new Error('This screenshot is too large. Please crop it and try again.'))
            var name = String(input.name || 'gizet-receipt').replace(/\.[^.]+$/, '') + '.jpg'
            resolve(new File([blob], name, { type: 'image/jpeg' }))
          }, 'image/jpeg', 0.82)
        } catch (error) {
          URL.revokeObjectURL(url)
          reject(error)
        }
      }
      image.onerror = function () {
        URL.revokeObjectURL(url)
        reject(new Error('This image format could not be read. Please use a JPG or PNG screenshot.'))
      }
      image.src = url
    })
  }

  function uploadError(step, message) {
    var box = step && step.querySelector('.gz-error')
    if (!box) return
    box.textContent = message
    box.hidden = false
    box.scrollIntoView({ block: 'center' })
  }

  async function uploadCreatorReceipt(event) {
    var button = event.target.closest('.gz-upload-btn')
    if (!button) return
    event.preventDefault()
    event.stopImmediatePropagation()

    var step = button.closest('.gz-payment-step')
    var input = step && step.querySelector('input[name="receipt"]')
    var selected = input && input.files && input.files[0]
    var errorBox = step && step.querySelector('.gz-error')
    if (errorBox) {
      errorBox.textContent = ''
      errorBox.hidden = true
    }
    if (!creatorOrder) return uploadError(step, 'Order information is missing. Please refresh and try again.')
    if (!selected) return uploadError(step, 'Please select a payment screenshot first.')

    button.disabled = true
    button.textContent = 'Uploading...'
    try {
      var receipt = await compressReceipt(selected)
      var payment = creatorOrder.payment || {}
      var upload = new FormData()
      upload.append('orderNumber', creatorOrder.number || '')
      upload.append('orderId', creatorOrder.id || '')
      upload.append('phone', creatorOrder.phone || '')
      upload.append('totalPrice', String(creatorOrder.total || ''))
      upload.append('paymentMode', payment.mode || 'prepaid')
      upload.append('amountPaid', String(payment.dueNow || creatorOrder.total || 0))
      upload.append('remainingBalance', String(payment.remaining || 0))
      upload.append('receipt', receipt)
      Object.keys(parsed.attribution).forEach(function (key) {
        if (parsed.attribution[key]) upload.append(key, parsed.attribution[key])
      })

      var response = await nativeFetch('/api/gizet/payment-confirm', { method: 'POST', body: upload })
      var result = await response.json().catch(function () { return {} })
      if (!response.ok || result.error || !result.receiptUrl) {
        throw new Error(result.error || 'The screenshot was not stored. Please try again.')
      }
      if (!result.shopifyUpdated) {
        throw new Error('The screenshot was stored but could not be attached to your order. Please try again.')
      }

      if (typeof fbq === 'function') {
        fbq('trackCustom', 'PaymentSubmitted', {
          currency: 'ETB',
          value: Number(creatorOrder.total || 0),
          order_id: creatorOrder.number,
        })
      }
      step.hidden = true
      var success = document.querySelector('.gz-success')
      success.querySelector('.gz-success-title').textContent = 'ስክሪንሾቱ ተቀብሏል'
      success.querySelector('.gz-success-message').textContent = 'ቡድናችን ክፍያዎን ያረጋግጣል።'
      success.querySelector('.gz-success-order').textContent = creatorOrder.number || '—'
      success.hidden = false
    } catch (error) {
      button.disabled = false
      button.textContent = 'Upload Screenshot'
      uploadError(step, (error && error.message) || 'Upload failed. Please try again.')
    }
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
      return nativeFetch(input, options).then(function (response) {
        return response.clone().json().catch(function () { return {} }).then(function (data) {
          if (response.ok && !data.error) {
            creatorOrder = {
              id: data.orderId,
              number: data.orderNumber,
              total: data.totalPrice,
              phone: data.phone || '',
              payment: data.payment || {},
            }
          }
          return response
        })
      })
    }
    return nativeFetch(input, options)
  }

  document.addEventListener('click', uploadCreatorReceipt, true)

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
