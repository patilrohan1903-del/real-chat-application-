const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const db = require('./db');

const app = express();
const server = http.createServer(app);

const JWT_SECRET = 'vartalap_secret_key_2024_change_in_production';
const PORT = 3000;

// Middleware
app.use(cors());
app.use(express.json());

// Ensure uploads directory exists
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

// Serve uploaded files
app.use('/uploads', express.static(uploadsDir));

// Configure multer for uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.webm';
    const name = `voice-${Date.now()}${ext}`;
    cb(null, name);
  }
});
const upload = multer({ storage });

// Serve static client files
app.use(express.static(path.join(__dirname, '..', 'client')));

// ─── AUTH MIDDLEWARE ──────────────────────────────────────────────
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Access denied' });

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch {
    return res.status(403).json({ error: 'Invalid token' });
  }
}

// ─── REST ENDPOINTS ──────────────────────────────────────────────

// Register
app.post('/api/register', (req, res) => {
  try {
    const { firstName, lastName, email, password } = req.body;

    if (!firstName || !lastName || !email || !password) {
      return res.status(400).json({ error: 'All fields are required' });
    }

    // Check if user exists
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      return res.status(409).json({ error: 'Email already registered' });
    }

    const password_hash = bcrypt.hashSync(password, 10);
    const result = db.prepare(
      'INSERT INTO users (firstName, lastName, email, password_hash) VALUES (?, ?, ?, ?)'
    ).run(firstName, lastName, email, password_hash);

    const token = jwt.sign(
      { id: result.lastInsertRowid, email, firstName, lastName },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.status(201).json({
      token,
      user: { id: result.lastInsertRowid, firstName, lastName, email }
    });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Login
app.post('/api/login', (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password required' });
    }

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    if (!bcrypt.compareSync(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const token = jwt.sign(
      { id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      token,
      user: { id: user.id, firstName: user.firstName, lastName: user.lastName, email: user.email }
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get all users (excluding current user)
app.get('/api/users', authenticateToken, (req, res) => {
  try {
    const users = db.prepare(
      'SELECT id, firstName, lastName, email FROM users WHERE id != ? ORDER BY firstName, lastName'
    ).all(req.user.id);
    res.json(users);
  } catch (err) {
    console.error('Get users error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get messages between two users
app.get('/api/messages/:userId', authenticateToken, (req, res) => {
  try {
    const otherUserId = parseInt(req.params.userId);
    const messages = db.prepare(`
      SELECT m.*, 
             s.firstName as senderFirstName, s.lastName as senderLastName,
             r.firstName as receiverFirstName, r.lastName as receiverLastName
      FROM messages m
      JOIN users s ON m.sender_id = s.id
      JOIN users r ON m.receiver_id = r.id
      WHERE (m.sender_id = ? AND m.receiver_id = ?)
         OR (m.sender_id = ? AND m.receiver_id = ?)
      ORDER BY m.timestamp ASC
      LIMIT 500
    `).all(req.user.id, otherUserId, otherUserId, req.user.id);
    res.json(messages);
  } catch (err) {
    console.error('Get messages error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─── SOCKET.IO ───────────────────────────────────────────────────

const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

// Track online users: userId → Set of socketIds
const onlineUsers = new Map();

io.use((socket, next) => {
  const token = socket.handshake.auth.token;
  if (!token) return next(new Error('Authentication error'));

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    socket.user = decoded;
    next();
  } catch {
    next(new Error('Authentication error'));
  }
});

io.on('connection', (socket) => {
  const userId = socket.user.id;
  console.log(`✅ ${socket.user.firstName} ${socket.user.lastName} connected (socket: ${socket.id})`);

  // Add to online users
  if (!onlineUsers.has(userId)) {
    onlineUsers.set(userId, new Set());
  }
  onlineUsers.get(userId).add(socket.id);

  // Broadcast updated online list
  broadcastOnlineUsers();

  // Handle incoming message
  socket.on('send_message', (data) => {
    const { receiverId, content } = data;
    if (!receiverId || !content || !content.trim()) return;

    // Save to database
    const result = db.prepare(
      'INSERT INTO messages (sender_id, receiver_id, content) VALUES (?, ?, ?)'
    ).run(userId, receiverId, content.trim());

    const message = {
      id: result.lastInsertRowid,
      sender_id: userId,
      receiver_id: receiverId,
      content: content.trim(),
      timestamp: new Date().toISOString(),
      senderFirstName: socket.user.firstName,
      senderLastName: socket.user.lastName
    };

    // Send to receiver if online
    const receiverSockets = onlineUsers.get(receiverId);
    if (receiverSockets) {
      receiverSockets.forEach(sid => {
        io.to(sid).emit('receive_message', message);
      });
    }

    // Send confirmation back to sender
    socket.emit('message_sent', message);
  });

  // Handle message delete notification from API
  socket.on('message_deleted', (data) => {
    if (!data || !data.receiverId || !data.messageId) return;
    const receiverSockets = onlineUsers.get(data.receiverId);
    if (receiverSockets) {
      receiverSockets.forEach(sid => {
        io.to(sid).emit('message_deleted', { messageId: data.messageId });
      });
    }
  });

  // Handle typing indicator
  socket.on('typing', (data) => {
    const receiverSockets = onlineUsers.get(data.receiverId);
    if (receiverSockets) {
      receiverSockets.forEach(sid => {
        io.to(sid).emit('user_typing', { userId, firstName: socket.user.firstName });
      });
    }
  });

  socket.on('stop_typing', (data) => {
    const receiverSockets = onlineUsers.get(data.receiverId);
    if (receiverSockets) {
      receiverSockets.forEach(sid => {
        io.to(sid).emit('user_stop_typing', { userId });
      });
    }
  });

  // Handle disconnect
  socket.on('disconnect', () => {
    console.log(`❌ ${socket.user.firstName} ${socket.user.lastName} disconnected`);
    const sockets = onlineUsers.get(userId);
    if (sockets) {
      sockets.delete(socket.id);
      if (sockets.size === 0) {
        onlineUsers.delete(userId);
      }
    }
    broadcastOnlineUsers();
  });
});

function broadcastOnlineUsers() {
  const onlineIds = Array.from(onlineUsers.keys());
  io.emit('online_users', onlineIds);
}

// Delete a message
app.delete('/api/messages/:messageId', authenticateToken, (req, res) => {
  try {
    const messageId = Number(req.params.messageId);
    if (!Number.isInteger(messageId) || messageId <= 0) {
      return res.status(400).json({ error: 'Invalid message id' });
    }

    const message = db.prepare('SELECT sender_id, receiver_id FROM messages WHERE id = ?').get(messageId);
    if (!message) return res.status(404).json({ error: 'Message not found' });

    const userId = Number(req.user.id);
    if (message.sender_id !== userId && message.receiver_id !== userId) {
      return res.status(403).json({ error: 'Not authorized to delete this message' });
    }

    db.prepare('DELETE FROM messages WHERE id = ?').run(messageId);

    // Notify the other participant if they are online
    const otherId = message.sender_id === userId ? message.receiver_id : message.sender_id;
    const otherSockets = onlineUsers.get(otherId);
    if (otherSockets) {
      otherSockets.forEach(sid => {
        io.to(sid).emit('message_deleted', { messageId });
      });
    }

    res.json({ success: true, messageId });
  } catch (err) {
    console.error('Delete message error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Allow delete payload via body when the route is called with JSON instead of a URL param.
app.delete('/api/messages', authenticateToken, (req, res) => {
  try {
    const messageId = Number(req.body.messageId);
    if (!Number.isInteger(messageId) || messageId <= 0) {
      return res.status(400).json({ error: 'Invalid message id' });
    }

    const message = db.prepare('SELECT sender_id, receiver_id FROM messages WHERE id = ?').get(messageId);
    if (!message) return res.status(404).json({ error: 'Message not found' });

    const userId = Number(req.user.id);
    if (message.sender_id !== userId && message.receiver_id !== userId) {
      return res.status(403).json({ error: 'Not authorized to delete this message' });
    }

    db.prepare('DELETE FROM messages WHERE id = ?').run(messageId);

    const otherId = message.sender_id === userId ? message.receiver_id : message.sender_id;
    const otherSockets = onlineUsers.get(otherId);
    if (otherSockets) {
      otherSockets.forEach(sid => {
        io.to(sid).emit('message_deleted', { messageId });
      });
    }

    res.json({ success: true, messageId });
  } catch (err) {
    console.error('Delete message error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Upload audio (voice message)
app.post('/api/upload-audio', authenticateToken, upload.single('audio'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const url = `/uploads/${req.file.filename}`;
    res.json({ url });
  } catch (err) {
    console.error('Upload audio error:', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// ─── START SERVER ────────────────────────────────────────────────
server.listen(PORT, () => {
  console.log(`
  ╔══════════════════════════════════════╗
  ║     🟡 VartalaP Server Running      ║
  ║     http://localhost:${PORT}            ║
  ╚══════════════════════════════════════╝
  `);
});
