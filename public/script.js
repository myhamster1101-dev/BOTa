let currentUser = null;
let currentGuildId = '';
let guildDataCache = null;
let currentAiDraft = null;

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 3200);
}

function switchView(viewName) {
  document.querySelectorAll('.app-view').forEach((el) => el.classList.remove('active'));
  const target = document.getElementById(`view-${viewName}`);
  if (target) target.classList.add('active');

  document.querySelectorAll('#mainTopNav .nav-link').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });

  if (viewName === 'servers') loadUserGuilds();
  if (viewName === 'shop') initSession(false);
  if (viewName === 'owner') loadOwnerOverview();
}

function switchDashTab(tabName, btnEl) {
  document.querySelectorAll('.dash-subtab').forEach((el) => (el.style.display = 'none'));
  document.getElementById(`dash-${tabName}`).style.display = 'block';
  btnEl.parentElement.querySelectorAll('.pill').forEach((p) => p.classList.remove('active'));
  btnEl.classList.add('active');
}

// ==================== Session Init ====================
async function initSession(redirectAfterLogin = false) {
  const res = await fetch('/api/me');
  const data = await res.json();

  document.getElementById('statGuilds').textContent = data.botStats?.guilds ?? 0;
  document.getElementById('statUsers').textContent = data.botStats?.users ?? 0;
  document.getElementById('statPing').textContent = `${data.botStats?.ping ?? 24} ms`;
  document.getElementById('landingInviteBtn').href = data.inviteUrl;
  document.getElementById('pickerInviteBtn').href = data.inviteUrl;

  if (data.loggedIn && data.user) {
    currentUser = data.user;
    document.getElementById('mainTopNav').style.display = 'flex';
    document.getElementById('mobileBottomNav').style.display = 'grid';
    document.getElementById('aiBuilderSection').style.display = 'block';

    const hasCreatorium = Boolean(currentUser.hasCreatorium || currentUser.isOwner);
    document.getElementById('aiLockedOverlay').style.display = hasCreatorium ? 'none' : 'flex';
    document.getElementById('aiUnlockedContent').style.display = hasCreatorium ? 'block' : 'none';
    document.getElementById('creatoriumStatusBadge').textContent = hasCreatorium
      ? '✅ ปลดล็อค CREATORIUM แล้ว'
      : '🔒 ยังไม่ปลดล็อค (ซื้อในร้านค้า)';

    const buyBtn = document.getElementById('buyCreatoriumBtn');
    const badge = document.getElementById('activeDiscountBadge');
    if (hasCreatorium) {
      if (buyBtn) {
        buyBtn.textContent = '✅ คุณเป็นเจ้าของ CREATORIUM แล้ว';
        buyBtn.disabled = true;
      }
      if (badge) badge.style.display = 'none';
    } else if (currentUser.activeDiscount) {
      const discountedPrice = Math.max(0, 199 - Number(currentUser.activeDiscount.amount));
      if (buyBtn) {
        buyBtn.textContent = `🛒 สั่งซื้อ CREATORIUM (${discountedPrice} เหรียญ — ลดจาก 199)`;
      }
      if (badge) {
        badge.style.display = 'block';
        badge.textContent = `🎟️ คุณมีสิทธิ์ส่วนลดจากโค้ด ${currentUser.activeDiscount.code} (-${currentUser.activeDiscount.amount} เหรียญ) พร้อมใช้งานในหน้าร้านค้า`;
      }
    }

    document.querySelectorAll('.owner-only-el').forEach((el) => {
      el.style.display = currentUser.isOwner ? 'inline-block' : 'none';
    });

    document.getElementById('shopCoinBalance').textContent = currentUser.coins || 0;

    document.getElementById('userHeaderArea').innerHTML = `
      <span class="coin-pill">🪙 ${currentUser.coins || 0}</span>
      <span style="font-size:0.82rem;font-weight:600;">${currentUser.username}</span>
      <a href="/logout" class="btn-outline-sm">ออก</a>
    `;

    if (redirectAfterLogin || document.getElementById('view-landing').classList.contains('active')) {
      switchView('servers');
    }
  } else {
    currentUser = null;
    document.getElementById('aiBuilderSection').style.display = 'none';
  }
}

