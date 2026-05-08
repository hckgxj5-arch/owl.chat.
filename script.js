const API_CONFIG = {
    baseUrl: "http://127.0.0.1:5000",
    model: "llama3.2"
};

let currentChat = [];
let currentChatId = null;
let currentChatTitle = "";
let isTyping = false;
let currentUser = null;
let authToken = localStorage.getItem("wan_token") || "";

document.addEventListener("DOMContentLoaded", async () => {
    bindUiEvents();
    await restoreSession();
    setAuthUi();
});

// ==========================================
// 📤 SEND MESSAGE
// ==========================================
async function sendMessage() {
    const input = document.getElementById("messageInput");
    const message = input.value.trim();

    if (!message || isTyping) return;
    if (!authToken) {
        alert("Сначала войди в аккаунт, чтобы отправлять сообщения.");
        handleSignUp(false);
        return;
    }

    document.getElementById("welcomeScreen").style.display = "none";
    document.getElementById("chatMessages").classList.add("active");

    addMessage("user", message);

    if (currentChat.length === 0) {
        currentChatTitle = message.length > 25 ? message.slice(0, 25) + "..." : message;
        updateChatTitleInSidebar();
    }

    input.value = "";
    showTypingIndicator();
    isTyping = true;

    try {
        const response = await fetchOllamaAPI(message);
        removeTypingIndicator();
        addMessage("assistant", response.reply);
        currentChatId = response.chat_id || currentChatId;

        currentChat.push(
            { role: "user", content: message },
            { role: "assistant", content: response.reply }
        );
        await loadChats();
    } catch (error) {
        console.error("API Error:", error);
        removeTypingIndicator();
        addMessage("assistant", "Ошибка: " + (error.message || "не удалось получить ответ."));
    }

    isTyping = false;
}

async function fetchOllamaAPI(message) {
    const response = await fetch(`${API_CONFIG.baseUrl}/api/chat`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({
            message,
            chat_id: currentChatId,
            model: API_CONFIG.model
        })
    });

    if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error || "Server error");
    }

    return response.json();
}

// ==========================================
// 🎨 UI HELPERS
// ==========================================
function addMessage(role, content) {
    const container = document.getElementById("chatMessages");
    const msgDiv = document.createElement("div");
    msgDiv.className = `message ${role}`;

    const time = new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });

    const avatarHTML = role === "user"
        ? '<div class="message-avatar">👤</div>'
        : '<div class="message-avatar"><img src="owl.svg" alt="AI" class="message-avatar-img"></div>';

    msgDiv.innerHTML = `
        ${avatarHTML}
        <div class="message-content">
            <div class="message-text">${escapeHtml(content)}</div>
            <div class="message-time">${time}</div>
        </div>
    `;

    container.appendChild(msgDiv);
    container.scrollTop = container.scrollHeight;
}

function showTypingIndicator() {
    const container = document.getElementById("chatMessages");
    const typingDiv = document.createElement("div");
    typingDiv.className = "message assistant";
    typingDiv.id = "typingIndicator";
    typingDiv.innerHTML = `
        <div class="message-avatar">📚</div>
        <div class="message-content">
            <div class="typing-indicator">
                <span></span><span></span><span></span>
            </div>
        </div>
    `;
    container.appendChild(typingDiv);
    container.scrollTop = container.scrollHeight;
}

