const crypto = require('crypto');
const db = require('../config/database');

const PRICE_PER_ML = 5;

function getMidtransConfig() {
    const serverKey = (process.env.MIDTRANS_SERVER_KEY || '').trim();
    if (!serverKey) {
        throw new Error('MIDTRANS_SERVER_KEY belum dikonfigurasi di .env backend');
    }
    const isProd = (process.env.MIDTRANS_IS_PRODUCTION || '').trim() === 'true';
    return {
        authHeader: 'Basic ' + Buffer.from(`${serverKey}:`).toString('base64'),
        serverKey,
        snapUrl: isProd
            ? 'https://app.midtrans.com/snap/v1/transactions'
            : 'https://app.sandbox.midtrans.com/snap/v1/transactions',
        apiBaseUrl: isProd
            ? 'https://api.midtrans.com/v2'
            : 'https://api.sandbox.midtrans.com/v2'
    };
}

function mapMidtransStatus(txStatus) {
    if (txStatus === 'settlement' || txStatus === 'capture' || txStatus === 'success') return 'success';
    if (txStatus === 'expire' || txStatus === 'cancel' || txStatus === 'deny' || txStatus === 'failure') return 'failed';
    if (txStatus === 'pending') return 'pending';
    return null;
}

async function generateUniqueCode() {
    for (let i = 0; i < 10; i++) {
        const candidate = Math.floor(100000 + Math.random() * 900000).toString();
        const { rows } = await db.query('SELECT id FROM vouchers WHERE code = $1', [candidate]);
        if (rows.length === 0) return candidate;
    }
    return Math.floor(100000 + Math.random() * 900000).toString();
}

async function syncTransactionStatus(orderId, midtransStatus, paymentType) {
    const mappedStatus = mapMidtransStatus(midtransStatus);
    if (!mappedStatus) return null;

    const { rows: results } = await db.query('SELECT * FROM transactions WHERE order_id = $1', [orderId]);
    if (results.length === 0) return null;

    const tx = results[0];
    const currentDbStatus = (tx.status || '').toLowerCase();

    if (currentDbStatus === 'success') {
        return { ...tx, status: 'success' };
    }
    if (currentDbStatus === 'failed' && mappedStatus === 'pending') {
        return { ...tx, status: 'failed' };
    }

    const finalCode = tx.code && /^\d{6}$/.test(tx.code) ? tx.code : await generateUniqueCode();
    const finalMethod = paymentType || tx.method || 'QRIS';

    let updateQuery = 'UPDATE transactions SET status = $1, code = $2, method = $3';
    if (mappedStatus === 'success' || mappedStatus === 'failed') {
        updateQuery += ', created_at = NOW()';
    }
    updateQuery += ' WHERE order_id = $4 RETURNING *';

    const { rows: updated } = await db.query(updateQuery, [mappedStatus, finalCode, finalMethod, orderId]);

    if (mappedStatus === 'success') {
        const { rows: voucherCheck } = await db.query('SELECT id FROM vouchers WHERE code = $1', [finalCode]);
        if (voucherCheck.length === 0) {
            await db.query(
                'INSERT INTO vouchers (code, user_id, value_liter, status, created_at) VALUES ($1, $2, $3, $4, NOW())',
                [finalCode, tx.user_id, tx.volume, 'pending']
            );
        }
    }

    return updated[0];
}

exports.createTransaksi = async (req, res) => {
    try {
        const userId = req.user.id;
        const volume = parseInt(req.body.volume, 10);

        if (isNaN(volume) || volume < 100 || volume > 1500) {
            return res.status(400).json({
                success: false,
                message: 'Volume air harus antara 100 ml hingga 1500 ml.'
            });
        }

        const amount = volume * PRICE_PER_ML;
        const orderId = `WC-${Date.now()}-${userId}`;
        const code = await generateUniqueCode();
        const { authHeader, snapUrl } = getMidtransConfig();

        const snapRes = await fetch(snapUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
                Authorization: authHeader
            },
            body: JSON.stringify({
                transaction_details: { order_id: orderId, gross_amount: amount },
                item_details: [{ id: 'ITEM1', price: amount, quantity: 1, name: `Refill Air ${volume} ml` }],
                expiry: { unit: 'seconds', duration: 60 }
            })
        });

        const snapData = await snapRes.json();
        if (!snapRes.ok || !snapData.token) {
            console.error('❌ MIDTRANS SNAP ERROR:', snapRes.status, snapData);
            return res.status(502).json({
                success: false,
                message: snapData.error_messages?.[0] || snapData.status_message || snapData.message || `Gagal membuat transaksi Midtrans (HTTP ${snapRes.status}).`
            });
        }

        await db.query(
            `INSERT INTO transactions (user_id, order_id, code, snap_token, volume, price, status, method, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, 'draft', 'Belum Dipilih', NOW())`,
            [userId, orderId, code, snapData.token, String(volume), amount]
        );

        res.json({
            success: true,
            order_id: orderId,
            snap_token: snapData.token,
            redirect_url: snapData.redirect_url,
            code,
            volume,
            amount
        });
    } catch (error) {
        console.error('❌ ERROR CREATE TRANSAKSI:', error);
        res.status(500).json({ success: false, message: error.message });
    }
};

