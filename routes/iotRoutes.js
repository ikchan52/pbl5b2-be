const express = require('express');
const router = express.Router();
const iotController = require('../controllers/iotController');
const iotLimiter = require('../middlewares/iotLimiter');

router.use(iotLimiter);

router.post('/ping', iotController.ping);
router.post('/mesin/ping', iotController.ping);
router.post('/mesin/mesin/ping', iotController.ping);

router.post('/check-voucher', iotController.checkVoucher);
router.post('/refill-logs', iotController.refillLogs);
router.post('/admin-refill', iotController.adminRefill);

module.exports = router;