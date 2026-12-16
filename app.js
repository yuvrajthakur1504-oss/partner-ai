(() => {
  'use strict';

  const STORAGE_KEYS = {
    SETTINGS: 'partner_settings_v1',
    MEMORIES: 'partner_memories_v1',
    SESSIONS: 'partner_sessions_v1',
    ACTIVE_SESSION: 'partner_active_session_v1'
  };

  const DEFAULT_SETTINGS = {
    assistantName: 'PARTNER',
    language: 'auto',
    speechLang: 'hi-IN',
    autoSpeak: true,
    voiceURI: '',
    voiceRate: 1.0
  };

  const WELCOME_DEFAULT =
    'Hello! Main PARTNER hoon. Main hamesha tumhari help ke liye ready hoon. Batao, aaj kya karna hai?';

  // State
  let settings = loadJSON(STORAGE_KEYS.SETTINGS, DEFAULT_SETTINGS);
  let memories = loadJSON(STORAGE_KEYS.MEMORIES, []);
  let sessions = loadJSON(STORAGE_KEYS.SESSIONS, []);
  let activeSessionId = localStorage.getItem(STORAGE_KEYS.ACTIVE_SESSION) || '';

  let isSending = false;
  let isRecording = false;
  let recognition = null;
  let availableVoices = [];
  let speechQueueCancelled = false;
  let aiServerStatus = { online: navigator.onLine, aiConfigured: true };

  // DOM Elements
  const el = {
    headerName: document.getElementById('headerName'),
    connectionBadge: document.getElementById('connectionBadge'),
    connectionText: document.getElementById('connectionText'),
    alertBanner: document.getElementById('alertBanner'),
    alertBannerText: document.getElementById('alertBannerText'),
    retryHealthBtn: document.getElementById('retryHealthBtn'),
    orbButton: document.getElementById('orbButton'),
    orbStateLabel: document.getElementById('orbStateLabel'),
    stopSpeechBtn: document.getElementById('stopSpeechBtn'),
    chatStream: document.getElementById('chatStream'),
    voicePreview: document.getElementById('voicePreview'),
    voicePreviewText: document.getElementById('voicePreviewText'),
    quickChips: document.getElementById('quickChips'),
    messageInput: document.getElementById('messageInput'),
    micBtn: document.getElementById('micBtn'),
    sendBtn: document.getElementById('sendBtn'),
    memoryBtn: document.getElementById('memoryBtn'),
    memoryCount: document.getElementById('memoryCount'),
    newChatBtn: document.getElementById('newChatBtn'),
    settingsBtn: document.getElementById('settingsBtn'),
    historyBtn: document.getElementById('historyBtn'),
    historyOverlay: document.getElementById('historyOverlay'),
    historyDrawer: document.getElementById('historyDrawer'),
    closeHistoryBtn: document.getElementById('closeHistoryBtn'),
    drawerNewChatBtn: document.getElementById('drawerNewChatBtn'),
    historyList: document.getElementById('historyList'),
    clearAllHistoryBtn: document.getElementById('clearAllHistoryBtn'),
    memoryModal: document.getElementById('memoryModal'),
    closeMemoryBtn: document.getElementById('closeMemoryBtn'),
    askMemoryToggle: document.getElementById('askMemoryToggle'),
    addMemoryForm: document.getElementById('addMemoryForm'),
    memKeyInput: document.getElementById('memKeyInput'),
    memValInput: document.getElementById('memValInput'),
    memoryList: document.getElementById('memoryList'),
    clearMemoryBtn: document.getElementById('clearMemoryBtn'),
    settingsModal: document.getElementById('settingsModal'),
    closeSettingsBtn: document.getElementById('closeSettingsBtn'),
    assistantNameInput: document.getElementById('assistantNameInput'),
    languageSelect: document.getElementById('languageSelect'),
    speechLangSelect: document.getElementById('speechLangSelect'),
    autoSpeakToggle: document.getElementById('autoSpeakToggle'),
    voiceSelect: document.getElementById('voiceSelect'),
    voiceRateRange: document.getElementById('voiceRateRange'),
    voiceRateVal: document.getElementById('voiceRateVal'),
    testVoiceBtn: document.getElementById('testVoiceBtn'),
    saveSettingsBtn: document.getElementById('saveSettingsBtn'),
    toast: document.getElementById('toast')
  };

  // Helpers
  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return structuredClone(fallback);
      return { ...fallback, ...JSON.parse(raw) };
    } catch {
      return structuredClone(fallback);
    }
  }

  // Override loadJSON for arrays cleanly
  function loadArray(key) {
    try {
      const raw = localStorage.getItem(key);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  memories = loadArray(STORAGE_KEYS.MEMORIES);
  sessions = loadArray(STORAGE_KEYS.SESSIONS);

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
      localStorage.setItem(STORAGE_KEYS.MEMORIES, JSON.stringify(memories));
      localStorage.setItem(STORAGE_KEYS.SESSIONS, JSON.stringify(sessions));
      localStorage.setItem(STORAGE_KEYS.ACTIVE_SESSION, activeSessionId);
    } catch {
      showToast('Local storage full ho gaya hai.');
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatMessageHtml(text) {
    let safe = escapeHtml(text);
    safe = safe.replace(/`([^`]+)`/g, '<code>$1</code>');
    safe = safe.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    return safe;
  }

  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.remove('hidden');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => {
      el.toast.classList.add('hidden');
    }, 3000);
  }

  function getWelcomeText() {
    const name = (settings.assistantName || 'PARTNER').trim() || 'PARTNER';
    if (name.toUpperCase() === 'PARTNER') return WELCOME_DEFAULT;
    return `Hello! Main ${name} hoon. Main hamesha tumhari help ke liye ready hoon. Batao, aaj kya karna hai?`;
  }

  function createSession() {
    const id = `chat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const session = {
      id,
      title: 'New Conversation',
      updatedAt: Date.now(),
      messages: [
        {
          id: `m_${Date.now()}`,
          role: 'assistant',
          text: getWelcomeText(),
          timestamp: Date.now()
        }
      ]
    };
    sessions.unshift(session);
    activeSessionId = id;
    saveState();
    return session;
  }

  function getActiveSession() {
    let session = sessions.find((s) => s.id === activeSessionId);
    if (!session) {
      session = sessions[0] || createSession();
      activeSessionId = session.id;
      saveState();
    }
    return session;
  }

  // Orb Visual State Controller
  function setOrbState(state, customLabel) {
    el.orbButton.className = `ai-orb state-${state}`;
    const labels = {
      idle: 'STANDBY // TAP ORB TO SPEAK',
      listening: 'LISTENING // SPEAK NOW...',
      thinking: 'PROCESSING // ANALYZING...',
      speaking: 'SPEAKING // AUDIO ACTIVE',
      offline: 'OFFLINE // CHECK CONNECTION'
    };
    el.orbStateLabel.textContent = customLabel || labels[state] || labels.idle;
    el.stopSpeechBtn.classList.toggle('hidden', state !== 'speaking');
  }

  // Connection & Health Diagnostics
  async function checkSystemHealth() {
    if (!navigator.onLine) {
      aiServerStatus = { online: false, aiConfigured: false };
      updateConnectionUI();
      return;
    }

    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (!res.ok) throw new Error('Server error');
      const data = await res.json();
      aiServerStatus = {
        online: true,
        aiConfigured: Boolean(data.aiConfigured)
      };
    } catch {
      aiServerStatus = { online: false, aiConfigured: false };
    }
    updateConnectionUI();
  }

  function updateConnectionUI() {
    el.connectionBadge.className = 'status-pill';

    if (!navigator.onLine) {
      el.connectionBadge.classList.add('status-offline');
      el.connectionText.textContent = 'OFFLINE';
      el.alertBannerText.textContent =
        'Internet unavailable. Apna mobile data ya Wi-Fi check karein.';
      el.alertBanner.classList.remove('hidden');
      setOrbState('offline');
      return;
    }

    if (!aiServerStatus.online) {
      el.connectionBadge.classList.add('status-error');
      el.connectionText.textContent = 'NO LINK';
      el.alertBannerText.textContent =
        'PARTNER server se connection nahi ho raha hai. Server running hai ya nahi check karein.';
      el.alertBanner.classList.remove('hidden');
      setOrbState('offline', 'SERVER UNREACHABLE');
      return;
    }

    if (!aiServerStatus.aiConfigured) {
      el.connectionBadge.classList.add('status-setup');
      el.connectionText.textContent = 'API KEY';
      el.alertBannerText.textContent =
        'Server par GEMINI_API_KEY set nahi hai. .env file mein free Gemini API key add karein.';
      el.alertBanner.classList.remove('hidden');
      setOrbState('idle', 'SETUP REQUIRED // CHECK .ENV');
      return;
    }

    el.connectionBadge.classList.add('status-online');
    el.connectionText.textContent = 'ONLINE';
    el.alertBanner.classList.add('hidden');
    if (!isRecording && !isSending) setOrbState('idle');
  }

  // Render Chat Messages
  function renderChat() {
    const session = getActiveSession();
    el.chatStream.innerHTML = '';

    session.messages.forEach((msg) => {
      const row = document.createElement('div');
      row.className = `msg-row ${msg.role}${msg.isError ? ' error' : ''}`;

      const bubble = document.createElement('div');
      bubble.className = 'msg-bubble';
      bubble.innerHTML = formatMessageHtml(msg.text);
      row.appendChild(bubble);

      // Permission Card for Memory Suggestion
      if (msg.suggestedMemory && !msg.suggestedMemory.handled) {
        const card = document.createElement('div');
        card.className = 'memory-prompt-card';
        card.innerHTML = `
          <div><strong>Memory Permission:</strong> ${escapeHtml(msg.suggestedMemory.promptQuestion)}</div>
          <div style="color: var(--cyan); font-size: 0.78rem;">
            ${escapeHtml(msg.suggestedMemory.key)}: ${escapeHtml(msg.suggestedMemory.value)}
          </div>
          <div class="memory-prompt-actions">
            <button type="button" class="primary-btn mem-allow-btn">Allow & Save</button>
            <button type="button" class="secondary-btn mem-deny-btn">Ignore</button>
          </div>
        `;

        card.querySelector('.mem-allow-btn').addEventListener('click', () => {
          saveMemoryItem(msg.suggestedMemory.key, msg.suggestedMemory.value);
          msg.suggestedMemory.handled = true;
          saveState();
          renderChat();
          showToast('Preference saved to Memory!');
        });

        card.querySelector('.mem-deny-btn').addEventListener('click', () => {
          msg.suggestedMemory.handled = true;
          saveState();
          renderChat();
          showToast('Okay, save nahi kiya.');
        });

        row.appendChild(card);
      }

      const meta = document.createElement('div');
      meta.className = 'msg-meta';
      const timeStr = new Date(msg.timestamp || Date.now()).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit'
      });
      meta.innerHTML = `<span>${msg.role === 'user' ? 'You' : escapeHtml(settings.assistantName)} • ${timeStr}</span>`;

      if (msg.role === 'assistant' && !msg.isError) {
        const speakBtn = document.createElement('button');
        speakBtn.type = 'button';
        speakBtn.className = 'msg-speak-btn';
        speakBtn.textContent = '🔊 Listen';
        speakBtn.addEventListener('click', () => speakText(msg.text));
        meta.appendChild(speakBtn);
      }

      row.appendChild(meta);
      el.chatStream.appendChild(row);
    });

    el.chatStream.scrollTop = el.chatStream.scrollHeight;
  }

  // Send Message to Backend AI
  async function sendMessage(overrideText) {
    const text = (overrideText ?? el.messageInput.value).trim();
    if (!text || isSending) return;

    if (!navigator.onLine) {
      showToast('Internet connection off hai!');
      updateConnectionUI();
      return;
    }

    stopSpeaking();
    const session = getActiveSession();

    if (session.title === 'New Conversation') {
      session.title = text.slice(0, 36) + (text.length > 36 ? '...' : '');
    }

    session.messages.push({
      id: `m_${Date.now()}_u`,
      role: 'user',
      text,
      timestamp: Date.now()
    });
    session.updatedAt = Date.now();

    if (!overrideText) {
      el.messageInput.value = '';
      autoResizeTextarea();
    }

    saveState();
    renderChat();

    isSending = true;
    el.sendBtn.disabled = true;
    setOrbState('thinking');

    try {
      const historyPayload = session.messages
        .slice(0, -1)
        .filter((m) => !m.isError)
        .slice(-14)
        .map((m) => ({ role: m.role, text: m.text }));

      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          history: historyPayload,
          assistantName: settings.assistantName,
          language: settings.language,
          memories,
          askMemoryPermission: settings.askMemoryPermission !== false
        })
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.message || 'AI response error.');
      }

      const aiReply = data.reply || 'Main samajh gaya, par response empty aaya. Dobara try karein.';
      session.messages.push({
        id: `m_${Date.now()}_a`,
        role: 'assistant',
        text: aiReply,
        suggestedMemory: data.suggestedMemory || null,
        timestamp: Date.now()
      });
      session.updatedAt = Date.now();
      saveState();
      renderChat();

      if (settings.autoSpeak) {
        speakText(aiReply);
      } else {
        setOrbState('idle');
      }
    } catch (err) {
      const errMsg =
        err.message === 'Failed to fetch'
          ? 'Server ya internet se connection toot gaya. Network check karke phir try karein.'
          : err.message;

      session.messages.push({
        id: `m_${Date.now()}_err`,
        role: 'assistant',
        text: `⚠️ ${errMsg}`,
        isError: true,
        timestamp: Date.now()
      });
      saveState();
      renderChat();
      setOrbState('idle');
      checkSystemHealth();
    } finally {
      isSending = false;
      el.sendBtn.disabled = false;
    }
  }

  // Text-to-Speech (Android Chrome safe chunked playback)
  function loadVoices() {
    if (!('speechSynthesis' in window)) return;
    availableVoices = window.speechSynthesis.getVoices() || [];
    populateVoiceSelect();
  }

  function populateVoiceSelect() {
    el.voiceSelect.innerHTML = '';
    const defaultOpt = document.createElement('option');
    defaultOpt.value = '';
    defaultOpt.textContent = 'Auto (Best Hindi / Indian English)';
    el.voiceSelect.appendChild(defaultOpt);

    const sorted = [...availableVoices].sort((a, b) => {
      const score = (v) =>
        v.lang.startsWith('hi') ? 3 : v.lang === 'en-IN' ? 2 : v.lang.startsWith('en') ? 1 : 0;
      return score(b) - score(a);
    });

    sorted.forEach((v) => {
      const opt = document.createElement('option');
      opt.value = v.voiceURI;
      opt.textContent = `${v.name} (${v.lang})`;
      if (v.voiceURI === settings.voiceURI) opt.selected = true;
      el.voiceSelect.appendChild(opt);
    });
  }

  function pickVoiceForText(text) {
    if (settings.voiceURI) {
      const chosen = availableVoices.find((v) => v.voiceURI === settings.voiceURI);
      if (chosen) return chosen;
    }
    const hasDevanagari = /[\u0900-\u097F]/.test(text);
    if (hasDevanagari || settings.language === 'hi') {
      return (
        availableVoices.find((v) => v.lang.toLowerCase().startsWith('hi')) ||
        availableVoices.find((v) => v.lang === 'en-IN') ||
        availableVoices[0]
      );
    }
    return (
      availableVoices.find((v) => v.lang === 'en-IN') ||
      availableVoices.find((v) => v.lang.toLowerCase().startsWith('hi')) ||
      availableVoices.find((v) => v.lang.toLowerCase().startsWith('en')) ||
      availableVoices[0]
    );
  }

  function cleanTextForSpeech(text) {
    return String(text)
      .replace(/```[\s\S]*?```/g, ' code block ')
      .replace(/[`*_#>~]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function chunkSpeechText(text) {
    const parts = text.match(/[^.!?।\n]+[.!?।]?/g) || [text];
    const chunks = [];
    let current = '';
    for (const part of parts) {
      if ((current + ' ' + part).length > 170) {
        if (current) chunks.push(current.trim());
        current = part;
      } else {
        current += ' ' + part;
      }
    }
    if (current.trim()) chunks.push(current.trim());
    return chunks;
  }

  function stopSpeaking() {
    speechQueueCancelled = true;
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (!isRecording && !isSending) {
      setOrbState('idle');
    }
  }

  function speakText(rawText) {
    if (!('speechSynthesis' in window)) {
      showToast('Aapka browser voice output support nahi karta.');
      return;
    }

    stopSpeaking();
    const cleaned = cleanTextForSpeech(rawText);
    if (!cleaned) return;

    speechQueueCancelled = false;
    const chunks = chunkSpeechText(cleaned);
    const voice = pickVoiceForText(cleaned);
    let idx = 0;

    setOrbState('speaking');

    const speakNext = () => {
      if (speechQueueCancelled || idx >= chunks.length) {
        if (!isRecording && !isSending) setOrbState('idle');
        return;
      }
      const utter = new SpeechSynthesisUtterance(chunks[idx++]);
      if (voice) {
        utter.voice = voice;
        utter.lang = voice.lang;
      } else {
        utter.lang = settings.speechLang || 'en-IN';
      }
      utter.rate = Number(settings.voiceRate) || 1.0;
      utter.pitch = 1.0;

      utter.onend = speakNext;
      utter.onerror = () => {
        if (!isRecording && !isSending) setOrbState('idle');
      };

      window.speechSynthesis.speak(utter);
    };

    speakNext();
  }

  // Voice Input (Phone Microphone via Web Speech API)
  function toggleVoiceInput() {
    if (isRecording) {
      stopVoiceInput();
      return;
    }

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('Voice input is browser mein supported nahi hai. Android Chrome use karein.');
      return;
    }

    stopSpeaking();

    try {
      recognition = new SpeechRec();
      recognition.lang = settings.speechLang || 'hi-IN';
      recognition.interimResults = true;
      recognition.continuous = false;
      recognition.maxAlternatives = 1;

      let finalTranscript = '';

      recognition.onstart = () => {
        isRecording = true;
        el.micBtn.classList.add('recording');
        el.voicePreview.classList.remove('hidden');
        el.voicePreviewText.textContent = 'Listening... boliye';
        setOrbState('listening');
      };

      recognition.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const t = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            finalTranscript += t + ' ';
          } else {
            interim += t;
          }
        }
        el.voicePreviewText.textContent = (finalTranscript + interim).trim() || 'Listening...';
      };

      recognition.onerror = (event) => {
        const errMap = {
          'not-allowed': 'Microphone permission denied. Browser settings mein mic allow karein.',
          'audio-capture': 'Microphone detect nahi hua.',
          'no-speech': 'Koi awaaz sunayi nahi di. Dobara mic tap karke bolein.',
          network: 'Voice recognition ke liye internet zaroori hai.'
        };
        showToast(errMap[event.error] || `Mic error: ${event.error}`);
        cleanupRecognition();
      };

      recognition.onend = () => {
        const spoken = finalTranscript.trim();
        cleanupRecognition();
        if (spoken) {
          sendMessage(spoken);
        }
      };

      recognition.start();
    } catch {
      cleanupRecognition();
      showToast('Microphone start nahi ho paya.');
    }
  }

  function stopVoiceInput() {
    if (recognition) {
      try {
        recognition.stop();
      } catch {
        cleanupRecognition();
      }
    }
  }

  function cleanupRecognition() {
    isRecording = false;
    el.micBtn.classList.remove('recording');
    el.voicePreview.classList.add('hidden');
    if (!isSending) setOrbState('idle');
  }

  // Memory Vault Management
  function saveMemoryItem(key, value) {
    const cleanKey = key.trim();
    const cleanVal = value.trim();
    if (!cleanKey || !cleanVal) return;

    const existingIdx = memories.findIndex(
      (m) => m.key.toLowerCase() === cleanKey.toLowerCase()
    );
    if (existingIdx >= 0) {
      memories[existingIdx].value = cleanVal;
    } else {
      memories.push({ id: `mem_${Date.now()}`, key: cleanKey, value: cleanVal });
    }
    saveState();
    renderMemoryList();
  }

  function renderMemoryList() {
    el.memoryCount.textContent = String(memories.length);
    el.askMemoryToggle.checked = settings.askMemoryPermission !== false;
    el.memoryList.innerHTML = '';

    if (memories.length === 0) {
      el.memoryList.innerHTML =
        '<p style="color:var(--text-muted); font-size:0.84rem; margin:4px 0;">Abhi koi preference saved nahi hai.</p>';
      return;
    }

    memories.forEach((m, index) => {
      const item = document.createElement('div');
      item.className = 'memory-item';
      item.innerHTML = `
        <div><strong>${escapeHtml(m.key)}:</strong> ${escapeHtml(m.value)}</div>
        <button type="button" class="icon-btn" aria-label="Delete memory">🗑</button>
      `;
      item.querySelector('button').addEventListener('click', () => {
        memories.splice(index, 1);
        saveState();
        renderMemoryList();
        showToast('Memory removed.');
      });
      el.memoryList.appendChild(item);
    });
  }

  // Chat History Drawer
  function renderHistoryDrawer() {
    el.historyList.innerHTML = '';
    sessions.forEach((s) => {
      const item = document.createElement('div');
      item.className = `history-item${s.id === activeSessionId ? ' active' : ''}`;
      const dateStr = new Date(s.updatedAt).toLocaleDateString([], {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
      });

      item.innerHTML = `
        <div class="history-item-info">
          <div class="history-item-title">${escapeHtml(s.title)}</div>
          <div class="history-item-date">${dateStr} • ${s.messages.length} msgs</div>
        </div>
        <button type="button" class="icon-btn" aria-label="Delete chat">🗑</button>
      `;

      item.querySelector('.history-item-info').addEventListener('click', () => {
        activeSessionId = s.id;
        saveState();
        renderChat();
        closeHistoryDrawer();
      });

      item.querySelector('button').addEventListener('click', (e) => {
        e.stopPropagation();
        sessions = sessions.filter((x) => x.id !== s.id);
        if (activeSessionId === s.id) {
          activeSessionId = sessions[0]?.id || createSession().id;
        }
        saveState();
        renderHistoryDrawer();
        renderChat();
      });

      el.historyList.appendChild(item);
    });
  }

  function openHistoryDrawer() {
    renderHistoryDrawer();
    el.historyOverlay.classList.remove('hidden');
    el.historyDrawer.classList.remove('hidden');
  }

  function closeHistoryDrawer() {
    el.historyOverlay.classList.add('hidden');
    el.historyDrawer.classList.add('hidden');
  }

  // Settings Management
  function applySettingsToUI() {
    const name = (settings.assistantName || 'PARTNER').trim() || 'PARTNER';
    el.headerName.textContent = name.toUpperCase();
    document.title = `${name} // Personal AI Assistant`;

    el.assistantNameInput.value = name;
    el.languageSelect.value = settings.language || 'auto';
    el.speechLangSelect.value = settings.speechLang || 'hi-IN';
    el.autoSpeakToggle.checked = settings.autoSpeak !== false;
    el.voiceRateRange.value = String(settings.voiceRate || 1.0);
    el.voiceRateVal.textContent = `${Number(el.voiceRateRange.value).toFixed(2).replace(/\.00$/, '.0')}x`;
    populateVoiceSelect();
  }

  function autoResizeTextarea() {
    el.messageInput.style.height = 'auto';
    el.messageInput.style.height = Math.min(el.messageInput.scrollHeight, 110) + 'px';
  }

  // Event Listeners
  el.sendBtn.addEventListener('click', () => sendMessage());
  el.micBtn.addEventListener('click', toggleVoiceInput);
  el.stopSpeechBtn.addEventListener('click', stopSpeaking);

  el.orbButton.addEventListener('click', () => {
    if ('speechSynthesis' in window && window.speechSynthesis.speaking) {
      stopSpeaking();
    } else {
      toggleVoiceInput();
    }
  });

  el.messageInput.addEventListener('input', autoResizeTextarea);
  el.messageInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && window.innerWidth > 768) {
      e.preventDefault();
      sendMessage();
    }
  });

  el.quickChips.addEventListener('click', (e) => {
    const btn = e.target.closest('.chip-btn');
    if (btn?.dataset.prompt) {
      sendMessage(btn.dataset.prompt);
    }
  });

  // New Chat & History
  el.newChatBtn.addEventListener('click', () => {
    stopSpeaking();
    createSession();
    renderChat();
    showToast('Nayi conversation start ho gayi.');
  });

  el.drawerNewChatBtn.addEventListener('click', () => {
    stopSpeaking();
    createSession();
    renderChat();
    closeHistoryDrawer();
  });

  el.historyBtn.addEventListener('click', openHistoryDrawer);
  el.closeHistoryBtn.addEventListener('click', closeHistoryDrawer);
  el.historyOverlay.addEventListener('click', closeHistoryDrawer);

  el.clearAllHistoryBtn.addEventListener('click', () => {
    sessions = [];
    createSession();
    saveState();
    renderHistoryDrawer();
    renderChat();
    showToast('Sabhi conversations clear ho gayi.');
  });

  // Memory Modal
  el.memoryBtn.addEventListener('click', () => {
    renderMemoryList();
    el.memoryModal.classList.remove('hidden');
  });
  el.closeMemoryBtn.addEventListener('click', () => el.memoryModal.classList.add('hidden'));

  el.askMemoryToggle.addEventListener('change', () => {
    settings.askMemoryPermission = el.askMemoryToggle.checked;
    saveState();
  });

  el.addMemoryForm.addEventListener('submit', (e) => {
    e.preventDefault();
    saveMemoryItem(el.memKeyInput.value, el.memValInput.value);
    el.memKeyInput.value = '';
    el.memValInput.value = '';
    showToast('Preference saved.');
  });

  el.clearMemoryBtn.addEventListener('click', () => {
    memories = [];
    saveState();
    renderMemoryList();
    showToast('Memory cleared.');
  });

  // Settings Modal
  el.settingsBtn.addEventListener('click', () => {
    applySettingsToUI();
    el.settingsModal.classList.remove('hidden');
  });
  el.closeSettingsBtn.addEventListener('click', () => el.settingsModal.classList.add('hidden'));

  el.voiceRateRange.addEventListener('input', () => {
    el.voiceRateVal.textContent = `${Number(el.voiceRateRange.value).toFixed(2).replace(/\.00$/, '.0')}x`;
  });

  el.testVoiceBtn.addEventListener('click', () => {
    settings.voiceURI = el.voiceSelect.value;
    settings.voiceRate = Number(el.voiceRateRange.value);
    const name = el.assistantNameInput.value.trim() || 'PARTNER';
    speakText(`Hello! Main ${name} hoon. Meri voice systems online hain.`);
  });

  el.saveSettingsBtn.addEventListener('click', () => {
    settings.assistantName = el.assistantNameInput.value.trim() || 'PARTNER';
    settings.language = el.languageSelect.value;
    settings.speechLang = el.speechLangSelect.value;
    settings.autoSpeak = el.autoSpeakToggle.checked;
    settings.voiceURI = el.voiceSelect.value;
    settings.voiceRate = Number(el.voiceRateRange.value);
    saveState();
    applySettingsToUI();
    renderChat();
    el.settingsModal.classList.add('hidden');
    showToast('Settings updated!');
  });

  // Network & Health Listeners
  el.retryHealthBtn.addEventListener('click', checkSystemHealth);
  window.addEventListener('online', checkSystemHealth);
  window.addEventListener('offline', updateConnectionUI);
  window.addEventListener('beforeunload', stopSpeaking);

  // Register Service Worker for Android PWA
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  // Initialize App
  if ('speechSynthesis' in window) {
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
  }

  getActiveSession();
  applySettingsToUI();
  renderMemoryList();
  renderChat();
  checkSystemHealth();
})();
