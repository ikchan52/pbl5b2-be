const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const authMiddleware = require('../middlewares/authMiddleware');

router.post('/login', authController.login);
router.post('/register', authController.register);
router.post('/login-google', authController.loginGoogle);

// Route yang dilindungi middleware (wajib bawa token)
router.put('/user/profile/update', authMiddleware, authController.updateProfile);
router.put('/user/change-password', authMiddleware, authController.changePassword);

module.exports = router;