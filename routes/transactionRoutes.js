const express = require('express');
const router = express.Router();
const transactionController = require('../controllers/transactionController');
const authMiddleware = require('../middlewares/authMiddleware');

// FIX: Wajib pakai authMiddleware agar req.user.id untuk proteksi IDOR terbaca
router.get('/', authMiddleware, transactionController.getTransaksi);
router.post('/hapus', authMiddleware, transactionController.hapus);

// Rute ini dibiarkan tanpa middleware JWT agar Webhook Midtrans bisa masuk
// (Jika ini murni ditembak dari aplikasi Flutter, lu bisa tambahkan authMiddleware juga)
router.post('/simpan', transactionController.simpan);

module.exports = router;