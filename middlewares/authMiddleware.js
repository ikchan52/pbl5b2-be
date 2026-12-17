const jwt = require('jsonwebtoken');

module.exports = (req, res, next) => {
    const authHeader = req.header('Authorization');
    if (!authHeader) return res.status(401).json({ message: 'Akses Ditolak! Token tidak ada.' });

    try {
        const token = authHeader.replace('Bearer ', '');
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        
        req.user = {
            ...decoded,
            id: decoded.id || decoded.userId || decoded.user_id
        };

        if (!req.user.id) {
            return res.status(400).json({ message: 'Payload token tidak memiliki ID user yang valid.' });
        }

        next();
    } catch (error) {
        return res.status(400).json({ message: 'Token tidak valid atau kedaluwarsa!', error: error.message });
    }
};

