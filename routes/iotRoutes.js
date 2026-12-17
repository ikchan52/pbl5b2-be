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

router.post('/point/start', iotController.startPointSession);
router.post('/mesin/point/start', iotController.startPointSession);

router.post('/point/status', iotController.getPointStatus);
router.post('/mesin/point/status', iotController.getPointStatus);

router.post('/point/deposit', iotController.depositBottle);
router.post('/mesin/point/deposit', iotController.depositBottle);

router.post('/point/stop', iotController.stopPointSession);
router.post('/mesin/point/stop', iotController.stopPointSession);

module.exports = router;