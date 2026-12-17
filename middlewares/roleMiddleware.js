module.exports = (...allowedRoles) => {
    return (req, res, next) => {
        if (!req.user || !allowedRoles.includes(req.user.role)) {
            return res.status(403).json({
                success: false,
                message: 'Akses Ditolak! Role Anda tidak memiliki izin untuk mengakses resource admin.'
            });
        }
        next();
    };
};