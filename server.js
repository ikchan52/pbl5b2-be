require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const expressListRoutes = require('express-list-routes'); // 1. Import library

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
app.listen(PORT, () => {
    console.log(`🚀 API AquaHub jalan keren di http://localhost:${PORT}`);
    
    // 2. Cetak daftar route untuk kebutuhan screenshot UTS
    console.log("=== DAFTAR ROUTE API ===");
    console.log(expressListRoutes(app));
});