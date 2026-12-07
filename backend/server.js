require('dotenv').config();
const express = require('express');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');

const app = express();
const server = http.createServer(app);
const allowedOrigins = process.env.FRONTEND_URL ? process.env.FRONTEND_URL.split(',') : ['http://localhost:5173'];

// CORS: allow exact matches + Vercel preview deployments
const corsOptions = {
  origin: (origin, callback) => {
    // Allow requests with no origin (mobile apps, curl, etc.)
    if (!origin) return callback(null, true);
    // Allow exact matches from FRONTEND_URL
    if (allowedOrigins.includes(origin)) return callback(null, true);
    // Allow Vercel preview deployments (*.vercel.app)
    if (/\.vercel\.app$/.test(origin)) return callback(null, true);
    callback(new Error('Not allowed by CORS'));
  },
  credentials: true
};

const io = new Server(server, { cors: corsOptions });

// Security
app.use(helmet());
app.use(morgan('dev'));
app.use(rateLimit({ windowMs: 15 * 60 * 1000, max: 300 }));
app.use(cors(corsOptions));
app.use(express.json({ limit: '15mb' }));

// Health check with env diagnostics
app.get('/api/health', (req, res) => res.json({
  status: 'ok',
  timestamp: new Date().toISOString(),
  env: {
    SUPABASE_URL: !!process.env.SUPABASE_URL,
    SUPABASE_SERVICE_KEY: !!process.env.SUPABASE_SERVICE_KEY,
    JWT_SECRET: !!process.env.JWT_SECRET,
    GROQ_API_KEY: !!process.env.GROQ_API_KEY,
    FRONTEND_URL: process.env.FRONTEND_URL || '(not set)',
    NODE_ENV: process.env.NODE_ENV || '(not set)',
  }
}));

// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/resume', require('./routes/resume'));
app.use('/api/linkedin', require('./routes/linkedin'));
app.use('/api/jobs', require('./routes/jobs'));
app.use('/api/interview', require('./routes/interview'));
app.use('/api/dashboard', require('./routes/dashboard'));
app.use('/api/tutor', require('./routes/tutor'));
app.use('/api/roadmap', require('./routes/roadmap'));
app.use('/api/quiz', require('./routes/quiz'));
app.use('/api/tts', require('./routes/tts'));
app.use('/api/salary', require('./routes/salary'));
app.use('/api/ranking', require('./routes/ranking'));
app.use('/api/resume-improver', require('./routes/resumeImprover'));
app.use('/api/github', require('./routes/github'));
app.use('/api/messages', require('./routes/messages'));
app.use('/api/notifications', require('./routes/notifications'));

// Authenticate the socket before it can join any private room.
const jwt = require('jsonwebtoken');
const { getUserProfile } = require('./services/authService');
const supabase = require('./db/supabase');
io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    if (typeof token !== 'string' || !process.env.JWT_SECRET) return next(new Error('Authentication required'));
    const { userId } = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    const user = await getUserProfile(userId);
    if (!user || user.id !== userId) return next(new Error('Authentication required'));
    socket.data.userId = user.id;
    next();
  } catch { next(new Error('Authentication required')); }
});

io.on('connection', (socket) => {
  socket.join(`user_${socket.data.userId}`);
  // Interview ownership is verified on each join and event.
  const owned = async (id) => {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return false;
    try {
      const { data, error } = await supabase.from('interview_sessions').select('id')
        .eq('id', id).eq('candidate_id', socket.data.userId).maybeSingle();
      return !error && !!data;
    } catch { return false; }
  };
  const room = id => `interview_${id}`;
  socket.on('join_interview', async id => {
    if (await owned(id)) socket.join(room(id));
  });
  const handle = (event, callback) => socket.on(event, async data => {
    if (data && await owned(data.sessionId)) callback(data, room(data.sessionId));
  });
  handle('eye_drift', (data, target) => {
    io.to(target).emit('integrity_event', {type: 'eye_drift', timestamp: Date.now(), duration: data.duration});
  });
  handle('tab_switch', (_data, target) => {
    io.to(target).emit('integrity_event', {type: 'tab_switch', timestamp: Date.now()});
  });
  handle('answer_submitted', (_data, target) => io.to(target).emit('processing', true));
  handle('evaluation_done', (data, target) => io.to(target).emit('next_question', data));
});

app.set('io', io);

// Global error handler — return JSON instead of Express 5 default HTML
app.use((err, req, res, _next) => {
  console.error('Unhandled error:', err.message || err);
  const status = err.status || err.statusCode || 500;
  res.status(status).json({ error: err.message || 'Internal server error' });
});

server.listen(process.env.PORT || 5000, () =>
  console.log(`CareerBridge API ready on port ${process.env.PORT || 5000}`)
);