function removeTypingIndicator() {
    const indicator = document.getElementById("typingIndicator");
    if (indicator) indicator.remove();
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function updateChatTitleInSidebar() {
    const activeChatItem = document.querySelector(".chat-item.active span");
    if (activeChatItem && currentChatTitle) {
        activeChatItem.textContent = currentChatTitle;
    }
}

// ==========================================
// 💾 CHAT MANAGEMENT
// ==========================================
function startNewChat() {
    currentChat = [];
    currentChatId = null;
    currentChatTitle = "";

    document.getElementById("chatMessages").innerHTML = "";
    document.getElementById("chatMessages").classList.remove("active");
    document.getElementById("welcomeScreen").style.display = "flex";

    const chatItem = document.createElement("div");
    chatItem.className = "chat-item active";
    chatItem.innerHTML = `<span>New Chat</span><button class="menu-dots">⋮</button>`;
    chatItem.onclick = function () { loadChat(this); };

    const section = document.querySelector(".history-section");
    section.insertBefore(chatItem, section.children[1]);

    document.querySelectorAll(".chat-item").forEach((item) => {
        if (item !== chatItem) item.classList.remove("active");
    });
}

async function loadChat(element) {
    document.querySelectorAll(".chat-item").forEach((item) => item.classList.remove("active"));
    element.classList.add("active");

    const chatId = element.dataset.chatId;
    if (!chatId) return;

    const response = await authFetch(`/api/chats/${chatId}/messages`);
    const data = await response.json();
    currentChatId = Number(chatId);
    currentChat = data.messages || [];

    const messagesContainer = document.getElementById("chatMessages");
    messagesContainer.innerHTML = "";
    currentChat.forEach((msg) => addMessage(msg.role, msg.content));
    messagesContainer.classList.add("active");
    document.getElementById("welcomeScreen").style.display = "none";
}

async function clearHistory() {
    if (confirm("Are you sure you want to clear all chat history?")) {
        if (authToken) {
            await authFetch("/api/chats", { method: "DELETE" });
            await loadChats();
        }
        currentChat = [];
        currentChatId = null;
        document.querySelector(".history-section").innerHTML = `
            <div class="section-title">Today</div>
            <div class="chat-item active" onclick="loadChat(this)">
                <span>New Chat</span><button class="menu-dots">⋮</button>
            </div>`;
        startNewChat();
    }
}

// ==========================================
// 🌐 REAL INTERNET SEARCH
// ==========================================
async function searchInternet() {
    const query = prompt("Enter your search query:");
    if (!query) return;
    
    addMessage("assistant", `🔍 Searching the internet for "${query}"...`);
    
    try {
        const response = await fetch(`https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_redirect=1&no_html=1&skip_disambig=1`);
        const data = await response.json();
        
        let result = `**Search Results for "${query}":**\n\n`;
        
        if (data.AbstractText) {
            result += `📌 ${data.AbstractText}\n\nSource: ${data.AbstractSource}\n`;
        }
        if (data.RelatedTopics?.length > 0) {
            result += `\n**Related Topics:**\n`;
            data.RelatedTopics.slice(0, 5).forEach((topic, i) => {
                if (topic.Text) result += `${i + 1}. ${topic.Text}\n`;
            });
        }
        if (data.Results?.length > 0) {
            result += `\n**Top Results:**\n`;
            data.Results.slice(0, 3).forEach((item, i) => {
                result += `${i + 1}. [${item.Text}](${item.FirstURL})\n`;
            });
        }
        result += `\n\n[Open full search results](https://duckduckgo.com/?q=${encodeURIComponent(query)})`;
        addMessage("assistant", result);
    } catch (error) {
        window.open(`https://duckduckgo.com/?q=${encodeURIComponent(query)}`, "_blank");
        addMessage("assistant", `Opened search results for "${query}" in a new tab.`);
    }
}

// ==========================================
// 🎨 REAL IMAGE GENERATION
// ==========================================
async function generateRealImage() {
    const prompt = document.getElementById("imagePrompt")?.value.trim();
    if (!prompt) { alert("Please enter a description for the image"); return; }

    const resultDiv = document.getElementById("imageResult");
    if (resultDiv) resultDiv.innerHTML = '<div class="loading-spinner"></div>';
    
    try {
        const encodedPrompt = encodeURIComponent(prompt + " --ar 16:9");
        const imageUrl = `https://image.pollinations.ai/prompt/${encodedPrompt}?width=1024&height=768&nologo=true`;
        const img = new Image();
        img.onload = () => { if (resultDiv) { resultDiv.innerHTML = ''; resultDiv.appendChild(img); }};
        img.onerror = () => { if (resultDiv) resultDiv.innerHTML = '<p style="color:#ef4444;">Error generating image.</p>'; };
        img.src = imageUrl;
    } catch (error) {
        console.error("Image generation error:", error);
        if (resultDiv) resultDiv.innerHTML = '<p style="color:#ef4444;">Error: ' + error.message + '</p>';
    }
}

function generateImage() { showImageGenerator(); }

// ==========================================
// 🔬 DEEP RESEARCH
// ==========================================
async function deepResearch() {
    const query = prompt("Enter your research topic:");
    if (!query) return;
    
    addMessage("assistant", `🔬 Starting deep research on "${query}"...`);
    
    try {
        const response = await fetch(`https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json`);
        const data = await response.json();
        let research = `**DEEP RESEARCH: ${query}**\n\n`;
        
        if (data.AbstractText) research += `📚 **Overview:**\n${data.AbstractText}\n\nSource: ${data.AbstractSource || 'Unknown'}\n\n`;
        if (data.RelatedTopics?.length > 0) {
            research += `**Key Points:**\n`;
            data.RelatedTopics.slice(0, 8).forEach(topic => { if (topic.Text) research += `• ${topic.Text}\n`; });
            research += '\n';
        }
        if (data.Results?.length > 0) {
            research += `\n**Resources:**\n`;
            data.Results.slice(0, 5).forEach((item, i) => { research += `${i + 1}. [${item.Text}](${item.FirstURL})\n`; });
        }
        research += `\n\n---\n*Research completed.*`;
        addMessage("assistant", research);
    } catch (error) {
        addMessage("assistant", "Deep research initiated. Check your browser for search results.");
        window.open(`https://duckduckgo.com/?q=${encodeURIComponent("in-depth " + query)}`, "_blank");
    }
}

// ==========================================
// 🎯 TAB SWITCHING
// ==========================================
function showImageGenerator() {
    const els = {
        welcome: document.getElementById('welcomeScreen'),
        messages: document.getElementById('chatMessages'),
        input: document.querySelector(".input-container"),
        image: document.getElementById("imageGeneratorSection")
    };
    if (els.welcome) els.welcome.style.display = 'none';
    if (els.messages) els.messages.style.display = 'none';
    if (els.input) els.input.style.display = 'none';
    if (els.image) els.image.style.display = 'flex';
    
    document.querySelectorAll(".nav-btn").forEach((btn) => btn.classList.remove("active"));
    const nav = document.querySelectorAll(".nav-btn");
    if (nav[1]) nav[1].classList.add("active");
}

function showChat() {
    const els = {
        welcome: document.getElementById('welcomeScreen'),
        messages: document.getElementById('chatMessages'),
        input: document.querySelector(".input-container"),
        image: document.getElementById("imageGeneratorSection")
    };
    if (els.image) els.image.style.display = "none";
    if (els.messages) {
        els.messages.style.display = "block";
        if (els.messages.children.length === 0 && els.welcome) els.welcome.style.display = "flex";
    }
    if (els.input) els.input.style.display = "block";

    document.querySelectorAll(".nav-btn").forEach((btn) => btn.classList.remove("active"));
    const nav = document.querySelectorAll(".nav-btn");
    if (nav[0]) nav[0].classList.add("active");
}

function showVideoGenerator() { alert("🎥 Video Generator\n\nThis feature will be available soon!"); }
function showMusicGenerator() { alert("🎵 Music Generator\n\nThis feature is coming soon!"); }
function showVoiceChat() { alert("🎙️ Voice Chat\n\nVoice interaction will be available soon!"); }

// ==========================================
// 🔍 SEARCH CHATS
// ==========================================
function searchChats() {
    const searchTerm = prompt("Enter chat name to search:");
    if (!searchTerm) return;
    const chatItems = document.querySelectorAll(".chat-item");
    let found = false;
    chatItems.forEach(item => {
        const text = item.querySelector("span")?.textContent.toLowerCase();
        if (text?.includes(searchTerm.toLowerCase())) {
            item.style.display = "flex";
            item.scrollIntoView({ behavior: 'smooth', block: 'center' });
            found = true;
        } else item.style.display = "none";
    });
    if (!found) { alert('No chats found matching "' + searchTerm + '"'); chatItems.forEach((item) => { item.style.display = "flex"; }); }
}

// ==========================================
// ⚙️ UPGRADE TO PRO
// ==========================================
function upgradeToPro() {
    alert("🎉 Thank you for your interest in Pro!\n\nPro features include:\n• Unlimited messages\n• Advanced AI models\n• Priority support\n\nThis is a demo project.");
}

// ==========================================
// 🔐 AUTH FUNCTIONS
// ==========================================
let isSignUpMode = false;

function handleSignUp(signUpMode = true) {
    isSignUpMode = signUpMode;
    const ids = ["modalTitle", "submitBtn", "switchText", "switchLink"];
    const textsA = ["Sign Up", "Create Account", "Already have an account?", "Sign In"];
    const textsB = ["Sign In", "Sign In", "Don't have an account?", "Sign Up"];
    const texts = isSignUpMode ? textsA : textsB;
    ids.forEach((id, i) => { const el = document.getElementById(id); if (el) el.textContent = texts[i]; });
    const modal = document.getElementById("authModal");
    if (modal) modal.style.display = "block";
}

async function handleLogout() {
    if (confirm("Are you sure you want to log out?")) {
        if (authToken) {
            try {
                await authFetch("/api/logout", { method: "POST" });
            } catch (_e) {
                // ignore
            }
        }
        localStorage.removeItem("wan_token");
        authToken = "";
        currentUser = null;
        currentChat = [];
        currentChatId = null;
        document.getElementById("chatMessages").innerHTML = "";
        document.getElementById("chatMessages").classList.remove("active");
        document.getElementById("welcomeScreen").style.display = "flex";
        await loadChats();
        setAuthUi();
    }
}

function closeModal() {
    const modal = document.getElementById("authModal");
    const form = document.getElementById("authForm");
    if (modal) modal.style.display = "none";
    if (form) form.reset();
}

function toggleAuthMode() {
    isSignUpMode = !isSignUpMode;
    const ids = ["modalTitle", "submitBtn", "switchText", "switchLink"];
    const textsA = ["Sign Up", "Create Account", "Already have an account?", "Sign In"];
    const textsB = ["Sign In", "Sign In", "Don't have an account?", "Sign Up"];
    const texts = isSignUpMode ? textsA : textsB;
    ids.forEach((id, i) => { const el = document.getElementById(id); if (el) el.textContent = texts[i]; });
}

async function handleAuth(event) {
    event.preventDefault();
    const username = document.getElementById("username")?.value.trim();
    const password = document.getElementById("password")?.value;
    if (!username || !password) {
        alert("Please fill in all fields");
        return;
    }

    const path = isSignUpMode ? "/api/register" : "/api/login";
    try {
        const response = await fetch(`${API_CONFIG.baseUrl}${path}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username, password })
        });
        const data = await response.json();
        if (!response.ok) {
            throw new Error(data.error || "Auth error");
        }
        authToken = data.token;
        currentUser = data.user;
        localStorage.setItem("wan_token", authToken);
        closeModal();
        setAuthUi();
        await loadChats();
    } catch (error) {
        alert(error.message || "Auth error");
    }
}

window.onclick = (event) => {
    const modal = document.getElementById("authModal");
    if (event.target === modal) closeModal();
};

function openSettings() {
    const newUrl = prompt("Enter API URL (leave empty for default):", API_CONFIG.baseUrl);
    if (newUrl !== null) {
        API_CONFIG.baseUrl = newUrl || "http://127.0.0.1:5000";
        alert(`API URL updated to: ${API_CONFIG.baseUrl}`);
    }
}

function bindUiEvents() {
    const messageInput = document.getElementById("messageInput");
    const modelSelect = document.getElementById("modelSelect");
    const chatSearch = document.getElementById("chatSearch");
    if (messageInput) {
        messageInput.addEventListener("keypress", (e) => {
            if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                sendMessage();
            }
        });
    }
    if (modelSelect) {
        modelSelect.addEventListener("change", (e) => {
            API_CONFIG.model = e.target.value;
        });
    }
    if (chatSearch) {
        chatSearch.addEventListener("input", (e) => {
            const q = e.target.value.toLowerCase();
            document.querySelectorAll(".chat-item").forEach((item) => {
                const text = item.querySelector("span")?.textContent?.toLowerCase() || "";
                item.style.display = text.includes(q) ? "flex" : "none";
            });
        });
    }
}

function setAuthUi() {
    const signBtn = document.querySelector(".auth-btn");
    const logoutBtn = document.querySelector(".auth-btn.logout");
    if (!signBtn || !logoutBtn) return;
    if (currentUser) {
        signBtn.textContent = currentUser.username;
        signBtn.onclick = null;
    } else {
        signBtn.textContent = "Sign Up";
        signBtn.onclick = () => handleSignUp(true);
    }
    logoutBtn.style.display = currentUser ? "inline-block" : "none";
}

async function restoreSession() {
    if (!authToken) {
        await loadChats();
        return;
    }
    try {
        const response = await authFetch("/api/me");
        const data = await response.json();
        currentUser = data.user;
        if (!currentUser) {
            localStorage.removeItem("wan_token");
            authToken = "";
        }
    } catch (_err) {
        localStorage.removeItem("wan_token");
        authToken = "";
        currentUser = null;
    }
    await loadChats();
}

async function loadChats() {
    const historyDiv = document.getElementById("chatHistory");
    if (!historyDiv) return;

    if (!authToken) {
        historyDiv.innerHTML = `
            <div class="history-section">
                <div class="section-title">Today</div>
                <div class="chat-item active" onclick="loadChat(this)">
                    <span>New Chat</span><button class="menu-dots">⋮</button>
                </div>
            </div>`;
        return;
    }

    try {
        const response = await authFetch("/api/chats");
        const data = await response.json();
        historyDiv.innerHTML = '<div class="history-section"><div class="section-title">Your Chats</div></div>';
        const section = historyDiv.querySelector(".history-section");

        const newChat = document.createElement("div");
        newChat.className = "chat-item";
        newChat.innerHTML = "<span>New Chat</span><button class='menu-dots'>⋮</button>";
        newChat.onclick = () => startNewChat();
        section.appendChild(newChat);

        (data.chats || []).forEach((chat) => {
            const item = document.createElement("div");
            item.className = "chat-item";
            item.dataset.chatId = String(chat.id);
            item.innerHTML = `<span>${escapeHtml(chat.title || "New Chat")}</span><button class="menu-dots">⋮</button>`;
            item.onclick = function () { loadChat(item); };
            section.appendChild(item);
        });
    } catch (error) {
        console.error("Unable to load chats:", error);
    }
}

async function authFetch(path, options = {}) {
    const headers = {
        ...(options.headers || {}),
        Authorization: `Bearer ${authToken}`
    };
    const response = await fetch(`${API_CONFIG.baseUrl}${path}`, { ...options, headers });
    if (response.status === 401) {
        localStorage.removeItem("wan_token");
        authToken = "";
        currentUser = null;
        setAuthUi();
    }
    return response;
}

window.sendMessage = sendMessage;
window.loadChat = loadChat;
window.startNewChat = startNewChat;
window.clearHistory = clearHistory;
window.handleSignUp = handleSignUp;
window.handleLogout = handleLogout;
window.closeModal = closeModal;
window.toggleAuthMode = toggleAuthMode;
window.handleAuth = handleAuth;
window.searchInternet = searchInternet;
window.generateImage = generateImage;
window.deepResearch = deepResearch;
window.showImageGenerator = showImageGenerator;
window.showChat = showChat;
window.showVideoGenerator = showVideoGenerator;
window.showMusicGenerator = showMusicGenerator;
window.showVoiceChat = showVoiceChat;
window.upgradeToPro = upgradeToPro;
window.searchChats = searchChats;
window.openSettings = openSettings;
window.updateChatTitleInSidebar = updateChatTitleInSidebar;
window.generateRealImage = generateRealImage;