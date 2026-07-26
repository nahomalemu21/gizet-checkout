(function () {
  if (window.__gizetCheckoutBootstrapLoaded) return;
  window.__gizetCheckoutBootstrapLoaded = true;

  var legacyReady = false;
  var legacyQueue = [];

  function normalizeUrl(value) {
    try {
      return new URL(value || '', window.location.origin);
    } catch (_) {
      return null;
    }
  }

  function looksLikeCheckout(control) {
    if (!control || control.dataset.gizetCheckoutProxy === '1') return false;

    var name = String(control.getAttribute('name') || '').toLowerCase();
    var id = String(control.id || '').toLowerCase();
    var classes = String(control.className || '').toLowerCase();
    var text = String(control.textContent || control.value || '').trim().toLowerCase();
    var href = control.getAttribute('href');
    var url = href ? normalizeUrl(href) : null;
    var path = url ? url.pathname.toLowerCase() : '';
    var search = url ? url.search.toLowerCase() : '';

    if (name === 'checkout' || name.indexOf('checkout') !== -1) return true;
    if (id.indexOf('checkout') !== -1 || classes.indexOf('checkout') !== -1) return true;
    if (control.hasAttribute('data-checkout') || control.hasAttribute('data-cart-checkout')) return true;
    if (path.indexOf('/checkout') !== -1) return true;
    if (path.indexOf('/cart/') !== -1 && (search.indexOf('checkout') !== -1 || path.split(',').length > 1)) return true;
    if (text === 'checkout' || text.indexOf('checkout') !== -1 || text.indexOf('place order') !== -1) return true;

    return false;
  }

  function triggerLegacyCheckout() {
    if (!legacyReady) {
      legacyQueue.push(triggerLegacyCheckout);
      return;
    }

    // The one-page checkout script listens for this cart button class and
    // calls its internal openCart() function. No /checkout URL is created.
    var proxy = document.createElement('button');
    proxy.type = 'button';
    proxy.className = 'cart__checkout-button';
    proxy.dataset.gizetCheckoutProxy = '1';
    proxy.hidden = true;
    document.body.appendChild(proxy);
    proxy.click();
    proxy.remove();
  }

  function interceptClick(event) {
    var control = event.target && event.target.closest
      ? event.target.closest('a, button, input[type="submit"], input[type="button"], [role="button"]')
      : null;
    if (!looksLikeCheckout(control)) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    triggerLegacyCheckout();
  }

  function interceptSubmit(event) {
    var submitter = event.submitter;
    if (!looksLikeCheckout(submitter)) return;

    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    triggerLegacyCheckout();
  }

  document.addEventListener('click', interceptClick, true);
  document.addEventListener('submit', interceptSubmit, true);

  var legacy = document.createElement('script');
  legacy.src = 'https://checkout.gizet.co/gizet-onepage-checkout.js?__gizet_legacy=1&v=20260726-direct-cart-1';
  legacy.async = false;
  legacy.onload = function () {
    legacyReady = true;
    var queued = legacyQueue.slice();
    legacyQueue.length = 0;
    queued.forEach(function (callback) { callback(); });
  };
  legacy.onerror = function () {
    legacyQueue.length = 0;
    window.alert('Checkout could not load. Please refresh the page and try again.');
  };
  document.head.appendChild(legacy);
})();