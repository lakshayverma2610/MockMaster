export class CollaborationEngine {
    constructor(roomId, username) {
        this.roomId = roomId;
        this.username = username;
        this.socket = null;
        
        // Whiteboard state
        this.wbContext = null;
        this.wbIsDrawing = false;
        this.wbLastX = 0;
        this.wbLastY = 0;
        
        // AI State
        this.aiState = 'ready';
        this.aiTimeout = null;
        
        this.onShowToast = null; // Injected from orchestrator
        this.onAICoachStateChange = null;
    }

    connectSocket() {
        if (!window.io) {
            console.error("Socket.io not loaded");
            return;
        }
        // Initialize global socket to preserve any backend dependencies
        window.socket = io({ transports: ['websocket'] });
        this.socket = window.socket;
        
        this.socket.on('connect', () => {
            console.log("Collab Engine: Socket Connected");
            this.socket.emit('join', { room: this.roomId });
        });
        
        this.setupListeners();
    }

    setupListeners() {
        if (!this.socket) return;
        
        // Chat
        this.socket.on('new_message', (data) => {
            if (data.is_ai) {
                this.resetAICoach();
                const target = document.getElementById('nudge-text');
                if (target) target.innerText = data.content;
                const overlay = document.getElementById('ai-nudge-overlay');
                if (overlay) overlay.style.display = 'block';
            }
            const list = document.getElementById('chat-list');
            if (list) {
                const el = document.createElement('div');
                el.className = 'chat-message' + (data.is_ai ? ' ai-message' : '');
                const timeStr = data.time || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                const msgContent = data.content || data.message || '';
                el.innerHTML = `<b>${data.user_name || 'User'}</b> <span style="font-size:0.7rem; color:#aaa; margin-left:6px;">${timeStr}</span><br>${msgContent}`;
                list.appendChild(el);
                list.scrollTop = list.scrollHeight;
            }
        });

        // AI Nudge / Bot message
        const handleBotMsg = (data) => {
            this.resetAICoach();
            const text = data.text || data.content || '';
            const target = document.getElementById('nudge-text');
            if (target) target.innerText = text;
            const overlay = document.getElementById('ai-nudge-overlay');
            if (overlay) overlay.style.display = 'block';
        };
        this.socket.on('ai_nudge', handleBotMsg);
        this.socket.on('bot_message', handleBotMsg);

        // Reactions
        this.socket.on('new_reaction', (data) => {
            this.renderRemoteReaction(data.user_name, data.emoji);
        });

        // Whiteboard
        const renderDraw = (data) => {
            if (!this.wbContext) return;
            const canvas = this.wbContext.canvas;
            const w = canvas.width; const h = canvas.height;
            this.wbContext.beginPath();
            this.wbContext.moveTo(data.x0 * w, data.y0 * h);
            this.wbContext.lineTo(data.x1 * w, data.y1 * h);
            this.wbContext.strokeStyle = data.color;
            this.wbContext.lineWidth = data.width;
            this.wbContext.lineCap = 'round';
            this.wbContext.stroke();
        };

        this.socket.on('whiteboard_draw', renderDraw);

        this.socket.on('whiteboard_history', (data) => {
            if (data && data.history && Array.isArray(data.history)) {
                data.history.forEach(d => renderDraw(d));
            }
        });

        this.socket.on('whiteboard_clear', () => {
            if (this.wbContext) {
                this.wbContext.fillStyle = '#ffffff';
                this.wbContext.fillRect(0, 0, this.wbContext.canvas.width, this.wbContext.canvas.height);
            }
        });

        const leaveAndRedirect = () => {
            if (window.meetingEngine) window.meetingEngine.disconnect();
            window.location.href = '/my-breakout-reports';
        };

        this.socket.on('meeting_ended', leaveAndRedirect);
        this.socket.on('execute_host_command', (data) => {
            if (data.command === 'end_meeting') {
                leaveAndRedirect();
            }
        });
    }

    sendChat(text) {
        if (!this.socket || !text.trim()) return;
        const now = new Date();
        const timeStr = now.getHours().toString().padStart(2, '0') + ':' + now.getMinutes().toString().padStart(2, '0');
        const payload = { room: this.roomId, text: text, message: text, user_name: this.username, time: timeStr, recipient_type: 'everyone' };
        this.socket.emit('message', payload);
    }

    sendReaction(emoji) {
        // Render locally instantly
        this.renderRemoteReaction(this.username, emoji);
        if (this.socket) {
            this.socket.emit('reaction', { room: this.roomId, emoji: emoji, user_name: this.username });
        }
    }

    renderRemoteReaction(identity, emoji) {
        // Try local video first, then remote
        let targetCard = document.getElementById('local-video-card'); // fallback
        // If there's a specific data attribute or ID mapped to identity, find it
        // We will just drop it randomly on screen if target not found for simplicity in decoupling
        
        const el = document.createElement('div');
        el.className = 'floating-emoji';
        el.innerText = emoji;
        el.style.position = 'absolute';
        el.style.left = Math.random() * 80 + 10 + '%';
        el.style.bottom = '10%';
        el.style.fontSize = '2rem';
        el.style.zIndex = '9999';
        
        if (targetCard) {
            targetCard.appendChild(el);
            setTimeout(() => { if(el.parentElement) el.parentElement.removeChild(el); }, 2000);
        } else {
            document.body.appendChild(el);
            setTimeout(() => el.remove(), 2000);
        }
    }

    requestAICoach() {
        if (this.aiState === 'analyzing') return;
        this.aiState = 'analyzing';
        
        if (this.onAICoachStateChange) this.onAICoachStateChange('analyzing');
        
        if (this.socket) {
            this.socket.emit('request_nudge', { room: this.roomId, user_name: this.username });
        }
        
        this.aiTimeout = setTimeout(() => {
            if (this.aiState === 'analyzing') {
                if (this.onShowToast) this.onShowToast("AI Coach is currently unavailable.", true);
                this.resetAICoach();
            }
        }, 10000);
    }

    resetAICoach() {
        this.aiState = 'ready';
        if (this.aiTimeout) clearTimeout(this.aiTimeout);
        if (this.onAICoachStateChange) this.onAICoachStateChange('ready');
    }

    // Lazy load whiteboard
    initWhiteboard(canvasElement) {
        canvasElement.style.background = '#ffffff';
        if (this.wbContext) return; // Already initialized
        this.wbContext = canvasElement.getContext('2d');
        
        // Fill white background initially
        this.wbContext.fillStyle = '#ffffff';
        this.wbContext.fillRect(0, 0, canvasElement.width, canvasElement.height);

        if (this.socket) {
            this.socket.emit('request_whiteboard_sync', { room: this.roomId });
        }
        
        const getCoords = (e) => {
            const r = canvasElement.getBoundingClientRect();
            if (e.touches && e.touches.length > 0) {
                return { x: e.touches[0].clientX - r.left, y: e.touches[0].clientY - r.top };
            }
            return { x: e.clientX - r.left, y: e.clientY - r.top };
        };

        const drawStart = (e) => {
            this.wbIsDrawing = true;
            const c = getCoords(e);
            this.wbLastX = c.x; this.wbLastY = c.y;
        };

        const drawMove = (e) => {
            if (!this.wbIsDrawing) return;
            e.preventDefault(); // Prevent scroll on touch
            const c = getCoords(e);
            
            this.wbContext.beginPath();
            this.wbContext.moveTo(this.wbLastX, this.wbLastY);
            this.wbContext.lineTo(c.x, c.y);
            this.wbContext.strokeStyle = window.wbColor || 'black';
            this.wbContext.lineWidth = window.wbColor === 'white' ? 20 : 3;
            this.wbContext.lineCap = 'round';
            this.wbContext.stroke();
            
            if (this.socket) {
                this.socket.emit('whiteboard_draw', {
                    room: this.roomId,
                    x0: this.wbLastX / canvasElement.width, y0: this.wbLastY / canvasElement.height,
                    x1: c.x / canvasElement.width, y1: c.y / canvasElement.height,
                    color: this.wbContext.strokeStyle,
                    width: this.wbContext.lineWidth
                });
            }
            this.wbLastX = c.x; this.wbLastY = c.y;
        };

        const drawEnd = () => { this.wbIsDrawing = false; };

        canvasElement.addEventListener('mousedown', drawStart);
        canvasElement.addEventListener('mousemove', drawMove);
        window.addEventListener('mouseup', drawEnd);
        
        canvasElement.addEventListener('touchstart', drawStart, {passive: false});
        canvasElement.addEventListener('touchmove', drawMove, {passive: false});
        window.addEventListener('touchend', drawEnd);
    }
    
    clearWhiteboard() {
        if (this.wbContext) {
            this.wbContext.fillStyle = '#ffffff';
            this.wbContext.fillRect(0, 0, this.wbContext.canvas.width, this.wbContext.canvas.height);
            if (this.socket) this.socket.emit('whiteboard_clear', { room: this.roomId });
        }
    }
}
