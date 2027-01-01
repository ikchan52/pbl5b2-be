const db = require('../config/database');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

const formatTanggalWaktu = (dateValue) => {
    if (!dateValue) return '-';
    try {
        let dateObj = dateValue instanceof Date ? dateValue : new Date(Number(dateValue) || dateValue.toString().replace(' ', 'T'));
        if (isNaN(dateObj.getTime())) return '-';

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
        return `${partMap.day} ${month} ${partMap.year}, ${partMap.hour}:${partMap.minute}`;
    } catch (e) { return '-'; }
};

exports.getDashboard = async (req, res) => {
    try {
        const [
            { rows: incomeResult }, 
            { rows: usersResult }, 
            { rows: machinesResult }, 
            { rows: chartResults }
        ] = await Promise.all([
            db.query("SELECT SUM(price) as total FROM transactions WHERE status = 'success' AND EXTRACT(MONTH FROM created_at) = EXTRACT(MONTH FROM CURRENT_DATE) AND EXTRACT(YEAR FROM created_at) = EXTRACT(YEAR FROM CURRENT_DATE)"),
            db.query("SELECT COUNT(*) as total FROM users"),
            db.query("SELECT m.id, m.name, w.current_volume, w.max_capacity FROM machines m LEFT JOIN water_inventory w ON m.id = w.machine_id"),
            db.query(`
                SELECT TO_CHAR(created_at, 'MM') as month_index, SUM(price) as monthly_total 
                FROM transactions WHERE status = 'success' AND EXTRACT(YEAR FROM created_at) = EXTRACT(YEAR FROM CURRENT_DATE)
                GROUP BY month_index ORDER BY month_index ASC
            `)
        ]);

        const monthlyIncome = incomeResult[0]?.total || 0;
        const totalUsers = usersResult[0]?.total || 0;

        const machines = machinesResult.length > 0 ? machinesResult.map(m => {
            let percentage = (m.max_capacity && m.max_capacity > 0) ? Math.round((m.current_volume / m.max_capacity) * 100) : 0;
            return { id: m.id, name: m.name, current_percentage: Math.min(percentage, 100) };
        }) : [{ id: 0, name: 'Mesin Belum Ada', current_percentage: 0 }];

        const chartData = Array.from({ length: 12 }, (_, i) => {
            const monthNumStr = String(i + 1).padStart(2, '0');
            const found = chartResults.find(r => r.month_index === monthNumStr);
            const namaBulan = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Ags', 'Sep', 'Okt', 'Nov', 'Des'];
            return { month: monthNumStr, total: found ? parseInt(found.monthly_total) : 0, label: namaBulan[i] };
        });

        res.json({ success: true, monthlyIncome, totalUsers, machines, chartData });
    } catch (error) { res.status(500).json({ success: false, message: 'Error server: ' + error.message }); }
};

exports.updateProfile = async (req, res) => {
    try {
        const { name, password, profile_picture } = req.body;
        const adminId = req.user.id; 

        if (profile_picture && profile_picture.length > 2800000) return res.status(400).json({ success: false, message: 'Maksimal 2 MB!' });
        
        let updateQuery = 'UPDATE admins SET name = $1';
        let params = [name];
        let c = 2;

        if (password?.trim()) { updateQuery += `, password = $${c++}`; params.push(bcrypt.hashSync(password, 10)); }
        if (profile_picture?.trim()) { updateQuery += `, profile_picture = $${c++}`; params.push(profile_picture); }

        updateQuery += ` WHERE id = $${c}`;
        params.push(adminId);

        await db.query(updateQuery, params);
        res.json({ success: true, message: 'Profil admin berhasil diperbarui!' });
    } catch (error) { res.status(500).json({ success: false, message: 'Error Database: ' + error.message }); }
};

