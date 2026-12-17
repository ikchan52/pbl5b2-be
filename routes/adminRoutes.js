const express = require('express');
const router = express.Router();
const adminController = require('../controllers/adminController');
const authMiddleware = require('../middlewares/authMiddleware');
const roleMiddleware = require('../middlewares/roleMiddleware');


router.use(authMiddleware);
router.use(roleMiddleware('admin'));

router.get('/dashboard', adminController.getDashboard);
router.post('/profile/update', adminController.updateProfile);
router.get('/logs', adminController.getLogs);
router.delete('/logs', adminController.clearLogs);
router.get('/vouchers', adminController.getVouchers);

router.route('/machines')
    .get(adminController.getMachines)
    .post(adminController.createMachine);
router.route('/machines/:id')
    .get(adminController.getMachineById)
    .put(adminController.updateMachine)
    .delete(adminController.deleteMachine);

router.get('/transactions', adminController.getTransactions);

router.route('/users')
    .get(adminController.getUsers)
    .post(adminController.createUser);
router.route('/users/:id')
    .put(adminController.updateUser)
    .delete(adminController.deleteUser);

router.route('/water_inventory')
    .get(adminController.getWaterInventory)
    .post(adminController.createWaterInventory);
router.route('/water_inventory/:id')
    .put(adminController.updateWaterInventory)
    .delete(adminController.deleteWaterInventory);

module.exports = router;