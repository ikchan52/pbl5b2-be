const db = require('../config/database');

exports.hapus = async (req, res) => {
    try {
        await db.query('DELETE FROM transactions WHERE order_id = $1', [req.body.id]);
        res.json({ pesan: 'Transaksi dihapus!' });
    } catch (error) { console.error("❌ ERROR HAPUS:", error); res.status(500).json({ error: error.message }); }
};

exports.simpan = async (req, res) => {
    try {
        const orderId = req.body.id;
        if (!orderId) return res.status(400).json({ pesan: 'Order ID wajib' });

        const { rows: results } = await db.query('SELECT * FROM transactions WHERE order_id = $1', [orderId]);

        if (results.length > 0) {
            const tx = results[0];
            const currentDbStatus = tx.status.toLowerCase();
            const newStatus = (req.body.status || currentDbStatus).toLowerCase();

            if (currentDbStatus === 'success' && newStatus === 'success') return res.json({ pesan: 'Double ping diabaikan' });
            if ((currentDbStatus === 'failed' || currentDbStatus === 'success') && newStatus === 'pending') return res.json({ pesan: 'Transaksi sudah final' });

            let finalCode = tx.code && /^\d{6}$/.test(tx.code) ? tx.code : Math.floor(100000 + Math.random() * 900000).toString();
            
            let updateQuery = `UPDATE transactions SET status = $1, code = $2, method = $3, snap_token = $4`;
            let queryParams = [newStatus, finalCode, req.body.method || tx.method, req.body.snap_token || tx.snap_token || ''];
            let c = 5;

            if (newStatus === 'success' || newStatus === 'failed') {
                updateQuery += `, created_at = NOW()`; // Pakai NOW() database
            }
            updateQuery += ` WHERE order_id = $${c}`; queryParams.push(orderId);

            await db.query(updateQuery, queryParams);
            
            if (newStatus === 'success') {
                const { rows: voucherCheck } = await db.query('SELECT id FROM vouchers WHERE code = $1', [finalCode]);
                if (voucherCheck.length === 0) {
                    await db.query('INSERT INTO vouchers (code, user_id, value_liter, status, created_at) VALUES ($1, $2, $3, $4, NOW())', 
                        [finalCode, tx.user_id, tx.volume, 'pending']);
                }
            }
            res.json({ pesan: 'Update berhasil' });
        } else {
            let newCode = req.body.voucher_code && /^\d{6}$/.test(req.body.voucher_code) ? req.body.voucher_code : Math.floor(100000 + Math.random() * 900000).toString();
            const dataTransaksi = {
                user_id: req.user ? req.user.id : (req.body.user_id || 1), 
                order_id: orderId, code: newCode, snap_token: req.body.snap_token || '',
                volume: req.body.volume || '600', price: parseInt(req.body.amount?.toString().replace(/\D/g, '')) || 0,
                status: req.body.status || 'pending', method: req.body.method || 'Belum Dipilih'
            };
            
            await db.query('INSERT INTO transactions (user_id, order_id, code, snap_token, volume, price, status, method, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())', 
                [dataTransaksi.user_id, dataTransaksi.order_id, dataTransaksi.code, dataTransaksi.snap_token, dataTransaksi.volume, dataTransaksi.price, dataTransaksi.status, dataTransaksi.method]);
            
            if (dataTransaksi.status === 'success') {
                const { rows: voucherCheck } = await db.query('SELECT id FROM vouchers WHERE code = $1', [dataTransaksi.code]);
                if (voucherCheck.length === 0) {
                    await db.query('INSERT INTO vouchers (code, user_id, value_liter, status, created_at) VALUES ($1, $2, $3, $4, NOW())', 
                        [dataTransaksi.code, dataTransaksi.user_id, dataTransaksi.volume, 'pending']);
                }
            }
            res.json({ pesan: 'Insert berhasil' });
        }
    } catch (error) { console.error("❌ ERROR SIMPAN:", error); res.status(500).json({ error: error.message }); }
};

exports.getTransaksi = async (req, res) => {
    try {
        if (!req.user || !req.user.id) return res.status(400).json({ error: 'Token tidak valid' });
        const userId = req.user.id; 

        const { rows: results } = await db.query(`
            SELECT t.order_id as id, t.code, t.snap_token, t.created_at, (EXTRACT(EPOCH FROM t.created_at) * 1000) as tx_ms,
            t.status as tx_status, t.price as amount, t.volume, t.method, v.status as voucher_status
            FROM transactions t LEFT JOIN vouchers v ON t.code = v.code
            WHERE t.user_id = $1 ORDER BY t.created_at DESC LIMIT 20
        `, [userId]);
        
        const formattedResults = results.map(row => {
            const txTime = parseInt(row.tx_ms) || Date.now();
            let formattedDate = new Date(txTime).toISOString(); 
            
            if (row.created_at) {
                const dateObj = new Date(row.created_at);
                if (!isNaN(dateObj.getTime())) {
                    const day = String(dateObj.getDate()).padStart(2, '0');
                    const bln = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Ags', 'Sep', 'Okt', 'Nov', 'Des'];
                    const month = bln[dateObj.getMonth()];
                    const year = dateObj.getFullYear();
                    const hours = String(dateObj.getHours()).padStart(2, '0');
                    const minutes = String(dateObj.getMinutes()).padStart(2, '0');
                    formattedDate = `${day} ${month} ${year}, ${hours}:${minutes}`;
                }
            }

            let methodLower = (row.method || 'QRIS').toLowerCase();
            let paymentMethod = methodLower === 'bank_transfer' ? 'Bank Transfer' : methodLower === 'gopay' ? 'GoPay' : methodLower === 'qris' ? 'QRIS' : (row.method.charAt(0).toUpperCase() + row.method.slice(1));
            let finalStatus = row.tx_status === 'failed' ? 'Gagal' : row.tx_status === 'success' ? (row.voucher_status === 'success' ? 'Sudah Dipakai' : 'Berhasil') : 'Pending';

            return {
                id: row.id, code: row.code, snap_token: row.snap_token, date: formattedDate, status: finalStatus,
                amount: `Rp ${row.amount}`, volume: row.volume, method: paymentMethod, expiry_time: txTime + 57000
            };
        });
        res.json(formattedResults);
    } catch (error) { console.error("❌ ERROR GET TRANSAKSI:", error); res.status(500).json({ error: error.message }); }
};