async function refreshMyBalance() {
  await initSession(false);
  showToast('🔄 อัปเดตยอดเหรียญล่าสุดเรียบร้อยแล้ว');
}

document.querySelectorAll('#mainTopNav .nav-link').forEach((btn) => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});

// ==================== Servers & Dashboard ====================
async function loadUserGuilds() {
  const res = await fetch('/api/guilds');
  if (!res.ok) return;
  const data = await res.json();
  const grid = document.getElementById('serverCardsGrid');
  const select = document.getElementById('serverSelect');

  if (!data.guilds || data.guilds.length === 0) {
    grid.innerHTML = '<div class="card">ไม่พบเซิร์ฟเวอร์ที่คุณเป็นแอดมิน</div>';
    return;
  }

  grid.innerHTML = data.guilds
    .map(
      (g) => `
      <div class="srv-card">
        <div class="srv-left">
          ${
            g.icon
              ? `<img src="${g.icon}" class="srv-avatar" alt="" />`
              : `<div class="srv-avatar">${g.name.charAt(0)}</div>`
          }
          <div>
            <div style="font-weight:600;">${g.name}</div>
            <div class="meta-sub">${g.hasBot ? '🟢 บอทพร้อมใช้งาน' : '⚪ ยังไม่ได้เชิญบอท'}</div>
          </div>
        </div>
        ${
          g.hasBot
            ? `<button class="btn-white-sm" onclick="openGuildDashboard('${g.id}')">จัดการบอท</button>`
            : `<a href="${document.getElementById('pickerInviteBtn').href}" target="_blank" class="btn-outline-sm">+ เชิญบอท</a>`
        }
      </div>
    `
    )
    .join('');

  const activeGuilds = data.guilds.filter((g) => g.hasBot);
  select.innerHTML = activeGuilds
    .map((g) => `<option value="${g.id}">${g.name}</option>`)
    .join('');
}

async function openGuildDashboard(guildId) {
  currentGuildId = guildId;
  document.getElementById('serverSelect').value = guildId;
  switchView('dashboard');
  await loadGuildData(guildId);
}

document.getElementById('serverSelect').addEventListener('change', (e) => {
  currentGuildId = e.target.value;
  loadGuildData(currentGuildId);
});

async function loadGuildData(guildId) {
  if (!guildId) return;
  const res = await fetch(`/api/guilds/${guildId}/data`);
  if (!res.ok) return;
  const data = await res.json();
  guildDataCache = data;

  document.getElementById('dStatMembers').textContent = data.guild.memberCount;
  document.getElementById('dStatChannels').textContent = data.guild.channelCount;
  document.getElementById('dStatRoles').textContent = data.guild.roleCount;
  document.getElementById('dStatPing').textContent = `${data.guild.ping} ms`;
  document.getElementById('pingPill').textContent = `${data.guild.ping}ms`;
  document.getElementById('masterPowerSwitch').checked = !data.guild.paused;

  const chOpts = data.channels.map((c) => `<option value="${c.id}">#${c.name}</option>`).join('');
  const roleOpts =
    '<option value="">-- ไม่ระบุยศ --</option>' +
    data.roles.map((r) => `<option value="${r.id}">@${r.name}</option>`).join('');
  const memOpts = data.members
    .map((m) => `<option value="${m.id}">${m.displayName} (@${m.username})</option>`)
    .join('');

  document.getElementById('announceChannelSelect').innerHTML = chOpts;
  document.getElementById('aiEditGrantRole').innerHTML = roleOpts;
  document.getElementById('roleTargetMember').innerHTML = memOpts;
  document.getElementById('roleTargetRole').innerHTML = data.roles
    .map((r) => `<option value="${r.id}">@${r.name}</option>`)
    .join('');

  document.getElementById('activityList').innerHTML =
    (data.logs || [])
      .map((l) => `<li><span class="time">[${l.time}]</span> • ${l.text}</li>`)
      .join('') || '<li>ยังไม่มีประวัติการทำงาน</li>';

  renderAiSavedCommands(data.customCommands || []);
}