exports.getLogs = async (req, res) => {
    try {
        const { rows: results } = await db.query(`
            SELECT h.id, h.status, h.received_at, (EXTRACT(EPOCH FROM h.received_at) * 1000) as received_ms, m.name as machine_name 
            FROM heartbeat_logs h LEFT JOIN machines m ON h.machine_id = m.id ORDER BY h.id DESC LIMIT 50
        `);
        const formattedResults = results.map(row => ({ ...row, received_at: formatTanggalWaktu(row.received_ms || row.received_at) }));
        res.json({ success: true, data: formattedResults });
    } catch (error) { res.status(500).json({ success: false, message: 'Error Database: ' + error.message }); }
};

exports.clearLogs = async (req, res) => {
    try {
        await db.query('DELETE FROM heartbeat_logs');
        res.json({ success: true, message: 'Semua log berhasil dibersihkan!' });
    } catch (error) { res.status(500).json({ success: false, message: 'Error Database: ' + error.message }); }
};

exports.getVouchers = async (req, res) => {
    try {
        const { rows: results } = await db.query(`
            SELECT v.id, v.code, v.value_liter, v.status, v.created_at, (EXTRACT(EPOCH FROM v.created_at) * 1000) as created_ms, 
            v.used_at, (EXTRACT(EPOCH FROM v.used_at) * 1000) as used_ms, u.name as user_name 
            FROM vouchers v LEFT JOIN users u ON v.user_id = u.id ORDER BY v.created_at DESC
        `);
        const formattedResults = results.map(row => ({
            ...row, created_at: formatTanggalWaktu(row.created_ms || row.created_at),
            used_at: row.used_at ? formatTanggalWaktu(row.used_ms || row.used_at) : '-',
            user: row.user_name ? { name: row.user_name } : null 
        }));
        res.json({ success: true, data: formattedResults });
    } catch (error) { res.status(500).json({ success: false, message: 'Error Database: ' + error.message }); }
};

exports.getMachines = async (req, res) => {
    try {
        const { rows: results } = await db.query(`
            SELECT m.id, m.name, m.location, m.machine_type, COALESCE(m.is_full, FALSE) as is_full, m.latitude, m.longitude, m.status, m.api_key, 
            m.last_ping as last_heartbeat, (EXTRACT(EPOCH FROM m.last_ping) * 1000) as heartbeat_ms,
            EXTRACT(EPOCH FROM (NOW() - m.last_ping)) as diff_seconds,
            (SELECT updated_at FROM water_inventory WHERE machine_id = m.id ORDER BY updated_at DESC LIMIT 1) as last_refill,
            (SELECT EXTRACT(EPOCH FROM updated_at) * 1000 FROM water_inventory WHERE machine_id = m.id ORDER BY updated_at DESC LIMIT 1) as refill_ms
            FROM machines m ORDER BY m.id ASC
        `);
        
        const formattedResults = results.map(row => {
            let dynamicStatus = row.status;
            if (row.diff_seconds !== null && row.diff_seconds <= 25) dynamicStatus = 'online';
            else if (row.status !== 'maintenance') dynamicStatus = 'offline';

            return {
                ...row, status: dynamicStatus,
                last_heartbeat: formatTanggalWaktu(row.heartbeat_ms || row.last_heartbeat),
                last_refill: row.last_refill ? formatTanggalWaktu(row.refill_ms || row.last_refill) : '-'
            };
        });
        res.json({ success: true, data: formattedResults });
    } catch (error) { res.status(500).json({ success: false, message: 'Error Database: ' + error.message }); }
};

exports.updateMachine = async (req, res) => {
    try {
        const { name, location, latitude, longitude, status } = req.body;
        const id = req.params.id;
        const statusToSave = status.toLowerCase() === 'offline' ? 'maintenance' : 'online';
        
        const { rows: resCheck } = await db.query('SELECT status FROM machines WHERE id = $1', [id]);
        const oldStatus = resCheck.length > 0 ? resCheck[0].status : null;

        await db.query('UPDATE machines SET name = $1, location = $2, latitude = $3, longitude = $4, status = $5 WHERE id = $6', 
            [name, location, latitude || null, longitude || null, statusToSave, id]);
        
        if (oldStatus !== statusToSave) {
            await db.query('INSERT INTO heartbeat_logs (machine_id, status, received_at) VALUES ($1, $2, NOW())', [id, statusToSave]);
        }
        res.json({ success: true, message: 'Data mesin berhasil diperbarui!' });
    } catch (error) { res.status(500).json({ success: false, message: 'Error Database: ' + error.message }); }
};

