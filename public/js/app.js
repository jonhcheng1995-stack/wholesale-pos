(function () {
  const api = window.POSApi;

  const state = {
    user: null,
    config: {
      companyName: '鲜肉批发部',
      defaultWarehouse: '默认仓库',
      defaultSalesperson: '老板',
      defaultMaker: '老板',
      defaultPaymentAccount: '默认账户',
    },
    activeTab: 'billing',
    products: [],
    customers: [],
    orders: [],
    users: [],
    orderSummary: {
      todayCount: 0,
      todayAmount: 0,
      monthCount: 0,
      monthAmount: 0,
    },
    billing: {
      customerId: null,
      customerName: '散客',
      deliveryMethod: '自提',
      cart: [],
    },
    currentReceipt: null,
    lastGeneratedImgDataUrl: '',
    a4NativeZoom: false,
    ai: {
      enabled: false,
      provider: 'gemini',
      model: 'gemini-helium',
      lastImageDataUrl: '',
      lastResult: null,
    },
  };

  let cartUidSeq = 1;
  let toastTimer = null;

  const $ = (id) => document.getElementById(id);

  // ===== Helpers =====
  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function roundMoney(n) {
    const num = Number(n);
    if (!Number.isFinite(num)) return 0;
    return Math.round((num + Number.EPSILON) * 100) / 100;
  }

  function roundQty(n) {
    const num = Number(n);
    if (!Number.isFinite(num)) return 0;
    return Math.round((num + Number.EPSILON) * 1000) / 1000;
  }

  function fmtMoney(n) {
    return roundMoney(n).toFixed(2);
  }

  function fmtQty(n) {
    const r = roundQty(n);
    return Number.isInteger(r) ? String(r) : String(r);
  }

  function getTodayLocalDate() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function getNowLocalDateTime() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${y}-${m}-${day} ${hh}:${mm}:${ss}`;
  }

  function showToast(msg, duration = 2200) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, duration);
  }

  function openModal(id) {
    $(id).classList.remove('hidden');
  }

  function closeModal(id) {
    $(id).classList.add('hidden');
  }

  function sanitizeDecimalInput(val) {
    const cleaned = String(val || '').replace(/[^\d.]/g, '');
    const firstDot = cleaned.indexOf('.');
    if (firstDot === -1) return cleaned;
    return cleaned.slice(0, firstDot + 1) + cleaned.slice(firstDot + 1).replace(/\./g, '');
  }

  // ===== Auth & Init =====
  function clearSessionState() {
    state.user = null;
    state.products = [];
    state.customers = [];
    state.orders = [];
    state.users = [];
    state.currentReceipt = null;
    state.billing = {
      customerId: null,
      customerName: '散客',
      deliveryMethod: '自提',
      cart: [],
    };
    $('billing-rounding').value = '';
    $('billing-remark').value = '';
    $('products-search').value = '';
    $('customers-search').value = '';
    $('history-search').value = '';
  }

  function showLogin(errorMsg = '') {
    clearSessionState();
    $('app-shell').classList.add('hidden');
    $('login-overlay').classList.remove('hidden');
    $('login-username').value = api.getLastUsername();
    const errEl = $('login-error');
    if (errorMsg) {
      errEl.textContent = errorMsg;
      errEl.classList.remove('hidden');
    } else {
      errEl.classList.add('hidden');
    }
    setTimeout(() => $('login-password').focus(), 80);
  }

  function showApp() {
    $('login-overlay').classList.add('hidden');
    $('app-shell').classList.remove('hidden');
  }

  function applyConfigDefaults() {
    const cfg = state.config;
    $('billing-warehouse').value = cfg.defaultWarehouse || '默认仓库';
    $('billing-salesperson').value = cfg.defaultSalesperson || '老板';
    $('billing-maker').value = cfg.defaultMaker || '老板';
    $('billing-date').value = getTodayLocalDate();

    const accountSelect = $('billing-account');
    const defaultAcc = cfg.defaultPaymentAccount || '默认账户';
    const hasOpt = Array.from(accountSelect.options).some((o) => o.value === defaultAcc);
    if (!hasOpt) {
      const opt = document.createElement('option');
      opt.value = defaultAcc;
      opt.textContent = defaultAcc;
      accountSelect.prepend(opt);
    }
    accountSelect.value = defaultAcc;

    // Populate settings page profile inputs & banner
    $('settings-company-display').textContent = cfg.companyName || '批发部';
    if (state.user) {
      const isAdmin = state.user.role === 'admin';
      $('settings-username-display').textContent = `登录账号：${state.user.username}`;
      $('settings-role-pill').textContent = isAdmin ? '超级管理员' : '独立商户';
      $('admin-users-section').classList.toggle('hidden', !isAdmin);
      $('admin-ai-section').classList.toggle('hidden', !isAdmin);
    }
    $('profile-company').value = cfg.companyName || '';
    $('profile-warehouse').value = cfg.defaultWarehouse || '默认仓库';
    $('profile-account').value = cfg.defaultPaymentAccount || '默认账户';
    $('profile-salesperson').value = cfg.defaultSalesperson || '老板';
    $('profile-maker').value = cfg.defaultMaker || '老板';
  }

  async function bootstrapApp() {
    try {
      const me = await api.me();
      if (me && me.user) {
        state.user = me.user;
      }
      if (me && me.config) {
        state.config = Object.assign({}, state.config, me.config);
      }
      applyConfigDefaults();
      showApp();
      await Promise.all([loadProducts(), loadCustomers(), loadAiStatus()]);
      if (state.customers.length > 0) {
        const defaultCust =
          state.customers.find((c) => c.name === '散客') || state.customers[0];
        selectBillingCustomer(defaultCust);
      } else {
        state.billing.customerId = null;
        state.billing.customerName = '散客';
        $('billing-customer-display').textContent = '散客';
      }
      renderCart();
      switchView('billing');
    } catch {
      showLogin();
    }
  }

  // ===== Navigation =====
  const VIEW_TITLES = {
    billing: '快速开单',
    products: '商品管理',
    customers: '客户管理',
    history: '历史单据',
    settings: '我的与设置',
    receipt: 'A4 横版销售单',
  };

  function switchView(viewName) {
    state.activeTab = viewName;
    const views = ['billing', 'products', 'customers', 'history', 'settings', 'receipt'];
    for (const v of views) {
      $(`view-${v}`).classList.toggle('hidden', v !== viewName);
    }
    $('app-shell').classList.toggle('wide-mode', viewName === 'receipt');
    $('topbar-title').textContent = VIEW_TITLES[viewName] || '批发开单';
    $('btn-reset-order').classList.toggle('hidden', viewName !== 'billing');

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      const tab = btn.getAttribute('data-tab');
      btn.classList.toggle('active', tab === viewName);
    });

    window.scrollTo({ top: 0, behavior: 'instant' });

    if (viewName === 'products') {
      loadProducts($('products-search').value.trim());
    } else if (viewName === 'customers') {
      loadCustomers($('customers-search').value.trim());
    } else if (viewName === 'history') {
      loadOrders($('history-search').value.trim());
    } else if (viewName === 'settings') {
      applyConfigDefaults();
      if (state.user && state.user.role === 'admin') {
        loadAdminUsers();
        loadAdminAiConfig();
      }
    } else if (viewName === 'receipt') {
      requestAnimationFrame(fitA4Preview);
    }
  }

  // ===== Data Loaders =====
  async function loadProducts(q = '') {
    try {
      const data = await api.getProducts(q);
      if (!q) {
        state.products = data.items || [];
        renderQuickProductChips();
      }
      renderProductsList(data.items || []);
    } catch (err) {
      showToast(err.message);
    }
  }

  async function loadCustomers(q = '') {
    try {
      const data = await api.getCustomers(q);
      if (!q) {
        state.customers = data.items || [];
      }
      renderCustomersList(data.items || []);
    } catch (err) {
      showToast(err.message);
    }
  }

  async function loadOrders(q = '') {
    try {
      const data = await api.getOrders(q);
      state.orders = data.items || [];
      if (data.summary) {
        state.orderSummary = data.summary;
      }
      renderHistoryView();
    } catch (err) {
      showToast(err.message);
    }
  }

  async function loadAdminUsers() {
    try {
      const data = await api.getUsers();
      state.users = data.items || [];
      renderAdminUsersList();
    } catch (err) {
      showToast(err.message);
    }
  }

  // ===== Admin Multi-Account Rendering =====
  function renderAdminUsersList() {
    const wrap = $('admin-users-list');
    if (!state.users || state.users.length === 0) {
      wrap.innerHTML = `<div class="cart-empty"><p>暂无账号数据</p></div>`;
      return;
    }

    wrap.innerHTML = state.users
      .map((u) => {
        const isAdmin = u.role === 'admin';
        const isSelf = state.user && u.id === state.user.id;
        const stats = u.stats || { products: 0, customers: 0, orders: 0 };
        return `
          <div class="user-card">
            <div class="user-card-head">
              <div class="user-card-name">
                <span>${escapeHtml(u.username)}</span>
                <span class="badge ${isAdmin ? 'badge-blue' : 'badge-amber'}">${isAdmin ? '管理员' : '独立商户'}</span>
                <span class="badge ${u.active ? 'badge-green' : 'badge-danger'}">${u.active ? '正常' : '已停用'}</span>
              </div>
            </div>
            <div class="user-card-meta">店铺抬头：<strong>${escapeHtml(u.companyName)}</strong></div>
            <div class="user-card-meta num">
              独立数据：${stats.products} 商品 · ${stats.customers} 客户 · ${stats.orders} 单据
            </div>
            <div class="user-card-actions">
              <button type="button" class="btn btn-outline btn-sm" data-edit-user="${u.id}">
                编辑 / 改密
              </button>
              ${
                !isSelf
                  ? `<button type="button" class="btn ${u.active ? 'btn-danger-soft' : 'btn-outline-primary'} btn-sm" data-toggle-user="${u.id}">
                      ${u.active ? '停用' : '恢复启用'}
                    </button>`
                  : ''
              }
              ${
                !isAdmin && !isSelf
                  ? `<button type="button" class="btn btn-danger-soft btn-sm" data-del-user="${u.id}">
                      删除
                    </button>`
                  : ''
              }
            </div>
          </div>`;
      })
      .join('');
  }

  function openEditUserModal(user) {
    $('edit-user-id').value = user.id;
    $('edit-user-username').value = user.username;
    $('edit-user-company').value = user.companyName || '';
    $('edit-user-password').value = '';
    openModal('modal-user-edit');
  }

  // ===== Billing Logic =====
  function selectBillingCustomer(customer) {
    if (!customer) return;
    state.billing.customerId = customer.id;
    state.billing.customerName = customer.name;
    $('billing-customer-display').textContent = customer.phone
      ? `${customer.name} (${customer.phone})`
      : customer.name;
  }

  function renderQuickProductChips() {
    const wrap = $('quick-product-chips');
    const top = state.products.slice(0, 8);
    if (top.length === 0) {
      wrap.innerHTML = '';
      return;
    }
    wrap.innerHTML = top
      .map(
        (p) => `
        <button type="button" class="quick-chip" data-quick-add="${p.id}">
          <span>+ ${escapeHtml(p.code)}/${escapeHtml(p.name)}</span>
          <span class="quick-chip-price num">¥${fmtMoney(p.default_price)}</span>
        </button>`
      )
      .join('');
  }

  function addProductToCart(product) {
    if (!product) return;
    const existing = state.billing.cart.find((c) => c.product_id === product.id);
    if (existing) {
      const currentQty = Number(existing.qtyStr) || 0;
      existing.qtyStr = fmtQty(currentQty + 1);
      renderCart();
      showToast(`已增加「${product.name}」数量至 ${existing.qtyStr}`);
      return;
    }

    state.billing.cart.push({
      uid: cartUidSeq++,
      product_id: product.id,
      product_code: product.code,
      product_name: product.name,
      default_price: Number(product.default_price) || 0,
      qtyStr: '1',
      priceStr: fmtMoney(product.default_price),
    });
    renderCart();
    showToast(`已添加：${product.code}/${product.name}`);
  }

  function computeCartTotals() {
    let totalQty = 0;
    let preDiscount = 0;
    for (const item of state.billing.cart) {
      const q = Number(item.qtyStr);
      const p = Number(item.priceStr);
      const safeQ = Number.isFinite(q) && q > 0 ? roundQty(q) : 0;
      const safeP = Number.isFinite(p) && p >= 0 ? roundMoney(p) : 0;
      totalQty = roundQty(totalQty + safeQ);
      preDiscount = roundMoney(preDiscount + roundMoney(safeQ * safeP));
    }
    const roundingRaw = Number($('billing-rounding').value);
    const rounding = Number.isFinite(roundingRaw) && roundingRaw > 0 ? roundMoney(roundingRaw) : 0;
    const actual = roundMoney(Math.max(0, preDiscount - rounding));
    return { totalQty, preDiscount, rounding, actual };
  }

  function updateSettlementDisplay() {
    const { totalQty, preDiscount, actual } = computeCartTotals();
    $('settle-total-qty').textContent = fmtQty(totalQty);
    $('settle-pre-discount').textContent = `¥${fmtMoney(preDiscount)}`;
    $('settle-actual-amount').textContent = `¥${fmtMoney(actual)}`;
    $('sticky-qty-text').textContent = `共 ${state.billing.cart.length} 项 · 数量 ${fmtQty(totalQty)}`;
    $('sticky-amount-text').textContent = `¥${fmtMoney(actual)}`;
  }

  function renderCart() {
    const container = $('cart-items-container');
    if (state.billing.cart.length === 0) {
      container.innerHTML = `
        <div class="cart-empty">
          <p>暂未添加商品，可点击上方快捷商品或搜索商品库</p>
          <button type="button" class="btn btn-outline-primary btn-sm" id="btn-empty-add-product">
            + 从商品库点选
          </button>
        </div>`;
      const emptyBtn = $('btn-empty-add-product');
      if (emptyBtn) {
        emptyBtn.addEventListener('click', openProductPicker);
      }
      updateSettlementDisplay();
      return;
    }

    container.innerHTML = state.billing.cart
      .map((item) => {
        const q = Number(item.qtyStr);
        const p = Number(item.priceStr);
        const lineAmt =
          Number.isFinite(q) && q > 0 && Number.isFinite(p) && p >= 0
            ? roundMoney(roundQty(q) * roundMoney(p))
            : 0;
        const isEditedPrice =
          Number.isFinite(p) && Math.abs(roundMoney(p) - roundMoney(item.default_price)) > 0.001;

        return `
          <div class="cart-item" data-cart-uid="${item.uid}">
            <div class="cart-item-top">
              <div class="cart-item-name">
                <span class="cart-item-code num">${escapeHtml(item.product_code || '临时')}</span>
                <span>${escapeHtml(item.product_name)}</span>
                <span class="price-edited-tag ${isEditedPrice ? '' : 'hidden'}" data-edited-tag="${item.uid}">已改价</span>
              </div>
              <button type="button" class="cart-item-del" data-remove-uid="${item.uid}">删除</button>
            </div>
            <div class="cart-item-inputs">
              <div>
                <label class="mini-label">数量（支持小数）</label>
                <input
                  type="text"
                  inputmode="decimal"
                  class="cart-input num"
                  data-field="qty"
                  data-uid="${item.uid}"
                  value="${escapeHtml(item.qtyStr)}"
                  placeholder="如 126.5"
                />
              </div>
              <div>
                <label class="mini-label">单价（可临时改）</label>
                <input
                  type="text"
                  inputmode="decimal"
                  class="cart-input num"
                  data-field="price"
                  data-uid="${item.uid}"
                  value="${escapeHtml(item.priceStr)}"
                  placeholder="0.00"
                />
              </div>
              <div class="cart-line-subtotal">
                <span class="cart-line-subtotal-label">行金额</span>
                <span class="cart-line-subtotal-val num" data-line-amt="${item.uid}">¥${fmtMoney(lineAmt)}</span>
              </div>
            </div>
          </div>`;
      })
      .join('');

    updateSettlementDisplay();
  }

  function resetBillingForm(silent = false) {
    state.billing.cart = [];
    $('billing-rounding').value = '';
    $('billing-remark').value = '';
    $('billing-date').value = getTodayLocalDate();
    renderCart();
    if (!silent) showToast('已清空当前开单明细');
  }

  async function submitOrder() {
    if (!state.billing.customerName) {
      showToast('请先选择客户');
      return;
    }
    if (state.billing.cart.length === 0) {
      showToast('请至少添加一条商品明细');
      return;
    }

    const itemsPayload = [];
    for (const item of state.billing.cart) {
      const qty = Number(item.qtyStr);
      const price = Number(item.priceStr);
      if (!Number.isFinite(qty) || qty <= 0) {
        showToast(`商品「${item.product_name}」数量必须大于 0`);
        return;
      }
      if (!Number.isFinite(price) || price < 0) {
        showToast(`商品「${item.product_name}」单价格式不正确`);
        return;
      }
      itemsPayload.push({
        product_id: item.product_id,
        product_code: item.product_code,
        product_name: item.product_name,
        qty: roundQty(qty),
        unit_price: roundMoney(price),
      });
    }

    const roundingVal = Number($('billing-rounding').value || 0);
    if (!Number.isFinite(roundingVal) || roundingVal < 0) {
      showToast('抹零金额不能为负数');
      return;
    }

    const btn = $('btn-submit-order');
    btn.disabled = true;
    btn.textContent = '提交中...';

    try {
      const payload = {
        customer_id: state.billing.customerId,
        customer_name: state.billing.customerName,
        warehouse: $('billing-warehouse').value.trim() || state.config.defaultWarehouse,
        delivery_method: state.billing.deliveryMethod,
        salesperson: $('billing-salesperson').value.trim() || state.config.defaultSalesperson,
        maker: $('billing-maker').value.trim() || state.config.defaultMaker,
        business_date: $('billing-date').value || getTodayLocalDate(),
        rounding_amount: roundMoney(roundingVal),
        payment_account: $('billing-account').value || state.config.defaultPaymentAccount,
        remark: $('billing-remark').value.trim(),
        items: itemsPayload,
      };

      const res = await api.createOrder(payload);
      resetBillingForm(true);
      showToast(`开单成功：${res.order.order_no}`);
      openReceiptView(res.order, res.config || state.config);
    } catch (err) {
      showToast(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '提交开单';
    }
  }

  // ===== Customer Picker Modal =====
  function renderCustomerPickerList(filterText = '') {
    const kw = filterText.trim().toLowerCase();
    const list = state.customers.filter((c) => {
      if (!kw) return true;
      return (
        c.name.toLowerCase().includes(kw) ||
        (c.phone && c.phone.toLowerCase().includes(kw)) ||
        (c.remark && c.remark.toLowerCase().includes(kw))
      );
    });

    const wrap = $('picker-customer-list');
    if (list.length === 0) {
      wrap.innerHTML = `<div class="cart-empty"><p>未找到匹配客户，可点击右上角「+ 新客户」直接新增</p></div>`;
      return;
    }

    wrap.innerHTML = list
      .map(
        (c) => `
        <button type="button" class="picker-row" data-pick-customer="${c.id}">
          <div class="list-item-main">
            <div class="list-item-title">${escapeHtml(c.name)}</div>
            <div class="list-item-sub">
              ${escapeHtml(c.phone || '无联系方式')}${c.remark ? ` · ${escapeHtml(c.remark)}` : ''}
            </div>
          </div>
          <span class="picker-add-badge">选择</span>
        </button>`
      )
      .join('');
  }

  function openCustomerPicker() {
    $('picker-customer-search').value = '';
    $('inline-customer-form').classList.add('hidden');
    $('inline-customer-form').reset();
    renderCustomerPickerList('');
    openModal('modal-customer-picker');
  }

  // ===== Product Picker Modal =====
  function renderProductPickerList(filterText = '') {
    const kw = filterText.trim().toLowerCase();
    const list = state.products.filter((p) => {
      if (!kw) return true;
      return (
        p.code.toLowerCase().includes(kw) ||
        p.name.toLowerCase().includes(kw)
      );
    });

    const wrap = $('picker-product-list');
    if (list.length === 0) {
      wrap.innerHTML = `<div class="cart-empty"><p>没有找到匹配商品，请先在「商品」页新增</p></div>`;
      return;
    }

    wrap.innerHTML = list
      .map((p) => {
        const inCart = state.billing.cart.find((c) => c.product_id === p.id);
        return `
          <button type="button" class="picker-row" data-pick-product="${p.id}">
            <div class="list-item-main">
              <div class="list-item-title">
                <span class="cart-item-code num">${escapeHtml(p.code)}</span>${escapeHtml(p.name)}
              </div>
              <div class="list-item-sub num">默认单价：¥${fmtMoney(p.default_price)}</div>
            </div>
            <span class="picker-add-badge">${inCart ? `已选 ${escapeHtml(inCart.qtyStr)} (+1)` : '+ 添加'}</span>
          </button>`;
      })
      .join('');
  }

  function openProductPicker() {
    $('picker-product-search').value = '';
    renderProductPickerList('');
    openModal('modal-product-picker');
  }

  // ===== Products Management =====
  function renderProductsList(items) {
    const wrap = $('products-list');
    if (!items || items.length === 0) {
      wrap.innerHTML = `<div class="cart-empty"><p>暂无商品，请点击右上角「+ 新增」添加商品</p></div>`;
      return;
    }
    wrap.innerHTML = items
      .map(
        (p) => `
        <div class="list-item">
          <div class="list-item-main">
            <div class="list-item-title">
              <span class="cart-item-code num">${escapeHtml(p.code)}</span>${escapeHtml(p.name)}
            </div>
            <div class="list-item-sub num">默认单价：<strong>¥${fmtMoney(p.default_price)}</strong></div>
          </div>
          <div class="list-item-actions">
            <button type="button" class="btn btn-outline btn-sm" data-edit-product="${p.id}">编辑</button>
            <button type="button" class="btn btn-danger-soft btn-sm" data-del-product="${p.id}">删除</button>
          </div>
        </div>`
      )
      .join('');
  }

  function openProductForm(product = null) {
    $('product-form-title').textContent = product ? '编辑商品' : '新增商品';
    $('prod-id').value = product ? product.id : '';
    $('prod-code').value = product ? product.code : '';
    $('prod-name').value = product ? product.name : '';
    $('prod-price').value = product ? fmtMoney(product.default_price) : '';
    openModal('modal-product-form');
  }

  // ===== Customers Management =====
  function renderCustomersList(items) {
    const wrap = $('customers-list');
    if (!items || items.length === 0) {
      wrap.innerHTML = `<div class="cart-empty"><p>暂无客户，请点击右上角「+ 新增」添加客户</p></div>`;
      return;
    }
    wrap.innerHTML = items
      .map(
        (c) => `
        <div class="list-item">
          <div class="list-item-main">
            <div class="list-item-title">${escapeHtml(c.name)}</div>
            <div class="list-item-sub">
              ${escapeHtml(c.phone || '未填写联系方式')}${c.remark ? ` · ${escapeHtml(c.remark)}` : ''}
            </div>
          </div>
          <div class="list-item-actions">
            <button type="button" class="btn btn-outline btn-sm" data-edit-customer="${c.id}">编辑</button>
            <button type="button" class="btn btn-danger-soft btn-sm" data-del-customer="${c.id}">删除</button>
          </div>
        </div>`
      )
      .join('');
  }

  function openCustomerForm(customer = null) {
    $('customer-form-title').textContent = customer ? '编辑客户' : '新增客户';
    $('cust-id').value = customer ? customer.id : '';
    $('cust-name').value = customer ? customer.name : '';
    $('cust-phone').value = customer ? customer.phone : '';
    $('cust-remark').value = customer ? customer.remark : '';
    openModal('modal-customer-form');
  }

  // ===== Order History =====
  function renderHistoryView() {
    const s = state.orderSummary;
    $('kpi-today-amount').textContent = `¥${fmtMoney(s.todayAmount)}`;
    $('kpi-today-count').textContent = `${s.todayCount} 笔单据`;
    $('kpi-month-amount').textContent = `¥${fmtMoney(s.monthAmount)}`;
    $('kpi-month-count').textContent = `${s.monthCount} 笔单据`;

    const wrap = $('history-list');
    if (!state.orders || state.orders.length === 0) {
      wrap.innerHTML = `<div class="cart-empty"><p>暂无历史销售单据</p></div>`;
      return;
    }

    wrap.innerHTML = state.orders
      .map(
        (o) => `
        <button type="button" class="order-card" data-open-order="${o.id}">
          <div class="order-card-top">
            <span class="order-card-customer">${escapeHtml(o.customer_name)}</span>
            <span class="order-card-amount num">¥${fmtMoney(o.actual_amount)}</span>
          </div>
          <div class="order-card-meta num">
            <span>单号：${escapeHtml(o.order_no)}</span>
            <span>日期：${escapeHtml(o.business_date)}</span>
          </div>
          <div class="order-card-meta num">
            <span class="badge ${o.delivery_method === '配送' ? 'badge-blue' : 'badge-green'}">${escapeHtml(o.delivery_method)}</span>
            <span>${o.item_count || 0} 品项 · 共 ${fmtQty(o.total_qty)}</span>
            <span>${escapeHtml(o.payment_account)}</span>
          </div>
        </button>`
      )
      .join('');
  }

  // ===== A4 Landscape Wholesale Invoice Preview, RMB Uppercase, QR & Image Export =====
  function amountToChineseUpper(amount) {
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) return '零元整';
    const totalCents = Math.round((num + Number.EPSILON) * 100);
    if (totalCents === 0) return '零元整';

    const DIGITS = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
    const SMALL_UNITS = ['', '拾', '佰', '仟'];
    const BIG_UNITS = ['', '万', '亿', '兆'];

    const integerPart = Math.floor(totalCents / 100);
    const jiao = Math.floor((totalCents % 100) / 10);
    const fen = totalCents % 10;

    let out = '';

    if (integerPart > 0) {
      const sections = [];
      let rem = integerPart;
      while (rem > 0) {
        sections.push(rem % 10000);
        rem = Math.floor(rem / 10000);
      }

      let needZero = false;
      for (let i = sections.length - 1; i >= 0; i -= 1) {
        const secVal = sections[i];
        if (secVal === 0) {
          if (out.length > 0) needZero = true;
          continue;
        }
        const isFirstNonZeroSec = out.length === 0;
        for (let p = 3; p >= 0; p -= 1) {
          const d = Math.floor(secVal / Math.pow(10, p)) % 10;
          if (d === 0) {
            if (!isFirstNonZeroSec || out.length > 0) {
              needZero = true;
            }
          } else {
            if (needZero && out.length > 0) {
              out += '零';
              needZero = false;
            }
            out += DIGITS[d] + SMALL_UNITS[p];
          }
        }
        out += BIG_UNITS[i];
      }
      out += '元';
    }

    if (jiao === 0 && fen === 0) {
      out += '整';
    } else if (jiao > 0 && fen === 0) {
      out += `${DIGITS[jiao]}角整`;
    } else if (jiao === 0 && fen > 0) {
      out += `${integerPart > 0 ? '零' : ''}${DIGITS[fen]}分`;
    } else {
      out += `${DIGITS[jiao]}角${DIGITS[fen]}分`;
    }

    return out;
  }

  function drawQrToCanvas(canvas, text, size = 80) {
    if (!window.qrcode || !canvas) return;
    const qr = window.qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const count = qr.getModuleCount();
    const quiet = 2;
    const cell = Math.max(2, Math.floor(size / (count + quiet * 2)));
    const actualSize = cell * (count + quiet * 2);
    canvas.width = actualSize;
    canvas.height = actualSize;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, actualSize, actualSize);
    ctx.fillStyle = '#000000';
    for (let r = 0; r < count; r += 1) {
      for (let c = 0; c < count; c += 1) {
        if (qr.isDark(r, c)) {
          ctx.fillRect((c + quiet) * cell, (r + quiet) * cell, cell, cell);
        }
      }
    }
  }

  function fitA4Preview() {
    const stage = $('receipt-stage');
    const scaleBox = $('a4-scale-box');
    const paper = $('receipt-paper');
    const zoomBtn = $('btn-toggle-a4-zoom');
    if (!stage || !scaleBox || !paper) return;

    const nativeW = 960;
    if (state.a4NativeZoom) {
      stage.classList.add('zoom-native');
      paper.style.transform = '';
      scaleBox.style.width = `${nativeW}px`;
      scaleBox.style.height = 'auto';
      if (zoomBtn) zoomBtn.textContent = '适应屏幕查看';
      return;
    }

    stage.classList.remove('zoom-native');
    paper.style.transform = '';
    const availW = Math.max(260, stage.clientWidth - 20);
    const scale = Math.min(1, availW / nativeW);
    const naturalH = paper.offsetHeight || 678;

    paper.style.transform = scale < 1 ? `scale(${scale})` : '';
    scaleBox.style.width = `${Math.round(nativeW * scale)}px`;
    scaleBox.style.height = `${Math.ceil(naturalH * scale)}px`;
    if (zoomBtn) zoomBtn.textContent = scale < 0.99 ? '1:1 原尺寸查看' : '已为 1:1 原尺寸';
  }

  function getOrderQrPayload(order) {
    return `ORDER:${order.order_no}|DATE:${order.business_date}|AMT:${fmtMoney(order.actual_amount)}`;
  }

  function openReceiptView(order, config = state.config) {
    state.currentReceipt = order;
    state.a4NativeZoom = false;
    const companyName = (config && config.companyName) || state.config.companyName || '批发部';
    const printTime = getNowLocalDateTime();
    const items = order.items || [];
    const upperRmb = amountToChineseUpper(order.actual_amount);

    const matchedCustomer =
      !order.customer_phone && order.customer_id
        ? state.customers.find((c) => c.id === order.customer_id)
        : null;
    const customerPhone = order.customer_phone || (matchedCustomer && matchedCustomer.phone) || '-';

    const minRows = 6;
    const totalRows = Math.max(minRows, items.length);
    const rowsParts = [];
    for (let i = 0; i < totalRows; i += 1) {
      const it = items[i];
      if (it) {
        rowsParts.push(`
          <tr>
            <td class="col-idx num">${i + 1}</td>
            <td class="col-code num">${escapeHtml(it.product_code || '-')}</td>
            <td class="col-name">${escapeHtml(it.product_name)}</td>
            <td class="col-qty num">${fmtQty(it.qty)}</td>
            <td class="col-price num">${fmtMoney(it.unit_price)}</td>
            <td class="col-amount num">${fmtMoney(it.amount)}</td>
            <td class="col-remark"></td>
          </tr>`);
      } else {
        rowsParts.push(`
          <tr>
            <td class="col-idx">&nbsp;</td>
            <td class="col-code"></td>
            <td class="col-name"></td>
            <td class="col-qty"></td>
            <td class="col-price"></td>
            <td class="col-amount"></td>
            <td class="col-remark"></td>
          </tr>`);
      }
    }

    const roundingVal = roundMoney(order.rounding_amount || 0);
    const roundingCellText = roundingVal > 0 ? `抹零：-¥${fmtMoney(roundingVal)}` : '无抹零';

    $('receipt-paper').innerHTML = `
      <div class="a4-header">
        <div></div>
        <div class="a4-header-center">
          <div class="a4-company">${escapeHtml(companyName)}</div>
          <div class="a4-doc-title">销售单</div>
        </div>
        <div class="a4-header-qr">
          <canvas id="rcpt-qr-canvas" class="rcpt-qr-canvas"></canvas>
          <div class="a4-qr-caption">扫码核对单号</div>
        </div>
      </div>

      <div class="a4-meta-grid">
        <div class="a4-meta-item">
          <span class="a4-meta-label">购货单位：</span>
          <span class="a4-meta-val">${escapeHtml(order.customer_name)}</span>
        </div>
        <div class="a4-meta-item">
          <span class="a4-meta-label">联系电话：</span>
          <span class="a4-meta-val num">${escapeHtml(customerPhone)}</span>
        </div>
        <div class="a4-meta-item">
          <span class="a4-meta-label">单据编号：</span>
          <span class="a4-meta-val num">${escapeHtml(order.order_no)}</span>
        </div>

        <div class="a4-meta-item">
          <span class="a4-meta-label">出货仓库：</span>
          <span class="a4-meta-val">${escapeHtml(order.warehouse)}</span>
        </div>
        <div class="a4-meta-item">
          <span class="a4-meta-label">发货方式：</span>
          <span class="a4-meta-val">${escapeHtml(order.delivery_method)}</span>
        </div>
        <div class="a4-meta-item">
          <span class="a4-meta-label">业务日期：</span>
          <span class="a4-meta-val num">${escapeHtml(order.business_date)}</span>
        </div>

        <div class="a4-meta-item">
          <span class="a4-meta-label">收款账户：</span>
          <span class="a4-meta-val">${escapeHtml(order.payment_account)}</span>
        </div>
        <div class="a4-meta-item">
          <span class="a4-meta-label">单据备注：</span>
          <span class="a4-meta-val">${escapeHtml(order.remark || '无')}</span>
        </div>
        <div class="a4-meta-item">
          <span class="a4-meta-label">销售员：</span>
          <span class="a4-meta-val">${escapeHtml(order.salesperson)}</span>
        </div>
      </div>

      <table class="a4-table">
        <thead>
          <tr>
            <th class="col-idx">序号</th>
            <th class="col-code">商品编号</th>
            <th class="col-name" style="text-align:center;">商品名称</th>
            <th class="col-qty" style="text-align:center;">数量</th>
            <th class="col-price" style="text-align:center;">单价（元）</th>
            <th class="col-amount" style="text-align:center;">金额（元）</th>
            <th class="col-remark" style="text-align:center;">备注</th>
          </tr>
        </thead>
        <tbody>
          ${rowsParts.join('')}
          <tr class="a4-total-row">
            <td colspan="2" style="text-align:center;">合 计</td>
            <td class="num">共 ${items.length} 项商品</td>
            <td class="col-qty num">${fmtQty(order.total_qty)}</td>
            <td style="text-align:center;">折前金额</td>
            <td class="col-amount num">¥${fmtMoney(order.pre_discount_amount)}</td>
            <td class="col-remark num">${escapeHtml(roundingCellText)}</td>
          </tr>
          <tr class="a4-grand-row">
            <td colspan="4">
              <span class="a4-upper-label">实收金额（大写）：</span>
              <span class="a4-upper-val">${escapeHtml(upperRmb)}</span>
            </td>
            <td colspan="3">
              <div class="a4-lower-wrap num">
                <span class="a4-upper-label">实收金额（小写）：</span>
                <span class="a4-lower-val">¥${fmtMoney(order.actual_amount)}</span>
              </div>
            </td>
          </tr>
        </tbody>
      </table>

      <div class="a4-footer">
        <div class="a4-notice">
          说明：1. 请当面核对货品数量、单价及金额，签字确认后即视同验收无误。　2. 本单据作为双方对账及收款凭证，请妥善保管。
        </div>

        <div class="a4-signatures">
          <div class="a4-sign-item">
            <span class="a4-sign-label">制单人：</span>
            <span class="a4-sign-line">${escapeHtml(order.maker)}</span>
          </div>
          <div class="a4-sign-item">
            <span class="a4-sign-label">销售员：</span>
            <span class="a4-sign-line">${escapeHtml(order.salesperson)}</span>
          </div>
          <div class="a4-sign-item">
            <span class="a4-sign-label">发货/复核：</span>
            <span class="a4-sign-line"></span>
          </div>
          <div class="a4-sign-item">
            <span class="a4-sign-label">客户签收：</span>
            <span class="a4-sign-line"></span>
          </div>
        </div>

        <div class="a4-bottom-meta num">
          <span>收款信息：${escapeHtml(order.payment_account)}（实收 ¥${fmtMoney(order.actual_amount)}）</span>
          <span>制单时间：${escapeHtml(order.created_at || '')} ｜ 打印时间：<span id="rcpt-print-time">${escapeHtml(printTime)}</span></span>
        </div>
      </div>
    `;

    drawQrToCanvas($('rcpt-qr-canvas'), getOrderQrPayload(order), 74);

    switchView('receipt');
    requestAnimationFrame(fitA4Preview);
  }

  async function generateReceiptImage() {
    if (!state.currentReceipt) return;
    if (typeof window.html2canvas !== 'function') {
      showToast('截图组件未加载，请刷新页面重试');
      return;
    }

    const btn = $('btn-generate-receipt-img');
    const originalText = btn.textContent;
    btn.disabled = true;
    btn.textContent = '生成中...';

    let sandbox = null;
    try {
      const printTimeEl = $('rcpt-print-time');
      if (printTimeEl) printTimeEl.textContent = getNowLocalDateTime();

      // Clone unscaled 960px A4 landscape sheet offscreen so mobile preview scaling never distorts PNG output
      const origPaper = $('receipt-paper');
      const clone = origPaper.cloneNode(true);
      clone.removeAttribute('id');
      clone.style.transform = 'none';
      clone.style.boxShadow = 'none';
      clone.style.border = '1px solid #cbd5e1';

      sandbox = document.createElement('div');
      sandbox.style.position = 'fixed';
      sandbox.style.left = '-99999px';
      sandbox.style.top = '0';
      sandbox.style.width = '960px';
      sandbox.style.background = '#ffffff';
      sandbox.style.zIndex = '-1';
      sandbox.appendChild(clone);
      document.body.appendChild(sandbox);

      // Redraw crisp QR onto cloned canvas
      const clonedQr = clone.querySelector('canvas');
      if (clonedQr) {
        drawQrToCanvas(clonedQr, getOrderQrPayload(state.currentReceipt), 74);
      }

      const canvas = await window.html2canvas(clone, {
        scale: 2,
        width: 960,
        height: clone.offsetHeight,
        windowWidth: 1080,
        backgroundColor: '#ffffff',
        useCORS: true,
        logging: false,
      });

      const dataUrl = canvas.toDataURL('image/png');
      state.lastGeneratedImgDataUrl = dataUrl;
      $('generated-receipt-img').src = dataUrl;

      const shareBtn = $('btn-share-receipt-img');
      const canNativeShare = Boolean(navigator.share && navigator.canShare);
      shareBtn.classList.toggle('hidden', !canNativeShare);

      openModal('modal-receipt-image');
    } catch (err) {
      showToast(`生成图片失败：${err.message || '未知错误'}`);
    } finally {
      if (sandbox) sandbox.remove();
      btn.disabled = false;
      btn.textContent = originalText;
    }
  }

  function downloadReceiptImage() {
    if (!state.lastGeneratedImgDataUrl || !state.currentReceipt) return;
    const link = document.createElement('a');
    link.href = state.lastGeneratedImgDataUrl;
    link.download = `${state.currentReceipt.order_no}_A4.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    showToast('A4 销售单图片已开始下载');
  }

  async function shareReceiptImage() {
    if (!state.lastGeneratedImgDataUrl || !state.currentReceipt) return;
    try {
      const res = await fetch(state.lastGeneratedImgDataUrl);
      const blob = await res.blob();
      const file = new File([blob], `${state.currentReceipt.order_no}.png`, {
        type: 'image/png',
      });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: `销售单 ${state.currentReceipt.order_no}`,
          text: `${state.currentReceipt.customer_name} 实收 ¥${fmtMoney(state.currentReceipt.actual_amount)}`,
          files: [file],
        });
      } else {
        showToast('当前浏览器不支持直接文件分享，请长按图片保存或转发');
      }
    } catch (err) {
      if (err && err.name !== 'AbortError') {
        showToast('系统分享失败，请长按图片保存转发');
      }
    }
  }

  // ===== AI Photo Bill Scan & Admin AI Settings =====
  const AI_MODEL_PRESETS = {
    gemini: [
      { label: 'gemini-helium (推荐默认)', model: 'gemini-helium', baseUrl: '' },
      { label: 'gemini-4-neon (复杂手写)', model: 'gemini-4-neon', baseUrl: '' },
      { label: 'gemini-3.5-flash-lite (极速)', model: 'gemini-3.5-flash-lite', baseUrl: '' },
    ],
    openai: [
      {
        label: '通义千问 qwen-vl-max',
        model: 'qwen-vl-max',
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      },
      {
        label: '硅基流动 Qwen2.5-VL-72B',
        model: 'Qwen/Qwen2.5-VL-72B-Instruct',
        baseUrl: 'https://api.siliconflow.cn/v1',
      },
      {
        label: 'OpenAI gpt-4o-mini',
        model: 'gpt-4o-mini',
        baseUrl: 'https://api.openai.com/v1',
      },
    ],
  };

  async function loadAiStatus() {
    try {
      const s = await api.getAiStatus();
      state.ai.enabled = Boolean(s && s.enabled);
      state.ai.provider = (s && s.provider) || 'gemini';
      state.ai.model = (s && s.model) || 'gemini-helium';
    } catch {
      state.ai.enabled = false;
    }
  }

  function renderAiModelPresets(provider) {
    const wrap = $('ai-model-presets');
    if (!wrap) return;
    const list = AI_MODEL_PRESETS[provider] || AI_MODEL_PRESETS.gemini;
    wrap.innerHTML = list
      .map(
        (p, idx) =>
          `<button type="button" class="ai-preset-chip" data-ai-preset="${provider}:${idx}">${escapeHtml(p.label)}</button>`
      )
      .join('');
  }

  function applyAiConfigToForm(cfg) {
    const provider = cfg.provider === 'openai' ? 'openai' : 'gemini';
    $('ai-provider').value = provider;
    $('ai-model').value = cfg.model || (provider === 'gemini' ? 'gemini-helium' : 'qwen-vl-max');
    $('ai-base-url').value = cfg.baseUrl || '';
    $('ai-api-key').value = '';
    $('ai-api-key').placeholder = cfg.hasApiKey
      ? `已配置：${cfg.maskedApiKey}（留空则保持不变）`
      : '粘贴你的 Gemini 或 OpenAI 兼容 API Key';

    const badge = $('ai-config-badge');
    if (cfg.hasApiKey) {
      badge.className = 'badge badge-green';
      badge.textContent = `已启用 · ${cfg.model || provider}`;
    } else {
      badge.className = 'badge badge-amber';
      badge.textContent = '未配置';
    }
    renderAiModelPresets(provider);
  }

  async function loadAdminAiConfig() {
    try {
      const cfg = await api.getAiConfig();
      state.ai.enabled = Boolean(cfg.hasApiKey);
      state.ai.provider = cfg.provider || 'gemini';
      state.ai.model = cfg.model || 'gemini-helium';
      applyAiConfigToForm(cfg);
    } catch (err) {
      showToast(err.message);
    }
  }

  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('读取图片失败'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('图片格式无法解析，请重新拍照或截图'));
        img.onload = () => {
          const maxEdge = 1600;
          let { width, height } = img;
          if (width > maxEdge || height > maxEdge) {
            if (width >= height) {
              height = Math.round((height * maxEdge) / width);
              width = maxEdge;
            } else {
              width = Math.round((width * maxEdge) / height);
              height = maxEdge;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function openAiScanModal() {
    $('ai-error-box').classList.add('hidden');
    $('ai-loading-box').classList.add('hidden');
    const isAdmin = state.user && state.user.role === 'admin';
    const unconf = $('ai-unconfigured-notice');
    if (!state.ai.enabled) {
      unconf.classList.remove('hidden');
      $('ai-unconfigured-text').textContent = isAdmin
        ? '尚未配置 AI API Key。点击下方按钮到「我的」填入 Gemini（支持免费额度）或通义/豆包 Key 后即可拍照识单。'
        : '管理员尚未开通 AI 拍照识单功能，请联系管理员在后台配置 API Key。';
      $('btn-goto-ai-settings').classList.toggle('hidden', !isAdmin);
    } else {
      unconf.classList.add('hidden');
    }
    openModal('modal-ai-scan');
  }

  function renderAiScanResult(res) {
    state.ai.lastResult = res;
    const warnBox = $('ai-warnings-box');
    if (res.warnings && res.warnings.length > 0) {
      warnBox.innerHTML = res.warnings.map((w) => `<div>• ${escapeHtml(w)}</div>`).join('');
      warnBox.classList.remove('hidden');
    } else {
      warnBox.classList.add('hidden');
    }

    const metaParts = [];
    if (res.customer_name) {
      metaParts.push(
        `<span>客户：<strong>${escapeHtml(res.customer_name)}</strong> <span class="badge ${
          res.customer_matched ? 'badge-green' : 'badge-amber'
        }">${res.customer_matched ? '已匹配客户库' : '临时客户名'}</span></span>`
      );
    }
    if (res.delivery_method) {
      metaParts.push(`<span>发货：<strong>${escapeHtml(res.delivery_method)}</strong></span>`);
    }
    if (res.business_date) {
      metaParts.push(`<span class="num">日期：<strong>${escapeHtml(res.business_date)}</strong></span>`);
    }
    if (res.rounding_amount > 0) {
      metaParts.push(`<span class="num">抹零：<strong>¥${fmtMoney(res.rounding_amount)}</strong></span>`);
    }
    if (res.remark) {
      metaParts.push(`<span>备注：<strong>${escapeHtml(res.remark)}</strong></span>`);
    }
    $('ai-meta-summary').innerHTML =
      metaParts.length > 0
        ? metaParts.join('')
        : '<span>未识别到特定客户或备注，将保持当前开单页客户信息。</span>';

    const listEl = $('ai-items-list');
    const items = res.items || [];
    if (items.length === 0) {
      listEl.innerHTML =
        '<div class="cart-empty"><p>图片中未识别到商品明细，请尝试拍摄更清晰的照片或在上方补充提示后重新识别。</p></div>';
    } else {
      listEl.innerHTML = items
        .map((it, idx) => {
          const priceTag =
            it.price_source === 'photo'
              ? '<span class="badge badge-blue">单据价</span>'
              : it.price_source === 'catalog'
                ? '<span class="badge badge-green">默认价</span>'
                : it.price_source === 'computed'
                  ? '<span class="badge badge-blue">反算单价</span>'
                  : '<span class="badge badge-danger">需补单价</span>';
          const rawDiff =
            it.raw_name && it.raw_name !== it.product_name
              ? `<span>原字：${escapeHtml(it.raw_name)}</span>`
              : '';
          return `
            <label class="ai-item-row">
              <input type="checkbox" data-ai-idx="${idx}" checked />
              <div class="ai-item-body">
                <div class="ai-item-head">
                  <span class="ai-item-title">
                    <span class="cart-item-code num">${escapeHtml(it.product_code || '临时')}</span>
                    ${escapeHtml(it.product_name)}
                  </span>
                  <span class="badge ${it.matched ? 'badge-green' : 'badge-amber'}">
                    ${it.matched ? '已匹配商品库' : '临时商品'}
                  </span>
                </div>
                <div class="ai-item-sub num">
                  <span>数量：<strong>${fmtQty(it.qty)}</strong></span>
                  <span>单价：<strong>¥${fmtMoney(it.unit_price)}</strong></span>
                  <span>金额：<strong>¥${fmtMoney(it.line_amount)}</strong></span>
                  ${priceTag}
                  ${rawDiff}
                  ${it.note ? `<span>(${escapeHtml(it.note)})</span>` : ''}
                </div>
              </div>
            </label>`;
        })
        .join('');
    }

    $('ai-result-panel').classList.remove('hidden');
  }

  async function runAiBillScan(dataUrl) {
    if (!dataUrl) return;
    state.ai.lastImageDataUrl = dataUrl;
    $('ai-preview-img').src = dataUrl;
    $('ai-preview-wrap').classList.remove('hidden');
    $('btn-ai-rescan').classList.remove('hidden');
    $('ai-error-box').classList.add('hidden');
    $('ai-result-panel').classList.add('hidden');
    $('ai-loading-box').classList.remove('hidden');

    try {
      const resp = await api.scanBill({
        image: dataUrl,
        hint: $('ai-scan-hint').value.trim(),
      });
      renderAiScanResult(resp.result || { items: [], warnings: [] });
      const cnt = (resp.result?.items || []).length;
      showToast(cnt > 0 ? `AI 已识别出 ${cnt} 项商品，请核对后填入` : '未识别到商品行');
    } catch (err) {
      $('ai-error-box').textContent = err.message || 'AI 识图失败';
      $('ai-error-box').classList.remove('hidden');
    } finally {
      $('ai-loading-box').classList.add('hidden');
    }
  }

  async function handleAiFileSelected(file) {
    if (!file) return;
    if (!file.type || !file.type.startsWith('image/')) {
      showToast('请选择图片文件');
      return;
    }
    try {
      const compressed = await compressImageFile(file);
      await runAiBillScan(compressed);
    } catch (err) {
      $('ai-error-box').textContent = err.message || '图片处理失败';
      $('ai-error-box').classList.remove('hidden');
    }
  }

  function applyAiScanResult(mode) {
    const res = state.ai.lastResult;
    if (!res) return;

    const checkedIndices = Array.from(
      document.querySelectorAll('#ai-items-list input[type="checkbox"][data-ai-idx]:checked')
    ).map((el) => Number(el.getAttribute('data-ai-idx')));

    const selectedItems = checkedIndices
      .map((i) => res.items[i])
      .filter(Boolean);

    if (selectedItems.length === 0) {
      showToast('请至少勾选一条要填入的商品');
      return;
    }

    // Apply customer when replacing or when currently set to default walk-in ("散客")
    if (res.customer_name && (mode === 'replace' || state.billing.customerName === '散客')) {
      const foundCust = res.customer_id
        ? state.customers.find((c) => c.id === res.customer_id)
        : null;
      if (foundCust) {
        selectBillingCustomer(foundCust);
      } else {
        state.billing.customerId = null;
        state.billing.customerName = res.customer_name;
        $('billing-customer-display').textContent = `${res.customer_name}（临时客户）`;
      }
    }

    if (res.delivery_method === '配送' || res.delivery_method === '自提') {
      state.billing.deliveryMethod = res.delivery_method;
      document.querySelectorAll('[data-delivery]').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-delivery') === res.delivery_method);
      });
    }

    if (mode === 'replace') {
      state.billing.cart = [];
      if (res.business_date) $('billing-date').value = res.business_date;
      $('billing-rounding').value = res.rounding_amount > 0 ? fmtMoney(res.rounding_amount) : '';
      if (res.remark) $('billing-remark').value = res.remark;
    } else if (res.remark && !$('billing-remark').value.trim()) {
      $('billing-remark').value = res.remark;
    }

    for (const it of selectedItems) {
      state.billing.cart.push({
        uid: cartUidSeq++,
        product_id: it.product_id || null,
        product_code: it.product_code || '',
        product_name: it.product_name,
        default_price: Number(it.default_price) || 0,
        qtyStr: fmtQty(it.qty),
        priceStr: fmtMoney(it.unit_price),
      });
    }

    renderCart();
    closeModal('modal-ai-scan');
    showToast(`已填入 ${selectedItems.length} 项商品，请核对数量与单价后开单`);
  }

  function doLogout() {
    if (confirm('确定退出当前登录账号吗？')) {
      api.setToken('');
      showLogin();
    }
  }

  // ===== Event Wiring =====
  function bindEvents() {
    api.setOnUnauthorized((msg) => {
      showLogin(msg);
    });

    // Login form
    $('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = $('login-username').value.trim();
      const pw = $('login-password').value;
      const btn = $('login-submit-btn');
      $('login-error').classList.add('hidden');
      btn.disabled = true;
      btn.textContent = '验证中...';
      try {
        const res = await api.login(username, pw);
        api.setLastUsername(res.user?.username || username);
        api.setToken(res.token);
        $('login-password').value = '';
        await bootstrapApp();
      } catch (err) {
        $('login-error').textContent = err.message || '登录失败';
        $('login-error').classList.remove('hidden');
      } finally {
        btn.disabled = false;
        btn.textContent = '立即登录';
      }
    });

    // Logout & Reset
    $('btn-logout').addEventListener('click', doLogout);
    $('btn-settings-logout').addEventListener('click', doLogout);

    $('btn-reset-order').addEventListener('click', () => {
      if (state.billing.cart.length === 0) return;
      if (confirm('确定清空当前开单商品明细吗？')) {
        resetBillingForm();
      }
    });

    // Bottom tab navigation
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchView(btn.getAttribute('data-tab'));
      });
    });

    // Modal close buttons & backdrop click
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.add('hidden');
      });
    });

    // Delivery method segmented toggle
    document.querySelectorAll('[data-delivery]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.getAttribute('data-delivery');
        state.billing.deliveryMethod = val;
        document.querySelectorAll('[data-delivery]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
      });
    });

    // Billing: Customer picker
    $('btn-open-customer-picker').addEventListener('click', openCustomerPicker);
    $('picker-customer-search').addEventListener('input', (e) => {
      renderCustomerPickerList(e.target.value);
    });
    $('btn-toggle-inline-customer').addEventListener('click', () => {
      const form = $('inline-customer-form');
      form.classList.toggle('hidden');
      if (!form.classList.contains('hidden')) {
        $('inline-cust-name').focus();
      }
    });
    $('inline-customer-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api.createCustomer({
          name: $('inline-cust-name').value.trim(),
          phone: $('inline-cust-phone').value.trim(),
          remark: $('inline-cust-remark').value.trim(),
        });
        await loadCustomers();
        selectBillingCustomer(res.item);
        closeModal('modal-customer-picker');
        showToast(`已新增并选中客户：${res.item.name}`);
      } catch (err) {
        showToast(err.message);
      }
    });
    $('picker-customer-list').addEventListener('click', (e) => {
      const row = e.target.closest('[data-pick-customer]');
      if (!row) return;
      const id = Number(row.getAttribute('data-pick-customer'));
      const found = state.customers.find((c) => c.id === id);
      if (found) {
        selectBillingCustomer(found);
        closeModal('modal-customer-picker');
      }
    });

    // Billing: Quick chips & Product picker
    $('quick-product-chips').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-quick-add]');
      if (!chip) return;
      const id = Number(chip.getAttribute('data-quick-add'));
      const prod = state.products.find((p) => p.id === id);
      if (prod) addProductToCart(prod);
    });

    $('btn-open-product-picker').addEventListener('click', openProductPicker);
    $('picker-product-search').addEventListener('input', (e) => {
      renderProductPickerList(e.target.value);
    });
    $('picker-product-list').addEventListener('click', (e) => {
      const row = e.target.closest('[data-pick-product]');
      if (!row) return;
      const id = Number(row.getAttribute('data-pick-product'));
      const prod = state.products.find((p) => p.id === id);
      if (prod) {
        addProductToCart(prod);
        renderProductPickerList($('picker-product-search').value);
      }
    });

    // Billing: Cart inline edits & delete
    $('cart-items-container').addEventListener('input', (e) => {
      const input = e.target.closest('.cart-input');
      if (!input) return;
      const uid = Number(input.getAttribute('data-uid'));
      const field = input.getAttribute('data-field');
      const item = state.billing.cart.find((c) => c.uid === uid);
      if (!item) return;

      const clean = sanitizeDecimalInput(input.value);
      if (input.value !== clean) input.value = clean;

      if (field === 'qty') {
        item.qtyStr = clean;
      } else if (field === 'price') {
        item.priceStr = clean;
      }

      const q = Number(item.qtyStr);
      const p = Number(item.priceStr);
      const lineAmt =
        Number.isFinite(q) && q > 0 && Number.isFinite(p) && p >= 0
          ? roundMoney(roundQty(q) * roundMoney(p))
          : 0;
      const amtEl = document.querySelector(`[data-line-amt="${uid}"]`);
      if (amtEl) amtEl.textContent = `¥${fmtMoney(lineAmt)}`;

      const tagEl = document.querySelector(`[data-edited-tag="${uid}"]`);
      if (tagEl) {
        const edited =
          Number.isFinite(p) && Math.abs(roundMoney(p) - roundMoney(item.default_price)) > 0.001;
        tagEl.classList.toggle('hidden', !edited);
      }
      updateSettlementDisplay();
    });

    $('cart-items-container').addEventListener('click', (e) => {
      const delBtn = e.target.closest('[data-remove-uid]');
      if (!delBtn) return;
      const uid = Number(delBtn.getAttribute('data-remove-uid'));
      state.billing.cart = state.billing.cart.filter((c) => c.uid !== uid);
      renderCart();
    });

    // Rounding input & quick cents-rounding button
    $('billing-rounding').addEventListener('input', (e) => {
      const clean = sanitizeDecimalInput(e.target.value);
      if (e.target.value !== clean) e.target.value = clean;
      updateSettlementDisplay();
    });

    $('btn-auto-round-cents').addEventListener('click', () => {
      const { preDiscount } = computeCartTotals();
      const frac = roundMoney(preDiscount - Math.floor(preDiscount));
      if (frac <= 0) {
        showToast('当前总金额已是整数元，无需抹角分');
        return;
      }
      $('billing-rounding').value = fmtMoney(frac);
      updateSettlementDisplay();
      showToast(`已抹去零头 ¥${fmtMoney(frac)}`);
    });

    // Submit order
    $('btn-submit-order').addEventListener('click', submitOrder);

    // Products page CRUD
    let prodSearchTimer = null;
    $('products-search').addEventListener('input', (e) => {
      clearTimeout(prodSearchTimer);
      prodSearchTimer = setTimeout(() => loadProducts(e.target.value.trim()), 180);
    });
    $('btn-add-product').addEventListener('click', () => openProductForm(null));
    $('products-list').addEventListener('click', async (e) => {
      const editBtn = e.target.closest('[data-edit-product]');
      if (editBtn) {
        const id = Number(editBtn.getAttribute('data-edit-product'));
        const prod = state.products.find((p) => p.id === id);
        if (prod) openProductForm(prod);
        return;
      }
      const delBtn = e.target.closest('[data-del-product]');
      if (delBtn) {
        const id = Number(delBtn.getAttribute('data-del-product'));
        const prod = state.products.find((p) => p.id === id);
        if (!confirm(`确定删除商品「${prod ? prod.name : id}」吗？`)) return;
        try {
          await api.deleteProduct(id);
          await loadProducts('');
          if ($('products-search').value.trim()) {
            await loadProducts($('products-search').value.trim());
          }
          showToast('商品已删除');
        } catch (err) {
          showToast(err.message);
        }
      }
    });
    $('product-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = $('prod-id').value;
      const payload = {
        code: $('prod-code').value.trim(),
        name: $('prod-name').value.trim(),
        default_price: Number(sanitizeDecimalInput($('prod-price').value) || 0),
      };
      try {
        if (id) {
          await api.updateProduct(id, payload);
          showToast('商品已更新');
        } else {
          await api.createProduct(payload);
          showToast('商品已新增');
        }
        closeModal('modal-product-form');
        await loadProducts('');
        if ($('products-search').value.trim()) {
          await loadProducts($('products-search').value.trim());
        }
      } catch (err) {
        showToast(err.message);
      }
    });

    // Customers page CRUD
    let custSearchTimer = null;
    $('customers-search').addEventListener('input', (e) => {
      clearTimeout(custSearchTimer);
      custSearchTimer = setTimeout(() => loadCustomers(e.target.value.trim()), 180);
    });
    $('btn-add-customer').addEventListener('click', () => openCustomerForm(null));
    $('customers-list').addEventListener('click', async (e) => {
      const editBtn = e.target.closest('[data-edit-customer]');
      if (editBtn) {
        const id = Number(editBtn.getAttribute('data-edit-customer'));
        const cust = state.customers.find((c) => c.id === id);
        if (cust) openCustomerForm(cust);
        return;
      }
      const delBtn = e.target.closest('[data-del-customer]');
      if (delBtn) {
        const id = Number(delBtn.getAttribute('data-del-customer'));
        const cust = state.customers.find((c) => c.id === id);
        if (!confirm(`确定删除客户「${cust ? cust.name : id}」吗？`)) return;
        try {
          await api.deleteCustomer(id);
          await loadCustomers('');
          if ($('customers-search').value.trim()) {
            await loadCustomers($('customers-search').value.trim());
          }
          showToast('客户已删除');
        } catch (err) {
          showToast(err.message);
        }
      }
    });
    $('customer-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = $('cust-id').value;
      const payload = {
        name: $('cust-name').value.trim(),
        phone: $('cust-phone').value.trim(),
        remark: $('cust-remark').value.trim(),
      };
      try {
        if (id) {
          await api.updateCustomer(id, payload);
          showToast('客户已更新');
        } else {
          await api.createCustomer(payload);
          showToast('客户已新增');
        }
        closeModal('modal-customer-form');
        await loadCustomers('');
        if ($('customers-search').value.trim()) {
          await loadCustomers($('customers-search').value.trim());
        }
      } catch (err) {
        showToast(err.message);
      }
    });

    // History search & click to open receipt
    let histSearchTimer = null;
    $('history-search').addEventListener('input', (e) => {
      clearTimeout(histSearchTimer);
      histSearchTimer = setTimeout(() => loadOrders(e.target.value.trim()), 200);
    });
    $('history-list').addEventListener('click', async (e) => {
      const card = e.target.closest('[data-open-order]');
      if (!card) return;
      const id = card.getAttribute('data-open-order');
      try {
        const res = await api.getOrder(id);
        openReceiptView(res.order, res.config || state.config);
      } catch (err) {
        showToast(err.message);
      }
    });

    // Settings: Self-service shop profile update
    $('profile-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api.updateProfile({
          companyName: $('profile-company').value.trim(),
          defaultWarehouse: $('profile-warehouse').value.trim(),
          defaultPaymentAccount: $('profile-account').value.trim(),
          defaultSalesperson: $('profile-salesperson').value.trim(),
          defaultMaker: $('profile-maker').value.trim(),
        });
        if (res.user) state.user = res.user;
        if (res.config) state.config = Object.assign({}, state.config, res.config);
        applyConfigDefaults();
        showToast('店铺与小票设置已保存');
      } catch (err) {
        showToast(err.message);
      }
    });

    // Settings: Self-service password change
    $('password-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const currentPassword = $('pw-current').value;
      const newPassword = $('pw-new').value;
      const confirmPw = $('pw-confirm').value;
      if (newPassword !== confirmPw) {
        showToast('两次输入的新密码不一致');
        return;
      }
      try {
        const res = await api.changePassword({ currentPassword, newPassword });
        if (res.token) api.setToken(res.token);
        $('password-form').reset();
        showToast('登录密码已修改成功');
      } catch (err) {
        showToast(err.message);
      }
    });

    // Admin: Multi-account management
    $('btn-open-create-user').addEventListener('click', () => {
      $('user-create-form').reset();
      $('new-user-warehouse').value = '默认仓库';
      $('new-user-salesperson').value = '老板';
      $('new-user-seed').checked = true;
      openModal('modal-user-create');
    });

    $('user-create-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const sp = $('new-user-salesperson').value.trim() || '老板';
      try {
        const res = await api.createUser({
          username: $('new-user-username').value.trim(),
          password: $('new-user-password').value,
          companyName: $('new-user-company').value.trim(),
          defaultWarehouse: $('new-user-warehouse').value.trim() || '默认仓库',
          defaultSalesperson: sp,
          defaultMaker: sp,
          seedDemo: $('new-user-seed').checked,
        });
        closeModal('modal-user-create');
        await loadAdminUsers();
        showToast(`已开通独立账号：${res.item.username}`);
      } catch (err) {
        showToast(err.message);
      }
    });

    $('admin-users-list').addEventListener('click', async (e) => {
      const editBtn = e.target.closest('[data-edit-user]');
      if (editBtn) {
        const id = Number(editBtn.getAttribute('data-edit-user'));
        const target = state.users.find((u) => u.id === id);
        if (target) openEditUserModal(target);
        return;
      }

      const toggleBtn = e.target.closest('[data-toggle-user]');
      if (toggleBtn) {
        const id = Number(toggleBtn.getAttribute('data-toggle-user'));
        const target = state.users.find((u) => u.id === id);
        if (!target) return;
        const nextActive = !target.active;
        const actionLabel = nextActive ? '恢复启用' : '停用';
        if (!confirm(`确定要${actionLabel}账号「${target.username}」吗？`)) return;
        try {
          await api.updateUser(id, { active: nextActive });
          await loadAdminUsers();
          showToast(`已${actionLabel}账号「${target.username}」`);
        } catch (err) {
          showToast(err.message);
        }
        return;
      }

      const delBtn = e.target.closest('[data-del-user]');
      if (delBtn) {
        const id = Number(delBtn.getAttribute('data-del-user'));
        const target = state.users.find((u) => u.id === id);
        if (!target) return;
        if (
          !confirm(
            `确定永久删除账号「${target.username}（${target.companyName}）」及其名下全部商品、客户和历史单据吗？此操作不可撤销！`
          )
        ) {
          return;
        }
        try {
          await api.deleteUser(id);
          await loadAdminUsers();
          showToast(`已删除账号「${target.username}」`);
        } catch (err) {
          showToast(err.message);
        }
      }
    });

    $('user-edit-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = Number($('edit-user-id').value);
      const payload = {
        companyName: $('edit-user-company').value.trim(),
      };
      const newPw = $('edit-user-password').value;
      if (newPw) payload.password = newPw;
      try {
        await api.updateUser(id, payload);
        closeModal('modal-user-edit');
        await loadAdminUsers();
        if (state.user && id === state.user.id) {
          state.config.companyName = payload.companyName;
          applyConfigDefaults();
        }
        showToast(newPw ? '账号信息已保存，密码已重置' : '账号信息已保存');
      } catch (err) {
        showToast(err.message);
      }
    });

    // Receipt / A4 Invoice actions
    $('btn-toggle-a4-zoom').addEventListener('click', () => {
      state.a4NativeZoom = !state.a4NativeZoom;
      fitA4Preview();
    });
    window.addEventListener('resize', () => {
      if (state.activeTab === 'receipt') fitA4Preview();
    });
    $('btn-generate-receipt-img').addEventListener('click', generateReceiptImage);
    $('btn-download-receipt-img').addEventListener('click', downloadReceiptImage);
    $('btn-share-receipt-img').addEventListener('click', shareReceiptImage);
    $('btn-print-receipt').addEventListener('click', () => {
      const printTimeEl = $('rcpt-print-time');
      if (printTimeEl) printTimeEl.textContent = getNowLocalDateTime();
      window.print();
    });
    $('btn-receipt-new-order').addEventListener('click', () => switchView('billing'));
    $('btn-receipt-back-history').addEventListener('click', () => switchView('history'));
    $('btn-receipt-delete').addEventListener('click', async () => {
      if (!state.currentReceipt) return;
      if (!confirm(`确定作废并永久删除单据「${state.currentReceipt.order_no}」吗？`)) {
        return;
      }
      try {
        await api.deleteOrder(state.currentReceipt.id);
        state.currentReceipt = null;
        showToast('单据已删除');
        switchView('history');
      } catch (err) {
        showToast(err.message);
      }
    });

    // AI Photo Bill Scan events
    $('btn-open-ai-scan').addEventListener('click', openAiScanModal);
    $('btn-goto-ai-settings').addEventListener('click', () => {
      closeModal('modal-ai-scan');
      switchView('settings');
      setTimeout(() => {
        const sec = $('admin-ai-section');
        if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    });
    $('btn-ai-take-photo').addEventListener('click', () => {
      $('ai-camera-input').value = '';
      $('ai-camera-input').click();
    });
    $('btn-ai-pick-gallery').addEventListener('click', () => {
      $('ai-gallery-input').value = '';
      $('ai-gallery-input').click();
    });
    $('ai-camera-input').addEventListener('change', (e) => {
      handleAiFileSelected(e.target.files && e.target.files[0]);
    });
    $('ai-gallery-input').addEventListener('change', (e) => {
      handleAiFileSelected(e.target.files && e.target.files[0]);
    });
    $('btn-ai-rescan').addEventListener('click', () => {
      if (state.ai.lastImageDataUrl) {
        runAiBillScan(state.ai.lastImageDataUrl);
      }
    });
    $('btn-ai-apply-replace').addEventListener('click', () => applyAiScanResult('replace'));
    $('btn-ai-apply-append').addEventListener('click', () => applyAiScanResult('append'));

    // Support Ctrl+V pasting screenshots directly into the AI Scan modal on desktop
    window.addEventListener('paste', (e) => {
      const modal = $('modal-ai-scan');
      if (!modal || modal.classList.contains('hidden')) return;
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (const item of items) {
        if (item.type && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            handleAiFileSelected(file);
            break;
          }
        }
      }
    });

    // Admin AI config form & presets
    $('ai-provider').addEventListener('change', (e) => {
      const p = e.target.value === 'openai' ? 'openai' : 'gemini';
      renderAiModelPresets(p);
      if (p === 'gemini') {
        $('ai-model').value = 'gemini-helium';
        $('ai-base-url').value = '';
      } else if (!$('ai-base-url').value.trim()) {
        $('ai-model').value = 'qwen-vl-max';
        $('ai-base-url').value = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
      }
    });

    $('ai-model-presets').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-ai-preset]');
      if (!chip) return;
      const [prov, idxStr] = chip.getAttribute('data-ai-preset').split(':');
      const preset = (AI_MODEL_PRESETS[prov] || [])[Number(idxStr)];
      if (!preset) return;
      $('ai-model').value = preset.model;
      $('ai-base-url').value = preset.baseUrl;
      showToast(`已填入预设：${preset.model}`);
    });

    $('ai-config-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        provider: $('ai-provider').value,
        model: $('ai-model').value.trim(),
        baseUrl: $('ai-base-url').value.trim(),
      };
      const rawKey = $('ai-api-key').value.trim();
      if (rawKey) payload.apiKey = rawKey;

      try {
        const saved = await api.updateAiConfig(payload);
        state.ai.enabled = Boolean(saved.hasApiKey);
        state.ai.provider = saved.provider;
        state.ai.model = saved.model;
        applyAiConfigToForm(saved);
        showToast('AI 拍照识单设置已保存');
      } catch (err) {
        showToast(err.message);
      }
    });

    $('btn-test-ai-config').addEventListener('click', async () => {
      const btn = $('btn-test-ai-config');
      const oldText = btn.textContent;
      btn.disabled = true;
      btn.textContent = '测试中...';
      try {
        const res = await api.testAiConfig();
        showToast(`连通成功！(${res.model} -> ${res.reply})`, 3200);
      } catch (err) {
        showToast(err.message, 3800);
      } finally {
        btn.disabled = false;
        btn.textContent = oldText;
      }
    });
  }

  // Register PWA Service Worker
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // ignore SW registration failure on insecure origins
      });
    });
  }

  bindEvents();
  if (api.getToken()) {
    bootstrapApp();
  } else {
    showLogin();
  }
})();
