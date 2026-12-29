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
      $('settings-username-display').textContent = `登录账号：${state.user.username}`;
      $('settings-role-pill').textContent =
        state.user.role === 'admin' ? '超级管理员' : '独立商户';
      $('admin-users-section').classList.toggle('hidden', state.user.role !== 'admin');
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
      await Promise.all([loadProducts(), loadCustomers()]);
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
    receipt: '热敏小票预览',
  };

  function switchView(viewName) {
    state.activeTab = viewName;
    const views = ['billing', 'products', 'customers', 'history', 'settings', 'receipt'];
    for (const v of views) {
      $(`view-${v}`).classList.toggle('hidden', v !== viewName);
    }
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
      }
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
                <span class="cart-item-code num">${escapeHtml(item.product_code)}</span>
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

  // ===== Thermal Receipt Preview & QR & Image Export =====
  function drawQrToCanvas(canvas, text, size = 128) {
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

  function openReceiptView(order, config = state.config) {
    state.currentReceipt = order;
    const companyName = (config && config.companyName) || state.config.companyName || '批发部';
    const printTime = getNowLocalDateTime();
    const items = order.items || [];

    const rowsHtml = items
      .map((it) => {
        const label = it.product_code
          ? `${it.product_code}/${it.product_name}`
          : it.product_name;
        return `
          <tr>
            <td class="col-name">${escapeHtml(label)}</td>
            <td class="col-num">${fmtQty(it.qty)}</td>
            <td class="col-num">${fmtMoney(it.unit_price)}</td>
            <td class="col-num">${fmtMoney(it.amount)}</td>
          </tr>`;
      })
      .join('');

    $('receipt-paper').innerHTML = `
      <div class="rcpt-header">
        <div class="rcpt-company">${escapeHtml(companyName)}</div>
        <div class="rcpt-subtitle">销售单</div>
      </div>

      <div class="rcpt-dash"></div>

      <div class="rcpt-meta">
        <div>客户：<strong>${escapeHtml(order.customer_name)}</strong></div>
        <div class="rcpt-meta-row">
          <span>仓库：${escapeHtml(order.warehouse)}</span>
          <span>业务日期：${escapeHtml(order.business_date)}</span>
        </div>
        <div class="rcpt-meta-row">
          <span>销售员：${escapeHtml(order.salesperson)}</span>
          <span>制单人：${escapeHtml(order.maker)}</span>
        </div>
        <div class="num">单号：${escapeHtml(order.order_no)}</div>
      </div>

      <div class="rcpt-dash"></div>

      <table class="rcpt-table">
        <thead>
          <tr>
            <th>编号/名称</th>
            <th class="col-num">数量</th>
            <th class="col-num">单价</th>
            <th class="col-num">金额</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>

      <div class="rcpt-dash"></div>

      <div class="rcpt-summary-line num">
        <span>合计数量：${fmtQty(order.total_qty)}（${items.length}项）</span>
        <span>折前金额：¥${fmtMoney(order.pre_discount_amount)}</span>
      </div>
      <div class="rcpt-summary-line num">
        <span>总金额</span>
        <strong>¥${fmtMoney(order.pre_discount_amount)}</strong>
      </div>

      <div class="rcpt-double-dash"></div>

      <div class="rcpt-actual-line num">
        <span>实收金额</span>
        <span>¥${fmtMoney(order.actual_amount)}</span>
      </div>
      <div class="rcpt-summary-line num">
        <span>抹零金额</span>
        <span>-¥${fmtMoney(order.rounding_amount)}</span>
      </div>
      <div class="rcpt-summary-line">
        <span>发货方式</span>
        <strong>${escapeHtml(order.delivery_method)}</strong>
      </div>
      <div class="rcpt-summary-line">
        <span>收款信息</span>
        <strong>${escapeHtml(order.payment_account)}（¥${fmtMoney(order.actual_amount)}）</strong>
      </div>
      ${
        order.remark
          ? `<div class="rcpt-summary-line"><span>备注</span><span>${escapeHtml(order.remark)}</span></div>`
          : ''
      }

      <div class="rcpt-dash"></div>

      <div class="rcpt-footer-meta num">
        <div>制单时间：${escapeHtml(order.created_at || '')}</div>
        <div>打印时间：<span id="rcpt-print-time">${escapeHtml(printTime)}</span></div>
      </div>

      <div class="rcpt-qr-wrap">
        <canvas id="rcpt-qr-canvas" class="rcpt-qr-canvas"></canvas>
        <div class="rcpt-qr-caption num">单据码：${escapeHtml(order.order_no)}</div>
      </div>

      <div class="rcpt-thanks">谢谢惠顾，请当面核对货品与金额</div>
    `;

    const qrCanvas = $('rcpt-qr-canvas');
    const qrPayload = `ORDER:${order.order_no}|DATE:${order.business_date}|AMT:${fmtMoney(order.actual_amount)}`;
    drawQrToCanvas(qrCanvas, qrPayload, 126);

    switchView('receipt');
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

    try {
      const printTimeEl = $('rcpt-print-time');
      if (printTimeEl) printTimeEl.textContent = getNowLocalDateTime();

      const paper = $('receipt-paper');
      const canvas = await window.html2canvas(paper, {
        scale: 2.5,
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
      btn.disabled = false;
      btn.textContent = originalText;
    }
  }

  function downloadReceiptImage() {
    if (!state.lastGeneratedImgDataUrl || !state.currentReceipt) return;
    const link = document.createElement('a');
    link.href = state.lastGeneratedImgDataUrl;
    link.download = `${state.currentReceipt.order_no}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    showToast('小票图片已开始下载');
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

    // Receipt actions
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