exports.deleteMachine = async (req, res) => {
    try {
        await db.query('DELETE FROM machines WHERE id = $1', [req.params.id]);
        res.json({ success: true, message: 'Mesin berhasil dihapus!' });
    } catch (error) { res.status(500).json({ success: false, message: 'Gagal Hapus! Mesin terhubung data lain.' }); }
};

exports.getTransactions = async (req, res) => {
    try {
        const { rows: results } = await db.query(`
            SELECT t.id, t.order_id, t.code, t.volume, t.status, t.created_at, (EXTRACT(EPOCH FROM t.created_at) * 1000) as created_ms, 
            u.name as user_name, m.name as machine_name
            FROM transactions t LEFT JOIN users u ON t.user_id = u.id LEFT JOIN machines m ON t.machine_id = m.id
            WHERE t.status IN ('success', 'failed') ORDER BY t.created_at DESC
        `);
        const formattedResults = results.map(row => ({
            ...row, created_at: formatTanggalWaktu(row.created_ms || row.created_at),
            user: { name: row.user_name || '-' }, machine: { name: row.machine_name || '-' }
        }));
        res.json({ success: true, data: formattedResults });
    } catch (error) { res.status(500).json({ success: false, message: 'Error Database: ' + error.message }); }
};

exports.getUsers = async (req, res) => {
    try {
        const { rows: results } = await db.query('SELECT id, name, email, phone_number, profile_picture, COALESCE(points, 0) AS points FROM users ORDER BY id ASC');
        res.json({ success: true, data: results });
    } catch (error) { res.status(500).json({ success: false, message: 'Error Database: ' + error.message }); }
};

exports.createUser = async (req, res) => {
    try {
        const email = req.body.email?.trim().toLowerCase();
        const { name, password } = req.body;
        const phone = req.body.phone_number ? String(req.body.phone_number).trim() : '';

        if (!name || !email || !password) {
            return res.status(400).json({ success: false, message: 'Data wajib diisi!' });
        }
        if (phone !== '' && !/^[0-9]{10,15}$/.test(phone)) {
            return res.status(400).json({ success: false, message: 'Nomor telepon hanya boleh angka (10-15 digit)!' });
        }

        const { rows: results } = await db.query('SELECT * FROM users WHERE email = $1', [email]);
        if (results.length > 0) return res.status(400).json({ success: false, message: 'Email sudah terdaftar!' });
        
        const uniqueBarcode = crypto.randomUUID();
        await db.query(
            'INSERT INTO users (identity_barcode, name, email, phone_number, password, profile_picture, points, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())', 
            [uniqueBarcode, name, email, phone, bcrypt.hashSync(password, 10), '', 0]
        );
        res.json({ success: true, message: 'Anggota berhasil ditambahkan!' });
    } catch (error) { res.status(500).json({ success: false, message: 'Error Database: ' + error.message }); }
};

exports.updateUser = async (req, res) => {
    try {
        const email = req.body.email?.trim().toLowerCase();
        const { name, password } = req.body;
        const phone = req.body.phone_number ? String(req.body.phone_number).trim() : '';

        if (phone !== '' && !/^[0-9]{10,15}$/.test(phone)) {
            return res.status(400).json({ success: false, message: 'Nomor telepon hanya boleh angka (10-15 digit)!' });
        }
        
        let updateQuery = 'UPDATE users SET name = $1, email = $2, phone_number = $3, updated_at = NOW()';
        let params = [name, email, phone];
        let c = 4;

        if (password?.trim()) { updateQuery += `, password = $${c++}`; params.push(bcrypt.hashSync(password, 10)); }
        updateQuery += ` WHERE id = $${c}`; params.push(req.params.id);

        await db.query(updateQuery, params);
        res.json({ success: true, message: 'Data anggota berhasil diperbarui!' });
    } catch (error) { res.status(500).json({ success: false, message: 'Error Database: ' + error.message }); }
};

