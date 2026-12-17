const express = require('express');
const router = express.Router();
const transactionController = require('../controllers/transactionController');
const authMiddleware = require('../middlewares/authMiddleware');

router.get('/', authMiddleware, transactionController.getTransaksi);
router.post('/create', authMiddleware, transactionController.createTransaksi);
router.get('/:orderId/status', authMiddleware, transactionController.cekStatus);
router.post('/hapus', authMiddleware, transactionController.hapus);

router.post('/webhook', transactionController.webhookMidtrans);

router.post('/simpan', authMiddleware, transactionController.simpan);

module.exports = router;