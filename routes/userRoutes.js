const express = require('express');
const router = express.Router();
const db = require('../config/database');
const bcrypt = require('bcrypt');
const authMiddleware = require('../middlewares/authMiddleware');

router.put('/change-password', authMiddleware, async (req, res) => {
    try {
        const userId = req.user.id;
        const { old_password, new_password } = req.body;

        if (!old_password || !new_password) {
            return res.status(400).json({ success: false, message: 'Password lama dan baru wajib diisi!' });
        }

        // PostgreSQL: Extract rows dan gunakan param $1
        const { rows: users } = await db.query('SELECT * FROM users WHERE id = $1', [userId]);
        if (users.length === 0) {
            return res.status(404).json({ success: false, message: 'User tidak ditemukan.' });
        }

        const user = users[0];
        
        // Validasi password lama
        const isMatch = await bcrypt.compare(old_password, user.password);
        if (!isMatch) {
            return res.status(400).json({ success: false, message: 'Password lama salah!' });
        }

        // Hash password baru
        const salt = await bcrypt.genSalt(10);
        const hashedNewPassword = await bcrypt.hash(new_password, salt);

        // PostgreSQL: Gunakan param $1, $2
        await db.query('UPDATE users SET password = $1 WHERE id = $2', [hashedNewPassword, userId]);

        res.json({ success: true, message: 'Password berhasil diubah!' });
    } catch (error) {
        console.error('❌ ERROR CHANGE PASSWORD:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

// Mengambil jumlah poin user saat ini
router.get('/poin', authMiddleware, async (req, res) => {
    try {
        const userId = req.user.id;
        const { rows: users } = await db.query('SELECT points FROM users WHERE id = $1', [userId]);
        if (users.length === 0) return res.status(404).json({ success: false, message: 'User tidak ditemukan' });
        res.json({ success: true, points: users[0].points });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

// Mengambil riwayat poin dengan format yang dibaca Flutter
router.get('/riwayat-poin', authMiddleware, async (req, res) => {
    try {
        const userId = req.query.user_id || req.user.id; 
        const { rows: mutations } = await db.query(`
            SELECT id, type, description as title, 'Aktivitas Poin' as description, amount as points, created_at as date 
            FROM point_mutations 
            WHERE user_id = $1 
            ORDER BY created_at DESC
        `, [userId]);
        
        // Konversi ke format JSON array yang diharapkan aplikasi Flutter
        const formatted = mutations.map(m => ({
            id: m.id,
            type: m.type === 'earn' ? 'masuk' : 'keluar',
            title: m.title,
            description: m.description,
            points: m.points,
            date: m.date
        }));
        
        res.json(formatted);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;