exports.cekStatus = async (req, res) => {
    try {
        const userId = req.user.id;
        const { orderId } = req.params;

        const { rows: results } = await db.query(
            'SELECT * FROM transactions WHERE order_id = $1 AND user_id = $2',
            [orderId, userId]
        );
        if (results.length === 0) {
            return res.status(404).json({ success: false, message: 'Transaksi tidak ditemukan.' });
        }

        let tx = results[0];
        let currentStatus = (tx.status || '').toLowerCase();

        if (currentStatus !== 'success' && currentStatus !== 'failed') {
            const { authHeader, apiBaseUrl } = getMidtransConfig();
            const mtRes = await fetch(`${apiBaseUrl}/${encodeURIComponent(orderId)}/status`, {
                headers: { Accept: 'application/json', Authorization: authHeader }
            });

            if (mtRes.ok) {
                const mtData = await mtRes.json();
                const synced = await syncTransactionStatus(orderId, mtData.transaction_status, mtData.payment_type);
                if (synced) {
                    tx = synced;
                    currentStatus = (tx.status || '').toLowerCase();
                }
            }
        }

        res.json({
            success: true,
            order_id: tx.order_id,
            status: currentStatus,
            method: tx.method,
            code: tx.code,
            volume: tx.volume,
            amount: tx.price
        });
    } catch (error) {
        console.error('❌ ERROR CEK STATUS:', error);
        res.status(500).json({ success: false, message: error.message });
    }
};

exports.webhookMidtrans = async (req, res) => {
    try {
        const { order_id, status_code, gross_amount, signature_key, transaction_status, payment_type } = req.body;
        if (!order_id || !status_code || !gross_amount || !signature_key) {
            return res.status(400).json({ success: false, message: 'Payload webhook tidak lengkap' });
        }

        const { serverKey } = getMidtransConfig();
        const expectedSignature = crypto
            .createHash('sha512')
            .update(`${order_id}${status_code}${gross_amount}${serverKey}`)
            .digest('hex');

        if (signature_key !== expectedSignature) {
            return res.status(403).json({ success: false, message: 'Signature Midtrans tidak valid' });
        }

        await syncTransactionStatus(order_id, transaction_status, payment_type);
        res.json({ success: true, message: 'Webhook diproses' });
    } catch (error) {
        console.error('❌ ERROR WEBHOOK MIDTRANS:', error);
        res.status(500).json({ success: false, message: error.message });
    }
};

exports.hapus = async (req, res) => {
    try {
        const userId = req.user.id;
        const orderId = req.body.id;
        if (!orderId) return res.status(400).json({ success: false, pesan: 'Order ID wajib diisi!' });

        const result = await db.query(
            'DELETE FROM transactions WHERE order_id = $1 AND user_id = $2',
            [orderId, userId]
        );

        if (result.rowCount === 0) {
            return res.status(403).json({
                success: false,
                pesan: 'Akses ditolak! Transaksi tidak ditemukan atau bukan milik Anda.'
            });
        }

        res.json({ success: true, pesan: 'Transaksi berhasil dihapus!' });
    } catch (error) {
        res.status(500).json({ success: false, error: error.message });
    }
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
                updateQuery += `, created_at = NOW()`;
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
            const dateIso = new Date(txTime).toISOString();
            let formattedDate = dateIso;

            if (row.created_at) {
                const dateObj = new Date(txTime);
                if (!isNaN(dateObj.getTime())) {
                    const parts = new Intl.DateTimeFormat('en-GB', {
                        timeZone: 'Asia/Makassar',
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: false
                    }).formatToParts(dateObj);
                    const partMap = Object.fromEntries(parts.map(p => [p.type, p.value]));
                    const bln = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Ags', 'Sep', 'Okt', 'Nov', 'Des'];
                    const month = bln[parseInt(partMap.month, 10) - 1];
                    formattedDate = `${partMap.day} ${month} ${partMap.year}, ${partMap.hour}:${partMap.minute}`;
                }
            }

            let methodLower = (row.method || 'QRIS').toLowerCase();
            let paymentMethod = methodLower === 'bank_transfer' ? 'Bank Transfer' : methodLower === 'gopay' ? 'GoPay' : methodLower === 'qris' ? 'QRIS' : (row.method.charAt(0).toUpperCase() + row.method.slice(1));
            let finalStatus = row.tx_status === 'failed' ? 'Gagal' : row.tx_status === 'success' ? (row.voucher_status === 'success' ? 'Sudah Dipakai' : 'Berhasil') : 'Pending';

            return {
                id: row.id, code: row.code, snap_token: row.snap_token, date: formattedDate, date_iso: dateIso, status: finalStatus,
                amount: `Rp ${row.amount}`, volume: row.volume, method: paymentMethod, expiry_time: txTime + 57000
            };
        });
        res.json(formattedResults);
    } catch (error) { console.error("❌ ERROR GET TRANSAKSI:", error); res.status(500).json({ error: error.message }); }
};