// ==================== AI Command Engine ====================
async function generateAiCommand() {
  const prompt = document.getElementById('aiCmdPrompt').value.trim();
  if (!prompt) return showToast('กรุณาพิมพ์รายละเอียดคำสั่งที่ต้องการ');

  const btn = document.getElementById('btnGenerateAi');
  btn.disabled = true;
  btn.textContent = '⏳ กำลังเขียนโค้ด...';

  try {
    const res = await fetch(`/api/guilds/${currentGuildId}/ai-commands/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt }),
    });
    const data = await res.json();
    if (!res.ok) return showToast(data.error || 'สร้างคำสั่งไม่สำเร็จ');

    currentAiDraft = data.draft;
    document.getElementById('aiEditTrigger').value = currentAiDraft.trigger || '';
    document.getElementById('aiEditReplyType').value = currentAiDraft.replyType || 'embed';
    document.getElementById('aiEditEmbedTitle').value = currentAiDraft.embed?.title || '';
    document.getElementById('aiEditContent').value =
      currentAiDraft.embed?.description || currentAiDraft.content || '';
    document.getElementById('aiEditExecutionCode').value = currentAiDraft.executionCode || '';
    document.getElementById('aiPreviewBox').style.display = 'block';
  } finally {
    btn.disabled = false;
    btn.textContent = '✨ สร้างคำสั่ง';
  }
}

async function saveAiCommand() {
  const trigger = document.getElementById('aiEditTrigger').value.trim();
  const replyType = document.getElementById('aiEditReplyType').value;
  const title = document.getElementById('aiEditEmbedTitle').value.trim();
  const content = document.getElementById('aiEditContent').value.trim();
  const executionCode = document.getElementById('aiEditExecutionCode').value;
  const grantRoleId = document.getElementById('aiEditGrantRole').value;
  const adminOnly = document.getElementById('aiEditAdminOnly').checked;
  const deleteUserMessage = document.getElementById('aiEditDeleteMsg').checked;

  const res = await fetch(`/api/guilds/${currentGuildId}/custom-commands`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      trigger,
      description: currentAiDraft?.description || `คำสั่ง ${trigger}`,
      replyType,
      content,
      embed: { title: title || trigger, description: content, color: '#ffffff' },
      slashOptions: currentAiDraft?.slashOptions || [],
      executionCode,
      grantRoleId,
      adminOnly,
      deleteUserMessage,
    }),
  });
  const data = await res.json();
  if (res.ok) {
    document.getElementById('aiPreviewBox').style.display = 'none';
    document.getElementById('aiCmdPrompt').value = '';
    renderAiSavedCommands(data.commands || []);
    showToast(data.message);
  } else {
    showToast(data.error || 'บันทึกคำสั่งไม่สำเร็จ');
  }
}

function renderAiSavedCommands(list) {
  const box = document.getElementById('aiSavedCommandsList');
  if (!list.length) {
    box.innerHTML = '';
    return;
  }
  box.innerHTML = list
    .map(
      (c) => `
      <div class="ai-saved-item">
        <div>
          <strong>${c.trigger}</strong>
          <span class="meta-sub"> — ${c.approved ? '🟢 เปิดใช้งานแล้ว' : '⏳ รอเจ้าของเว็บอนุมัติ'}</span>
        </div>
        <button class="btn-outline-sm" onclick="deleteAiCommand('${c.id}')">ลบ</button>
      </div>
    `
    )
    .join('');
}

async function deleteAiCommand(cmdId) {
  const res = await fetch(`/api/guilds/${currentGuildId}/custom-commands/${cmdId}`, {
    method: 'DELETE',
  });
  const data = await res.json();
  if (res.ok) {
    renderAiSavedCommands(data.commands || []);
    showToast('ลบคำสั่งเรียบร้อย');
  }
}

// ==================== Bot Controls & Modals ====================
async function toggleBotPower(isOn) {
  await sendBotControl(isOn ? 'resume' : 'pause');
}

async function sendBotControl(action) {
  const res = await fetch(`/api/guilds/${currentGuildId}/control`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action }),
  });
  if (res.ok) showToast(`สั่งงาน ${action.toUpperCase()} สำเร็จ!`);
}

async function sendQuickAnnounce() {
  const channelId = document.getElementById('announceChannelSelect').value;
  const message = document.getElementById('announceInput').value.trim();
  if (!message) return showToast('กรุณาพิมพ์ข้อความประกาศ');

  const res = await fetch(`/api/guilds/${currentGuildId}/announce`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ channelId, message }),
  });
  const data = await res.json();
  showToast(data.message || data.error);
  if (res.ok) document.getElementById('announceInput').value = '';
}

async function createGuildRole() {
  const name = document.getElementById('newRoleName').value.trim();
  const color = document.getElementById('newRoleColor').value;
  const res = await fetch(`/api/guilds/${currentGuildId}/roles/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, color }),
  });
  const data = await res.json();
  showToast(data.message || data.error);
  if (res.ok) loadGuildData(currentGuildId);
}

