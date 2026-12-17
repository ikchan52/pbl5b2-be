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

        const { rows: users } = await db.query('SELECT * FROM users WHERE id = $1', [userId]);
        if (users.length === 0) {
            return res.status(404).json({ success: false, message: 'User tidak ditemukan.' });
        }

        const user = users[0];
        
        const isMatch = await bcrypt.compare(old_password, user.password);
        if (!isMatch) {
            return res.status(400).json({ success: false, message: 'Password lama salah!' });
        }

        const salt = await bcrypt.genSalt(10);
        const hashedNewPassword = await bcrypt.hash(new_password, salt);

        await db.query('UPDATE users SET password = $1 WHERE id = $2', [hashedNewPassword, userId]);

        res.json({ success: true, message: 'Password berhasil diubah!' });
    } catch (error) {
        console.error('❌ ERROR CHANGE PASSWORD:', error);
        res.status(500).json({ success: false, message: error.message });
    }
});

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

router.get('/riwayat-poin', authMiddleware, async (req, res) => {
    try {
        const userId = req.user.id;
        const { rows: mutations } = await db.query(`
            SELECT id, type, description as title, 'Aktivitas Poin' as description, amount as points, created_at as date 
            FROM point_mutations 
            WHERE user_id = $1 
            ORDER BY created_at DESC
        `, [userId]);
        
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

router.post('/redeem-poin', authMiddleware, async (req, res) => {
    const userId = req.user.id;
    const volume = parseInt(req.body.volume, 10);

    if (isNaN(volume) || volume < 100 || volume > 1500) {
        return res.status(400).json({
            success: false,
            message: 'Volume air harus antara 100 ml hingga 1500 ml.'
        });
    }

    const POINT_RATE_PER_ML = 5;
    const pointsNeeded = volume * POINT_RATE_PER_ML;
    const client = await db.connect();

    try {
        await client.query('BEGIN');

        const { rows: users } = await client.query(
            'SELECT COALESCE(points, 0) AS points FROM users WHERE id = $1 FOR UPDATE',
            [userId]
        );

        if (users.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ success: false, message: 'User tidak ditemukan.' });
        }

        const currentPoints = parseInt(users[0].points, 10) || 0;
        if (currentPoints < pointsNeeded) {
            await client.query('ROLLBACK');
            return res.status(400).json({
                success: false,
                message: `Poin tidak cukup. Dibutuhkan ${pointsNeeded} poin, saldo Anda ${currentPoints} poin.`
            });
        }

        let voucherCode = '';
        for (let i = 0; i < 10; i++) {
            const candidate = Math.floor(100000 + Math.random() * 900000).toString();
            const { rows: existing } = await client.query(
                'SELECT id FROM vouchers WHERE code = $1',
                [candidate]
            );
            if (existing.length === 0) {
                voucherCode = candidate;
                break;
            }
        }

        if (!voucherCode) {
            await client.query('ROLLBACK');
            return res.status(500).json({ success: false, message: 'Gagal membuat kode voucher unik.' });
        }

        const orderId = `POIN-${Date.now()}-${userId}`;
        const remainingPoints = currentPoints - pointsNeeded;

        await client.query(
            'UPDATE users SET points = $1, updated_at = NOW() WHERE id = $2',
            [remainingPoints, userId]
        );

        await client.query(
            `INSERT INTO point_mutations (user_id, machine_id, type, amount, balance_after, description, created_at)
             VALUES ($1, NULL, 'redeem', $2, $3, $4, NOW())`,
            [userId, pointsNeeded, remainingPoints, `Tukar Voucher Air ${volume} ml`]
        );

        await client.query(
            `INSERT INTO transactions (user_id, order_id, code, snap_token, volume, price, status, method, created_at)
             VALUES ($1, $2, $3, '', $4, $5, 'success', 'Poin', NOW())`,
            [userId, orderId, voucherCode, String(volume), pointsNeeded]
        );

        await client.query(
            `INSERT INTO vouchers (code, user_id, value_liter, status, created_at)
             VALUES ($1, $2, $3, 'pending', NOW())`,
            [voucherCode, userId, String(volume)]
        );

        await client.query('COMMIT');

        res.json({
            success: true,
            message: 'Penukaran poin berhasil!',
            data: {
                order_id: orderId,
                code: voucherCode,
                volume,
                points_used: pointsNeeded,
                remaining_points: remainingPoints
            }
        });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('❌ ERROR REDEEM POIN:', error);
        res.status(500).json({ success: false, message: error.message });
    } finally {
        client.release();
    }
});

module.exports = router;