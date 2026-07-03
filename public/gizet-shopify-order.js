(function () {
  var API = 'https://checkout.gizet.co/api/gizet/draft-order';
  var CONFIRM_BASE = 'https://checkout.gizet.co';
  var BANK_NAME = 'Commercial Bank of Ethiopia (CBE)';
  var ACCOUNT_NAME = 'Natnael Mikias Endale';
  var ACCOUNT_NUMBER = '1000391353461';
  var PAYMENT_RATE = 1;
  var KEYS = ['utm_source','utm_medium','utm_campaign','utm_content','utm_term','utm_id','fbclid','gclid','ttclid','msclkid'];
  var PREFIX = 'gizet_attr_';
  var activeButton = null;

  function qs(){ return new URLSearchParams(window.location.search); }
  function remember(){ var p=qs(); KEYS.forEach(function(k){ var v=p.get(k); if(v){ try{ sessionStorage.setItem(PREFIX+k,v); localStorage.setItem(PREFIX+k,v); }catch(e){} } }); }
  function saved(k){ try{ return sessionStorage.getItem(PREFIX+k)||localStorage.getItem(PREFIX+k)||''; }catch(e){ return ''; } }
  function tracking(){ remember(); var p=qs(), d={}; KEYS.forEach(function(k){ var v=p.get(k)||saved(k); if(v) d[k]=v; }); d.landing_page=window.location.href; d.product_page=window.location.pathname; d.referrer=document.referrer||'direct'; return d; }
  function hasTracking(){ return KEYS.some(function(k){ return qs().get(k)||saved(k); }); }
  function mainForm(btn){ var section=btn && btn.getAttribute('data-section'); return (section && document.querySelector('product-form-component[data-section-id="'+section+'"]')) || document.querySelector('product-form-component') || document.querySelector('form[action*="/cart/add"]'); }
  function variantFrom(btn){ var f=mainForm(btn); var i=f && f.querySelector('[name="id"]'); return (i&&i.value) || (btn && btn.getAttribute('data-variant')) || qs().get('variant') || ''; }
  function qtyFrom(btn){ var f=mainForm(btn); var q=f && f.querySelector('[name="quantity"], quantity-selector input, input.quantity__input'); var n=q?parseInt(q.value,10):1; return (n&&n>0)?n:1; }
  function splitName(name){ var a=String(name||'').trim().split(/\s+/); return { first:a.shift()||'', last:a.join(' ')||'' }; }
  function closeModal(){ var m=document.querySelector('.gizet-order-modal'); if(m){ m.classList.remove('is-open'); document.documentElement.classList.remove('gizet-order-lock'); } }
  function showError(msg){ var e=document.querySelector('.gizet-error'); if(e){ e.textContent=msg; e.hidden=false; } }
  function clearError(){ var e=document.querySelector('.gizet-error'); if(e){ e.textContent=''; e.hidden=true; } }
  function money(v){ var n=Number(v||0); return 'ETB ' + Math.ceil(n).toLocaleString(); }
  function copyText(value, btn){ try{ navigator.clipboard.writeText(value); if(btn){ var old=btn.textContent; btn.textContent='ተቀድቷል'; setTimeout(function(){btn.textContent=old;},1200); } }catch(e){} }

  function ensureModal(){
    if(document.querySelector('.gizet-order-modal')) return;
    document.body.insertAdjacentHTML('beforeend', '<div class="gizet-order-modal" aria-hidden="true"><div class="gizet-order-backdrop" data-gizet-close></div><div class="gizet-order-sheet" role="dialog" aria-modal="true"><button type="button" class="gizet-order-close" data-gizet-close>×</button><div class="gizet-order-head"><div class="gizet-kicker">Gizet</div><h2>ትዕዛዝዎን ያረጋግጡ</h2><p>እቃው፣ አድራሻዎ እና የማስታወቂያ መረጃ አብረው ይመዘገባሉ።</p></div><div class="gizet-order-grid"><div class="gizet-summary-card"><img class="gizet-summary-img" alt=""><div class="gizet-summary-info"><div class="gizet-summary-title"></div><div class="gizet-summary-variant"></div><div class="gizet-summary-price"></div><div class="gizet-summary-line">ብዛት: <strong data-gizet-qty>1</strong></div></div></div><form class="gizet-order-form"><div class="gizet-fields-two"><label>ሙሉ ስም<input required name="customer_name" placeholder="ሙሉ ስም"></label><label>ስልክ ቁጥር<input required name="phone" placeholder="09..."></label></div><div class="gizet-fields-two"><label>ተጨማሪ ስልክ<input name="second_phone" placeholder="ካለ"></label><label>የመድረሻ ቦታ<select name="delivery_type" required><option value="Addis Ababa">አዲስ አበባ</option><option value="Outside Addis">ከአዲስ አበባ ውጭ</option></select></label></div><div class="gizet-fields-two"><label>ከተማ / አካባቢ<input required name="city_area" placeholder="ቦሌ፣ CMC፣ አዳማ..."></label><label>መለያ ቦታ<input name="landmark" placeholder="አጠገብ / ፊት ለፊት..."></label></div><label>ትክክለኛ አድራሻ<textarea required name="address" placeholder="አካባቢ፣ ህንፃ፣ ፎቅ፣ የቤት ቁጥር..."></textarea></label><label>ተጨማሪ ማስታወሻ<textarea name="order_note" placeholder="ሳይዝ/ቀለም፣ የሚመች የመደወያ ሰዓት..."></textarea></label><div class="gizet-tracking-box"><strong>የማስታወቂያ መከታተያ</strong><span data-gizet-tracking-status></span></div><div class="gizet-error" hidden></div><button type="submit" class="gizet-submit">ትዕዛዝ አስገባ</button></form><div class="gizet-success" hidden><div class="gizet-success-icon">✓</div><h3>ትዕዛዝዎ ተመዝግቧል</h3><p style="font-size:16px;font-weight:800;color:#10302E">እባክዎ ሙሉ ክፍያውን ይላኩ፣ ከዛ ስክሪንሾቱን ያስገቡ።</p><div class="gizet-success-box" style="border:2px solid #1A7A4A"><span>1. የሚከፈል ጠቅላላ ዋጋ</span><strong data-gizet-payment-amount style="font-size:30px">ETB —</strong></div><div class="gizet-success-box"><span>2. ወደዚህ አካውንት ይላኩ</span><strong>'+BANK_NAME+'</strong><div style="font-size:13px;color:#5B7472;margin-top:6px">Account Name: '+ACCOUNT_NAME+'</div><div style="font-size:22px;color:#1A7A4A;font-weight:950;margin-top:4px" data-gizet-account-number>'+ACCOUNT_NUMBER+'</div><button type="button" class="gizet-copy-account" style="margin-top:10px;border:0;border-radius:12px;padding:12px 14px;background:#E9FBF7;color:#1A7A4A;font-weight:900">አካውንት ቁጥር ኮፒ አድርግ</button></div><div class="gizet-success-box"><span>የትዕዛዝ ቁጥር</span><strong data-gizet-order-number>—</strong><div style="font-size:12px;color:#5B7472;margin-top:4px">በክፍያ ማስታወሻ ላይ ይጻፉት</div></div><a class="gizet-pay-link" href="#" target="_blank" rel="noopener" hidden style="display:block;font-size:18px;padding:18px 20px;background:#1A7A4A;color:#fff;border-radius:16px;font-weight:950;text-decoration:none;box-shadow:0 12px 28px rgba(26,122,74,.24)">3. ከከፈሉ በኋላ ስክሪንሾት እዚህ ያስገቡ</a><button type="button" class="gizet-continue" data-gizet-close>በኋላ እከፍላለሁ</button></div></div></div></div>');
    document.querySelector('.gizet-order-form').addEventListener('submit', submitOrder);
    var copyBtn=document.querySelector('.gizet-copy-account');
    if(copyBtn) copyBtn.addEventListener('click', function(){ copyText(ACCOUNT_NUMBER, copyBtn); });
  }

  function openModal(btn){
    activeButton = btn; ensureModal(); remember();
    var m=document.querySelector('.gizet-order-modal');
    var img=m.querySelector('.gizet-summary-img');
    var src=btn.getAttribute('data-image')||'';
    if(src){ img.src=src; img.style.display='block'; } else { img.style.display='none'; }
    m.querySelector('.gizet-summary-title').textContent=btn.getAttribute('data-title')||'';
    m.querySelector('.gizet-summary-variant').textContent='Variant ID: '+variantFrom(btn);
    m.querySelector('.gizet-summary-price').textContent=btn.getAttribute('data-price')||'';
    m.querySelector('[data-gizet-qty]').textContent=qtyFrom(btn);
    m.querySelector('[data-gizet-tracking-status]').textContent=hasTracking() ? 'የማስታወቂያ መረጃ ተገኝቷል፤ ከትዕዛዙ ጋር ይመዘገባል።' : 'UTM አልተገኘም፤ ትዕዛዙ ግን ይመዘገባል።';
    m.querySelector('.gizet-order-form').hidden=false;
    m.querySelector('.gizet-success').hidden=true;
    clearError();
    m.classList.add('is-open'); document.documentElement.classList.add('gizet-order-lock');
    setTimeout(function(){ var f=m.querySelector('input[name="customer_name"]'); if(f) f.focus(); },80);
  }

  function note(fd,variant,qty){ return ['Product: '+(activeButton.getAttribute('data-title')||''),'Variant ID: '+variant,'Quantity: '+qty,'Payment: Full payment required','Delivery: '+(fd.get('delivery_type')||''),'Area: '+(fd.get('city_area')||''),'Landmark: '+(fd.get('landmark')||''),'Address: '+(fd.get('address')||''),'Second phone: '+(fd.get('second_phone')||''),'Note: '+(fd.get('order_note')||'')].filter(Boolean).join(' | '); }

  async function submitOrder(e){
    e.preventDefault(); clearError();
    var form=e.currentTarget, fd=new FormData(form), btn=form.querySelector('.gizet-submit'), variant=variantFrom(activeButton), qty=qtyFrom(activeButton), nm=splitName(fd.get('customer_name')), tr=tracking();
    if(!variant){ showError('እባክዎ መጀመሪያ የእቃውን አማራጭ ይምረጡ።'); return; }
    btn.disabled=true; btn.textContent='ትዕዛዝ በመመዝገብ ላይ...';
    if(typeof fbq==='function') fbq('track','InitiateCheckout',{currency:'ETB',num_items:qty});
    try{
      var payload=Object.assign({ lineItems:[{variant_id:Number(variant),quantity:qty}], customer:{first_name:nm.first,last_name:nm.last,phone:String(fd.get('phone')||'')}, shippingAddress:{first_name:nm.first,last_name:nm.last,phone:String(fd.get('phone')||''),address1:String(fd.get('address')||''),address2:String(fd.get('landmark')||''),city:String(fd.get('city_area')||'Addis Ababa'),country:'Ethiopia',country_code:'ET'}, noteExtra:note(fd,variant,qty) }, tr);
      var res=await fetch(API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      var data=await res.json();
      if(!res.ok||data.error) throw new Error(data.error||'Order failed');
      if(typeof fbq==='function') fbq('track','Lead',{currency:'ETB'});
      form.hidden=true;
      document.querySelector('[data-gizet-order-number]').textContent=data.orderNumber||'—';
      var total=Number(data.totalPrice||0);
      document.querySelector('[data-gizet-payment-amount]').textContent=money(total*PAYMENT_RATE);
      var link=document.querySelector('.gizet-pay-link');
      if(link && data.confirmUrl){ link.href=CONFIRM_BASE+data.confirmUrl; link.hidden=false; }
      document.querySelector('.gizet-success').hidden=false;
      document.querySelector('.gizet-success').scrollIntoView({block:'start'});
    }catch(x){ btn.disabled=false; btn.textContent='ትዕዛዝ አስገባ'; showError((x&&x.message)?x.message:'ችግር ተፈጥሯል። እባክዎ እንደገና ይሞክሩ።'); }
  }

  document.addEventListener('click',function(e){ var b=e.target.closest('.gizet-order-now'); if(b){ e.preventDefault(); openModal(b); return; } if(e.target.closest('[data-gizet-close]')) closeModal(); },true);
  document.addEventListener('keydown',function(e){ if(e.key==='Escape') closeModal(); });
  document.addEventListener('change',function(){ if(activeButton) setTimeout(function(){ openModal(activeButton); },80); },true);
  remember();
})();