async function memberRoleAction(action) {
  const memberId = document.getElementById('roleTargetMember').value;
  const roleId = document.getElementById('roleTargetRole').value;
  const res = await fetch(`/api/guilds/${currentGuildId}/roles/member-action`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ memberId, roleId, action }),
  });
  const data = await res.json();
  showToast(data.message || data.error);
}

function openCmdModal(cmdName) {
  if (!guildDataCache) return;
  const chOpts = guildDataCache.channels.map((c) => `<option value="${c.id}">#${c.name}</option>`).join('');
  const roleOpts = guildDataCache.roles.map((r) => `<option value="${r.id}">@${r.name}</option>`).join('');
  const memOpts = guildDataCache.members
    .map((m) => `<option value="${m.id}">${m.displayName} (@${m.username})</option>`)
    .join('');

  const form = document.getElementById('modalForm');
  form.dataset.cmdName = cmdName;
  document.getElementById('modalCmdTitle').textContent = `/${cmdName}`;

  if (cmdName === 'manage-user') {
    form.innerHTML = `
      <div class="form-group"><label class="form-label">เลือกสมาชิก</label><select name="memberId" class="channel-select">${memOpts}</select></div>
      <div class="form-group" style="margin-top:8px;"><label class="form-label">การดำเนินการ</label>
        <select name="subAction" class="channel-select">
          <option value="add_role">มอบยศ</option>
          <option value="remove_role">ถอดยศ</option>
          <option value="timeout">Timeout 10 นาที</option>
          <option value="kick">เตะออกจากเซิร์ฟเวอร์</option>
          <option value="ban">แบนสมาชิก</option>
          <option value="dm">ส่งข้อความเตือน DM</option>
        </select>
      </div>
      <div class="form-group" style="margin-top:8px;"><label class="form-label">เลือกยศ (กรณีมอบ/ถอดยศ)</label><select name="roleId" class="channel-select">${roleOpts}</select></div>
      <div class="form-group" style="margin-top:8px;"><label class="form-label">เหตุผล / ข้อความ</label><input type="text" name="reason" class="text-input" /></div>
      <button type="submit" class="btn-primary full-width">ดำเนินการทันที</button>
    `;
  } else if (cmdName === 'setup_buttons') {
    form.innerHTML = `
      <div class="form-group"><label class="form-label">เลือกห้องแชท</label><select name="channelId" class="channel-select">${chOpts}</select></div>
      <div class="form-group" style="margin-top:8px;"><label class="form-label">เลือกยศที่จะได้รับ</label><select name="roleId" class="channel-select">${roleOpts}</select></div>
      <div class="form-group" style="margin-top:8px;"><label class="form-label">ข้อความบนปุ่ม</label><input type="text" name="buttonLabel" class="text-input" value="กดเพื่อรับยศ" /></div>
      <button type="submit" class="btn-primary full-width">ส่งปุ่มรับยศ</button>
    `;
  } else if (cmdName === 'setup_dropdown') {
    form.innerHTML = `
      <div class="form-group"><label class="form-label">เลือกห้องแชท</label><select name="channelId" class="channel-select">${chOpts}</select></div>
      <div class="form-group" style="margin-top:8px;"><label class="form-label">เลือกยศ (กด Ctrl เพื่อเลือกหลายยศ)</label><select name="roleIds" multiple class="channel-select" style="height:110px;">${roleOpts}</select></div>
      <button type="submit" class="btn-primary full-width">ส่งเมนู Dropdown</button>
    `;
  } else if (cmdName === 'setup-boost') {
    form.innerHTML = `
      <div class="form-group"><label class="form-label">ห้องแจ้งเตือน Boost</label><select name="channelId" class="channel-select">${chOpts}</select></div>
      <div class="form-group" style="margin-top:8px;"><label class="form-label">ข้อความขอบคุณ ({user} และ {server})</label><input type="text" name="message" class="text-input" value="🚀 ขอบคุณ {user} ที่ช่วย Boost {server}!" /></div>
      <button type="submit" class="btn-primary full-width">บันทึกการตั้งค่า</button>
    `;
  } else {
    form.innerHTML = `
      <div class="form-group"><label class="form-label">เลือกห้องแชทปลายทาง</label><select name="channelId" class="channel-select">${chOpts}</select></div>
      <button type="submit" class="btn-primary full-width">ส่งคำสั่งลงห้องแชท</button>
    `;
  }

  document.getElementById('cmdModal').classList.add('open');
}

