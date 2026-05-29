(() => {
  'use strict';

  const API_BASE = window.location.origin && window.location.origin !== 'null'
    ? window.location.origin
    : 'http://localhost:3000'; // Fallback when previewing from file:// or different origin

  
  let currentUser = null;
  let token = null;
  let socket = null;
  let selectedContact = null;
  let contacts = [];
  let onlineUserIds = [];
  let typingTimeout = null;

  
  const $ = (sel) => document.querySelector(sel);
  const loginScreen = $('#loginScreen');
  const signupScreen = $('#signupScreen');
  const chatScreen = $('#chatScreen');
  const sidebarToggle = $('#sidebarToggle');
  const loginForm = $('#loginForm');
  const signupForm = $('#signupForm');
  const loginError = $('#loginError');
  const signupError = $('#signupError');
  const contactsList = $('#contactsList');
  const chatEmpty = $('#chatEmpty');
  const activeChat = $('#activeChat');
  const chatHeader = $('#chatHeader');
  const chatAvatar = $('#chatAvatar');
  const chatUserName = $('#chatUserName');
  const chatUserStatus = $('#chatUserStatus');
  const messagesArea = $('#messagesArea');
  const messageInput = $('#messageInput');
  const sendBtn = $('#sendBtn');
  const emojiBtn = $('#emojiBtn');
  const micBtn = $('#micBtn');
  const emojiPicker = $('#emojiPicker');
  const searchInput = $('#searchInput');
  const currentUserAvatar = $('#currentUserAvatar');
  const currentUserName = $('#currentUserName');
  const logoutBtn = $('#logoutBtn');
  const quickMessageInput = $('#quickMessageInput');
  const quickSendBtn = $('#quickSendBtn');
  const typingIndicator = $('#typingIndicator');

  function toggleSidebar(forceCollapsed) {
    const shouldCollapse = typeof forceCollapsed === 'boolean'
      ? forceCollapsed
      : !chatScreen.classList.contains('sidebar-collapsed');

    chatScreen.classList.toggle('sidebar-collapsed', shouldCollapse);
    if (sidebarToggle) {
      sidebarToggle.textContent = shouldCollapse ? '☰' : '‹';
      sidebarToggle.title = shouldCollapse ? 'Show contacts' : 'Hide contacts';
      sidebarToggle.setAttribute('aria-label', shouldCollapse ? 'Show contacts' : 'Hide contacts');
      sidebarToggle.setAttribute('aria-expanded', String(!shouldCollapse));
    }
  }

  if (sidebarToggle) {
    sidebarToggle.addEventListener('click', () => toggleSidebar());
  }

  // ─── AVATAR HELPERS ─────────────────────────────────────────
  function getInitials(firstName, lastName) {
    return ((firstName?.[0] || '') + (lastName?.[0] || '')).toUpperCase();
  }

  function getAvatarColorClass(id) {
    return 'avatar-colors-' + (id % 8);
  }

  // ─── TOAST NOTIFICATIONS ───────────────────────────────────
  function showToast(message, type = 'success') {
    const container = $('#toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.animation = 'toastOut 0.3s ease-in forwards';
      setTimeout(() => toast.remove(), 300);
    }, 3000);
  }

  // ─── SCREEN NAVIGATION ─────────────────────────────────────
  function showScreen(screen) {
    loginScreen.classList.add('hidden');
    signupScreen.classList.add('hidden');
    chatScreen.classList.add('hidden');
    screen.classList.remove('hidden');
  }

  $('#goToSignup').addEventListener('click', () => {
    loginError.style.display = 'none';
    showScreen(signupScreen);
  });

  $('#goToLogin').addEventListener('click', () => {
    signupError.style.display = 'none';
    showScreen(loginScreen);
  });

  // ─── AUTH: REGISTER ─────────────────────────────────────────
  signupForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    signupError.style.display = 'none';

    const firstName = $('#signupFirstName').value.trim();
    const lastName = $('#signupLastName').value.trim();
    const email = $('#signupEmail').value.trim();
    const password = $('#signupPassword').value;
    const confirmPassword = $('#signupConfirmPassword').value;

    if (password !== confirmPassword) {
      signupError.textContent = 'Passwords do not match';
      signupError.style.display = 'block';
      return;
    }

    if (password.length < 4) {
      signupError.textContent = 'Password must be at least 4 characters';
      signupError.style.display = 'block';
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/api/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ firstName, lastName, email, password })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Registration failed');

      token = data.token;
      currentUser = data.user;
      localStorage.setItem('vartalap_token', token);
      localStorage.setItem('vartalap_user', JSON.stringify(currentUser));

      showToast('Account created successfully! 🎉');
      enterChat();
    } catch (err) {
      signupError.textContent = err.message;
      signupError.style.display = 'block';
    }
  });

  // ─── AUTH: LOGIN ────────────────────────────────────────────
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginError.style.display = 'none';

    const email = $('#loginEmail').value.trim();
    const password = $('#loginPassword').value;

    try {
      const res = await fetch(`${API_BASE}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Login failed');

      token = data.token;
      currentUser = data.user;
      localStorage.setItem('vartalap_token', token);
      localStorage.setItem('vartalap_user', JSON.stringify(currentUser));

      showToast('Welcome back! 👋');
      enterChat();
    } catch (err) {
      loginError.textContent = err.message;
      loginError.style.display = 'block';
    }
  });

  // ─── LOGOUT ─────────────────────────────────────────────────
  logoutBtn.addEventListener('click', () => {
    localStorage.removeItem('vartalap_token');
    localStorage.removeItem('vartalap_user');
    if (socket) socket.disconnect();
    currentUser = null;
    token = null;
    selectedContact = null;
    contacts = [];
    onlineUserIds = [];
    contactsList.innerHTML = '';
    messagesArea.innerHTML = '';
    showScreen(loginScreen);
    showToast('Logged out', 'success');
  });

  // ─── ENTER CHAT ─────────────────────────────────────────────
  function enterChat() {
    showScreen(chatScreen);
    toggleSidebar(false);

    // Set user info in sidebar footer
    currentUserAvatar.textContent = getInitials(currentUser.firstName, currentUser.lastName);
    currentUserAvatar.className = 'user-avatar';
    currentUserName.textContent = `${currentUser.firstName} ${currentUser.lastName}`;

    // Reset chat area
    chatEmpty.classList.remove('hidden');
    chatEmpty.style.display = 'flex';
    activeChat.classList.add('hidden');
    activeChat.style.display = 'none';
    selectedContact = null;

    // Load contacts
    loadContacts();

    // Connect socket
    connectSocket();
  }

  function logoutOnAuthError() {
    localStorage.removeItem('vartalap_token');
    localStorage.removeItem('vartalap_user');
    currentUser = null;
    token = null;
    selectedContact = null;
    contacts = [];
    onlineUserIds = [];
    contactsList.innerHTML = '';
    messagesArea.innerHTML = '';
    showScreen(loginScreen);
    showToast('Session expired, please log in again', 'error');
  }

  // ─── LOAD CONTACTS ─────────────────────────────────────────
  async function loadContacts() {
    try {
      const res = await fetch(`${API_BASE}/api/users`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.status === 401 || res.status === 403) {
        logoutOnAuthError();
        return;
      }
      if (!res.ok) throw new Error('Failed to load contacts');
      contacts = await res.json();
      renderContacts();
      if (!selectedContact && contacts.length > 0) {
        selectContact(contacts[0]);
      }
    } catch (err) {
      console.error('Load contacts error:', err);
      showToast('Failed to load contacts', 'error');
    }
  }

  
  function renderContacts(filter = '') {
    contactsList.innerHTML = '';
    const filtered = contacts.filter(c => {
      const name = `${c.firstName} ${c.lastName}`.toLowerCase();
      return name.includes(filter.toLowerCase());
    });

    if (filtered.length === 0) {
      const message = filter.trim()
        ? 'No contacts found'
        : 'No contacts found. Add another account or log in with a seeded user.';
      contactsList.innerHTML = `<div style="padding: 24px; text-align: center; color: var(--text-secondary); font-size: 0.85rem;">${message}</div>`;
      return;
    }

    filtered.forEach(contact => {
      const isOnline = onlineUserIds.includes(contact.id);
      const isActive = selectedContact && selectedContact.id === contact.id;

      const item = document.createElement('div');
      item.className = `contact-item ${isActive ? 'active' : ''}`;
      item.dataset.userId = contact.id;

      item.innerHTML = `
        <div class="avatar ${getAvatarColorClass(contact.id)}">
          ${getInitials(contact.firstName, contact.lastName)}
        </div>
        <div class="contact-info">
          <div class="contact-name">${contact.firstName} ${contact.lastName}</div>
          <div class="contact-status ${isOnline ? 'online' : 'offline'}">
            ${isOnline ? 'Online' : 'Offline'}
          </div>
        </div>
      `;

      item.addEventListener('click', () => selectContact(contact));
      contactsList.appendChild(item);
    });
  }

  
  searchInput.addEventListener('input', (e) => {
    renderContacts(e.target.value);
  });

 
  async function selectContact(contact) {
    selectedContact = contact;

    // Update sidebar active state
    renderContacts(searchInput.value);

    // Show chat area
    chatEmpty.classList.add('hidden');
    chatEmpty.style.display = 'none';
    activeChat.classList.remove('hidden');
    activeChat.style.display = 'flex';

    // Set header
    const isOnline = onlineUserIds.includes(contact.id);
    chatAvatar.textContent = getInitials(contact.firstName, contact.lastName);
    chatAvatar.className = `avatar ${getAvatarColorClass(contact.id)}`;
    chatUserName.textContent = `${contact.firstName} ${contact.lastName}`;
    chatUserStatus.textContent = isOnline ? 'Online' : 'Offline';
    chatUserStatus.className = `chat-user-status ${isOnline ? 'online' : 'offline'}`;

    // Clear typing
    typingIndicator.textContent = '';

    // Load messages
    await loadMessages(contact.id);

    // Focus input
    messageInput.focus();
    toggleSidebar(true);
  }

  
  async function loadMessages(userId) {
    try {
      const res = await fetch(`${API_BASE}/api/messages/${userId}`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Failed to load messages');
      const messages = await res.json();
      renderMessages(messages);
    } catch (err) {
      console.error('Load messages error:', err);
    }
  }

  
  function renderMessages(messages) {
    messagesArea.innerHTML = '';
    let lastDate = null;

    messages.forEach(msg => {
      const msgDate = new Date(msg.timestamp).toLocaleDateString('en-IN', {
        day: 'numeric', month: 'short', year: 'numeric'
      });

      // Date separator
      if (msgDate !== lastDate) {
        const sep = document.createElement('div');
        sep.className = 'date-separator';
        sep.innerHTML = `<span>${msgDate}</span>`;
        messagesArea.appendChild(sep);
        lastDate = msgDate;
      }

      appendMessage(msg);
    });

    scrollToBottom();
  }

  function appendMessage(msg) {
    const isSent = msg.sender_id === currentUser.id;
    const div = document.createElement('div');
    div.className = `message ${isSent ? 'sent' : 'received'}`;
    const messageId = msg.id || msg.messageId;
    if (messageId) div.dataset.messageId = String(messageId);

    const time = new Date(msg.timestamp).toLocaleTimeString('en-IN', {
      hour: '2-digit', minute: '2-digit', hour12: true
    });

    let contentNode;
    try {
      const payload = JSON.parse(msg.content);
      if (payload && payload.type === 'audio' && payload.url) {
        contentNode = document.createElement('div');
        contentNode.className = 'audio-message';
        const audio = document.createElement('audio');
        audio.controls = true;
        audio.src = payload.url;
        audio.preload = 'metadata';
        contentNode.appendChild(audio);
      }
    } catch (err) {
      // Not JSON payload
    }

    if (!contentNode) {
      if (typeof msg.content === 'string' && msg.content.trim().startsWith('<audio')) {
        contentNode = document.createElement('div');
        contentNode.className = 'audio-message';
        contentNode.innerHTML = msg.content;
      } else {
        contentNode = document.createElement('div');
        contentNode.className = 'message-text';
        contentNode.textContent = msg.content;
      }
    }

    const timeSpan = document.createElement('span');
    timeSpan.className = 'msg-time';
    timeSpan.textContent = time;

    if (msg.id && isSent) {
      const deleteBtn = document.createElement('button');
      deleteBtn.className = 'message-delete-btn';
      deleteBtn.type = 'button';
      deleteBtn.title = 'Delete message';
      deleteBtn.textContent = '🗑';
      deleteBtn.addEventListener('click', () => deleteMessage(msg.id, div));
      div.appendChild(deleteBtn);
    }

    div.appendChild(contentNode);
    div.appendChild(timeSpan);
    messagesArea.appendChild(div);
  }

  async function deleteMessage(messageId, messageElement) {
    const rawMessageId = messageId || (messageElement && messageElement.dataset.messageId);
    const parsedMessageId = Number(rawMessageId);
    if (!parsedMessageId || Number.isNaN(parsedMessageId)) {
      showToast('Could not delete message: missing or invalid id', 'error');
      return;
    }
    if (!selectedContact) return;

    try {
      const res = await fetch(`${API_BASE}/api/messages/${parsedMessageId}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Delete failed (${res.status})`);
      }
      if (messageElement) messageElement.remove();
      showToast('Message deleted', 'success');
    } catch (err) {
      console.error('Delete message error:', err);
      showToast(`Could not delete message: ${err.message}`, 'error');
    }
  }

  function scrollToBottom() {
    requestAnimationFrame(() => {
      messagesArea.scrollTop = messagesArea.scrollHeight;
    });
  }

  // ─── EMOJI PICKER ───────────────────────────────────────
  function createEmojiPicker() {
    if (!emojiPicker) return;
    const emojis = ["😀","😃","😂","😉","😍","😎","🤩","🤔","🙏","🎉","🔥","❤️","👍","🎶","😅","😢","🤗","👏","🙌","😴","😡","🤖","🫶","💯","✨","🎂","🌟","🍕","☕","🌈","📷","🎧"];
    emojiPicker.innerHTML = '';
    emojis.forEach(e => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'emoji-btn-item';
      btn.textContent = e;
      btn.dataset.emoji = e;
      emojiPicker.appendChild(btn);
    });
  }

  function toggleEmojiPicker() {
    if (!emojiPicker) return;
    const hidden = emojiPicker.classList.toggle('hidden');
    emojiPicker.setAttribute('aria-hidden', hidden);
    if (!hidden) { emojiPicker.focus(); }
  }

  function insertAtCursor(input, text) {
    const start = input.selectionStart || 0;
    const end = input.selectionEnd || 0;
    const value = input.value;
    input.value = value.slice(0, start) + text + value.slice(end);
    const pos = start + text.length;
    input.setSelectionRange(pos, pos);
    input.focus();
  }

  function blobToDataURL(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  if (emojiBtn && emojiPicker) {
    createEmojiPicker();
    emojiBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleEmojiPicker();
    });
    document.addEventListener('click', (e) => {
      if (!emojiPicker.contains(e.target) && e.target !== emojiBtn) {
        emojiPicker.classList.add('hidden');
        emojiPicker.setAttribute('aria-hidden', 'true');
      }
    });
    emojiPicker.addEventListener('click', (e) => {
      const t = e.target;
      if (t && t.dataset && t.dataset.emoji) {
        insertAtCursor(messageInput, t.dataset.emoji);
      }
    });
  }

  // ─── VOICE RECORDING ────────────────────────────────────
  let mediaRecorder = null;
  let audioChunks = [];
  let isRecording = false;

  async function startRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaRecorder = new MediaRecorder(stream);
      audioChunks = [];
      mediaRecorder.addEventListener('dataavailable', e => audioChunks.push(e.data));
      mediaRecorder.addEventListener('stop', async () => {
        const blob = new Blob(audioChunks, { type: 'audio/webm' });
        try {
          const form = new FormData();
          form.append('audio', blob, `voice-${Date.now()}.webm`);

          const res = await fetch(`${API_BASE}/api/upload-audio`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}` },
            body: form
          });

          if (!res.ok) throw new Error('Upload failed');
          const data = await res.json();
          const contentPayload = JSON.stringify({ type: 'audio', url: data.url });

          if (socket && selectedContact) {
            socket.emit('send_message', { receiverId: selectedContact.id, content: contentPayload });
          }
        } catch (err) {
          console.error('Voice upload failed', err);
          showToast('Voice upload failed', 'error');
        }
      });
      mediaRecorder.start();
      isRecording = true;
      if (micBtn) micBtn.classList.add('recording');
      showToast('Recording... click again to stop', 'success');
    } catch (err) {
      console.error('Microphone access error', err);
      showToast('Microphone access denied', 'error');
    }
  }

  function stopRecording() {
    if (mediaRecorder && isRecording) {
      mediaRecorder.stop();
      isRecording = false;
      if (micBtn) micBtn.classList.remove('recording');
      showToast('Recording sent', 'success');
    }
  }

  if (micBtn) {
    micBtn.addEventListener('click', async () => {
      if (!isRecording) {
        await startRecording();
      } else {
        stopRecording();
      }
    });
  }

  // ─── SEND MESSAGE ──────────────────────────────────────────
  function sendMessage() {
    const content = messageInput.value.trim();
    if (!content || !selectedContact) return;

    socket.emit('send_message', {
      receiverId: selectedContact.id,
      content
    });

    // Stop typing indicator
    socket.emit('stop_typing', { receiverId: selectedContact.id });

    messageInput.value = '';
    messageInput.focus();
  }

  async function sendQuickMessage() {
    const content = quickMessageInput.value.trim();
    if (!content) return;
    if (!selectedContact) {
      if (contacts.length > 0) {
        await selectContact(contacts[0]);
      } else {
        showToast('Select a contact first', 'error');
        return;
      }
    }

    socket.emit('send_message', {
      receiverId: selectedContact.id,
      content
    });

    socket.emit('stop_typing', { receiverId: selectedContact.id });
    quickMessageInput.value = '';
    showToast('Quick message sent', 'success');
  }

  sendBtn.addEventListener('click', sendMessage);
  quickSendBtn.addEventListener('click', sendQuickMessage);

  messageInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  quickMessageInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      sendQuickMessage();
    }
  });

  // ─── QUICK MESSAGE ─────────────────────────────────────────
  messageInput.addEventListener('input', () => {
    if (!selectedContact || !socket) return;

    socket.emit('typing', { receiverId: selectedContact.id });

    clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => {
      socket.emit('stop_typing', { receiverId: selectedContact.id });
    }, 1500);
  });

  // ─── SOCKET.IO ─────────────────────────────────────────────
  function connectSocket() {
    if (socket) socket.disconnect();

    socket = io({
      auth: { token }
    });

    socket.on('connect', () => {
      console.log('🟢 Connected to VartalaP server');
    });

    socket.on('connect_error', (err) => {
      console.error('Socket connection error:', err.message);
      if (err.message === 'Authentication error') {
        showToast('Session expired, please log in again', 'error');
        logoutBtn.click();
      }
    });

    // Online users update
    socket.on('online_users', (ids) => {
      onlineUserIds = ids;
      renderContacts(searchInput.value);

      // Update chat header if viewing a contact
      if (selectedContact) {
        const isOnline = ids.includes(selectedContact.id);
        chatUserStatus.textContent = isOnline ? 'Online' : 'Offline';
        chatUserStatus.className = `chat-user-status ${isOnline ? 'online' : 'offline'}`;
      }
    });

    // Receive message
    socket.on('receive_message', (msg) => {
      // If currently chatting with the sender, show it
      if (selectedContact && msg.sender_id === selectedContact.id) {
        appendMessage(msg);
        scrollToBottom();
      } else {
        // Show notification toast
        showToast(`New message from ${msg.senderFirstName} ${msg.senderLastName}`, 'success');
      }
    });

    // Sent message confirmation
    socket.on('message_sent', (msg) => {
      if (selectedContact && msg.receiver_id === selectedContact.id) {
        appendMessage(msg);
        scrollToBottom();
      }
    });

    socket.on('message_deleted', (data) => {
      if (!data || !data.messageId) return;
      const deletedEl = messagesArea.querySelector(`[data-message-id="${data.messageId}"]`);
      if (deletedEl) {
        deletedEl.remove();
        showToast('A message was deleted', 'success');
      }
    });

    // Typing
    socket.on('user_typing', (data) => {
      if (selectedContact && data.userId === selectedContact.id) {
        typingIndicator.textContent = `${data.firstName} is typing...`;
      }
    });

    socket.on('user_stop_typing', (data) => {
      if (selectedContact && data.userId === selectedContact.id) {
        typingIndicator.textContent = '';
      }
    });
  }

  
  function init() {
    const savedToken = localStorage.getItem('vartalap_token');
    const savedUser = localStorage.getItem('vartalap_user');

    if (savedToken && savedUser) {
      token = savedToken;
      currentUser = JSON.parse(savedUser);
      enterChat();
    } else {
      showScreen(loginScreen);
    }
  }

  init();
})();
