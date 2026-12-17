const rateLimit = require('express-rate-limit');

const iotLimiter = rateLimit({
    windowMs: 60 * 1000, 
    max: 30, 
    message: { success: false, message: 'Terlalu banyak request dari perangkat ini, harap tunggu.' }
});

module.exports = iotLimiter;