function closeCmdModal() {
  document.getElementById('cmdModal').classList.remove('open');
}

document.getElementById('modalForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const cmdName = e.target.dataset.cmdName;
  const fd = new FormData(e.target);
  const body = Object.fromEntries(fd.entries());
  if (fd.getAll('roleIds').length > 0) body.roleIds = fd.getAll('roleIds');

  const res = await fetch(`/api/guilds/${currentGuildId}/commands/${cmdName}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  showToast(data.message || data.error);
  if (res.ok) closeCmdModal();
});

// ==================== Shop ====================
async function buyCreatorium() {
  const res = await fetch('/api/shop/buy-creatorium', {
    method: 'POST',
    credentials: 'same-origin',
  });
  const data = await res.json();
  showToast(data.message || data.error);
  if (res.ok) await initSession(false);
}

// ==================== Owner Backoffice (เฉพาะ p.hxmster) ====================
async function loadOwnerOverview() {
  const res = await fetch('/api/owner/overview');
  if (!res.ok) return;
  const data = await res.json();

  if (data.botState) {
    const powerSwitch = document.getElementById('ownerBotPowerSwitch');
    const powerBadge = document.getElementById('ownerBotPowerBadge');
    const statusSel = document.getElementById('ownerBotStatusSelect');
    const actType = document.getElementById('ownerBotActivityType');
    const actText = document.getElementById('ownerBotActivityText');

    if (powerSwitch) powerSwitch.checked = data.botState.isOnline;
    if (powerBadge) {
      powerBadge.textContent = data.botState.isOnline
        ? '🟢 บอทกำลังออนไลน์ (พร้อมให้บริการ)'
        : '🔴 บอทถูกปิดใช้งานชั่วคราว (Offline)';
      powerBadge.style.color = data.botState.isOnline ? '#22c55e' : '#ef4444';
    }
    if (statusSel) statusSel.value = data.botState.status || 'online';
    if (actType) actType.value = data.botState.activityType || 'Custom';
    if (actText) actText.value = data.botState.activityText || '';
  }

  document.getElementById('ownerPendingCmdsList').innerHTML =
    data.pendingCommands
      .map(
        (c) => `
      <div class="owner-row">
        <div><strong>${c.trigger}</strong> (${c.guildName}) โดย ${c.createdBy}</div>
        <div style="display:flex;gap:6px;">
          <button class="btn-white-sm" onclick="ownerDecideCmd('${c.guildId}','${c.id}',true)">✅ อนุมัติ</button>
          <button class="btn-outline-sm" onclick="ownerDecideCmd('${c.guildId}','${c.id}',false)">❌ ปฏิเสธ</button>
        </div>
      </div>
    `
      )
      .join('') || '<div class="meta-sub">ไม่มีคำสั่งรออนุมัติ</div>';

  document.getElementById('ownerTopupsList').innerHTML =
    data.topups
      .slice(0, 15)
      .map(
        (t) => `
      <div class="owner-row">
        <div>
          <strong>${t.username}</strong> — ${t.method} (${t.amount} บาท) [${t.status}]
          ${t.slipUrl ? `<br><a href="${t.slipUrl}" target="_blank" style="color:#60a5fa;font-size:12px;">🖼️ ดูรูปสลิปโอนเงิน</a>` : ''}
        </div>
        ${
          t.status === 'pending'
            ? `<div style="display:flex;gap:6px;">
                <button class="btn-white-sm" onclick="ownerDecideTopup('${t.id}',true)">✅ ยืนยัน</button>
                <button class="btn-outline-sm" onclick="ownerDecideTopup('${t.id}',false)">❌ ปฏิเสธ</button>
              </div>`
            : ''
        }
      </div>
    `
      )
      .join('') || '<div class="meta-sub">ไม่มีรายการแจ้งโอน</div>';

  document.getElementById('ownerUsersList').innerHTML = data.users
    .map(
      (u) => `
      <div class="owner-row">
        <div>
          <strong>${u.username}</strong> (ID: ${u.discordId || '-'}) — 🪙 ${u.coins} เหรียญ | CREATORIUM: ${
        u.hasCreatorium ? '✅' : '🔒'
      }
        </div>
        <div style="display:flex;gap:6px;">
          <button class="btn-outline-sm" onclick="ownerAddCoins('${u.id}', ${u.coins})">+199 เหรียญ</button>
          <button class="btn-white-sm" onclick="ownerToggleCreatorium('${u.id}', ${!u.hasCreatorium})">${
        u.hasCreatorium ? 'ล็อคสิทธิ์' : 'ปลดล็อค CREATORIUM'
      }</button>
        </div>
      </div>
    `
    )
    .join('');

  loadOwnerCodes();
}

async function toggleOwnerBotPower(isOnline) {
  const res = await fetch('/api/owner/bot-presence', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ isOnline }),
  });
  const data = await res.json();
  showToast(data.message || data.error);
  loadOwnerOverview();
}

async function saveOwnerBotPresence() {
  const status = document.getElementById('ownerBotStatusSelect').value;
  const activityType = document.getElementById('ownerBotActivityType').value;
  const activityText = document.getElementById('ownerBotActivityText').value.trim();

  const res = await fetch('/api/owner/bot-presence', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status, activityType, activityText }),
  });
  const data = await res.json();
  showToast(data.message || data.error);
  loadOwnerOverview();
}

async function ownerDecideCmd(guildId, cmdId, approve) {
  const res = await fetch(`/api/owner/commands/${guildId}/${cmdId}/decision`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ approve }),
  });
  const data = await res.json();
  showToast(data.message || data.error);
  loadOwnerOverview();
}

async function ownerDecideTopup(topupId, approve) {
  const res = await fetch(`/api/owner/topups/${topupId}/decision`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ approve }),
  });
  const data = await res.json();
  showToast(data.message || data.error);
  loadOwnerOverview();
}

async function ownerAddCoins(userId, currentCoins) {
  const res = await fetch(`/api/owner/users/${userId}/update`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ coins: currentCoins + 199 }),
  });
  const data = await res.json();
  showToast(data.message || data.error);
  loadOwnerOverview();
}

async function ownerToggleCreatorium(userId, hasCreatorium) {
  const res = await fetch(`/api/owner/users/${userId}/update`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hasCreatorium }),
  });
  const data = await res.json();
  showToast(data.message || data.error);
  loadOwnerOverview();
}

// ==================== Boot ====================
window.addEventListener('DOMContentLoaded', async () => {
  await initSession(false);
});

async function loadOwnerCodes() {
  const container = document.getElementById('ownerCodesList');
  if (!container) return;

  const res = await fetch('/api/owner/codes', { credentials: 'same-origin' });
  if (!res.ok) return;
  const data = await res.json();
  if (!data.codes || data.codes.length === 0) {
    container.innerHTML = '<p style="color:#a1a1aa;font-size:13px;">ยังไม่มีโค้ดที่สร้างไว้</p>';
    return;
  }

  container.innerHTML = data.codes.map((c) => `
    <div class="code-item-row">
      <div>
        <strong>${c.code}</strong>
        <span class="badge-tag">${c.type === 'coins' ? '🪙 เหรียญฟรี' : '🎟️ โค้ดส่วนลด'}</span>
        <div style="font-size:12px;color:#a1a1aa;margin-top:4px;">
          มูลค่า: ${c.value} เหรียญ | ใช้ไปแล้ว: ${c.usedBy.length} / ${c.maxUses} ครั้ง
        </div>
      </div>
      <button class="btn-outline-sm" style="color:#ef4444;border-color:#ef4444;" onclick="deletePromoCode('${c.id}')">ลบ</button>
    </div>
  `).join('');
}

async function createPromoCode() {
  const code = document.getElementById('newPromoCode').value.trim();
  const type = document.getElementById('newPromoType').value;
  const value = document.getElementById('newPromoValue').value;
  const maxUses = document.getElementById('newPromoMaxUses').value;

  const res = await fetch('/api/owner/codes', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, type, value, maxUses })
  });
  const data = await res.json();

  if (!res.ok) return showToast(data.error || 'สร้างโค้ดไม่สำเร็จ');
  showToast(data.message);
  document.getElementById('newPromoCode').value = '';
  document.getElementById('newPromoValue').value = '';
  document.getElementById('newPromoMaxUses').value = '';
  loadOwnerCodes();
}

async function deletePromoCode(codeId) {
  if (!confirm('ยืนยันการลบโค้ดนี้?')) return;
  const res = await fetch(`/api/owner/codes/${codeId}`, {
    method: 'DELETE',
    credentials: 'same-origin',
  });
  if (res.ok) {
    showToast('🗑️ ลบโค้ดเรียบร้อยแล้ว');
    loadOwnerCodes();
  }
}

async function redeemUserCode() {
  const code = document.getElementById('userRedeemInput').value.trim();
  if (!code) return showToast('กรุณากรอกโค้ดก่อนกดยืนยัน');

  const res = await fetch('/api/codes/redeem', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code })
  });
  const data = await res.json();

  if (!res.ok) return showToast(data.error || 'ไม่สามารถใช้โค้ดได้');
  showToast(data.message);
  document.getElementById('userRedeemInput').value = '';

  if (data.type === 'discount' && data.discount) {
    const badge = document.getElementById('activeDiscountBadge');
    if (badge) {
      badge.style.display = 'block';
      badge.textContent = `🎟️ คุณมีสิทธิ์ส่วนลดจากโค้ด ${data.discount.code} (-${data.discount.amount} เหรียญ) พร้อมใช้งานในหน้าร้านค้า`;
    }
  }
  await initSession(false);
}
