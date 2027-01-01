require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const expressListRoutes = require('express-list-routes');

const authRoutes = require('./routes/authRoutes');
const iotRoutes = require('./routes/iotRoutes'); 
const adminRoutes = require('./routes/adminRoutes');
const userRoutes = require('./routes/userRoutes'); 
const transactionRoutes = require('./routes/transactionRoutes');
const startHeartbeatWorker = require('./cron/heartbeatWorker'); 

const app = express();

app.set('trust proxy', 1); 

app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use((req, res, next) => {
    console.log(`[API HIT] ${req.method} ${req.url}`);
    next();
});

app.use('/api/auth', authRoutes);
app.use('/api/mesin', iotRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/transaksi', transactionRoutes);
app.use('/api/user', userRoutes);

startHeartbeatWorker();

const PORT = process.env.PORT || 8000;
app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 API jalan di http://localhost:${PORT}`);
    console.log(`📡 Akses lokal ESP32 (hotspot): http://192.168.137.1:${PORT}/api`);
    
    console.log("=== DAFTAR ROUTE API ===");
    console.log(expressListRoutes(app));
});