exports.deleteUser = async (req, res) => {
    try {
        await db.query('DELETE FROM users WHERE id = $1', [req.params.id]);
        res.json({ success: true, message: 'Anggota berhasil dihapus!' });
    } catch (error) { res.status(500).json({ success: false, message: 'Error Database: ' + error.message }); }
};

exports.getWaterInventory = async (req, res) => {
    try {
        const { rows: results } = await db.query(`
            SELECT w.id, w.machine_id, m.name as machine_name, w.max_capacity, w.current_volume, 
            w.updated_at, (EXTRACT(EPOCH FROM w.updated_at) * 1000) as updated_ms 
            FROM water_inventory w LEFT JOIN machines m ON w.machine_id = m.id ORDER BY w.updated_at DESC
        `);
        const formattedResults = results.map(row => ({ ...row, updated_at: formatTanggalWaktu(row.updated_ms || row.updated_at) }));
        res.json({ success: true, data: formattedResults });
    } catch (error) { res.status(500).json({ success: false, message: 'Error Database: ' + error.message }); }
};

exports.createWaterInventory = async (req, res) => {
    try {
        const { machine_id, current_volume, max_capacity } = req.body;
        if (!machine_id) return res.status(400).json({ success: false, message: 'Mesin wajib dipilih!' });
        
        await db.query('INSERT INTO water_inventory (machine_id, current_volume, max_capacity, updated_at) VALUES ($1, $2, $3, NOW())', 
            [machine_id, current_volume || 0, max_capacity || 19000]);
        res.json({ success: true, message: 'Stok air berhasil ditambahkan!' });
    } catch (error) { res.status(500).json({ success: false, message: 'Error Database: ' + error.message }); }
};

exports.updateWaterInventory = async (req, res) => {
    try {
        const { machine_id, current_volume, max_capacity } = req.body;
        await db.query('UPDATE water_inventory SET machine_id = $1, current_volume = $2, max_capacity = $3, updated_at = NOW() WHERE id = $4', 
            [machine_id, current_volume, max_capacity, req.params.id]);
        res.json({ success: true, message: 'Stok air berhasil diperbarui!' });
    } catch (error) { res.status(500).json({ success: false, message: 'Error Database: ' + error.message }); }
};

exports.deleteWaterInventory = async (req, res) => {
    try {
        await db.query('DELETE FROM water_inventory WHERE id = $1', [req.params.id]);
        res.json({ success: true, message: 'Stok air berhasil dihapus!' });
    } catch (error) { res.status(500).json({ success: false, message: 'Error Database: ' + error.message }); }
};

exports.getMachineById = async (req, res) => {
    try {
        const { rows } = await db.query('SELECT * FROM machines WHERE id = $1', [req.params.id]);
        if (rows.length === 0) return res.status(404).json({ success: false, message: 'Mesin tidak ditemukan' });
        res.json({ success: true, data: rows[0] });
    } catch (error) { res.status(500).json({ success: false, message: error.message }); }
};

exports.createMachine = async (req, res) => {
    try {
        const { name, location, latitude, longitude, status, api_key } = req.body;
        const { rows } = await db.query(
            'INSERT INTO machines (name, location, latitude, longitude, status, api_key, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW()) RETURNING *',
            [name, location, latitude || null, longitude || null, status || 'offline', api_key]
        );
        res.json({ success: true, message: 'Mesin berhasil ditambahkan!', data: rows[0] });
    } catch (error) { res.status(500).json({ success: false, message: error.message }); }
};