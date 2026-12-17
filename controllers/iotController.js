const db = require('../config/database');

exports.ping = async (req, res) => {
    try {
        const macAddress = (req.body.mac_address || '').trim();
        const incomingType = req.body.machine_type === 'waste_bin' ? 'waste_bin' : 'water_charger';

        if (!macAddress) {
            return res.status(400).json({ error: 'MAC Address wajib dikirim' });
        }

        const { rows: machines } = await db.query(
            'SELECT * FROM machines WHERE api_key = $1',
            [macAddress]
        );

        if (machines.length > 0) {
            const machine = machines[0];
            const isMaintenance = machine.status === 'maintenance';
            const incomingStatus = isMaintenance ? 'maintenance' : 'online';

            await db.query(
                'UPDATE machines SET status = $1, last_ping = NOW() WHERE id = $2',
                [incomingStatus, machine.id]
            );

            const { rows: logRes } = await db.query(
                'SELECT status FROM heartbeat_logs WHERE machine_id = $1 ORDER BY id DESC LIMIT 1',
                [machine.id]
            );
            const lastStatus = logRes.length > 0 ? logRes[0].status : null;

            if (lastStatus !== incomingStatus) {
                await db.query(
                    'INSERT INTO heartbeat_logs (machine_id, status, received_at) VALUES ($1, $2, NOW())',
                    [machine.id, incomingStatus]
                );
            }

            let waterLeft = 0;
            if (machine.machine_type !== 'waste_bin') {
                const { rows: invResults } = await db.query(
                    'SELECT current_volume FROM water_inventory WHERE machine_id = $1 ORDER BY updated_at DESC LIMIT 1',
                    [machine.id]
                );
                waterLeft = invResults.length > 0 ? invResults[0].current_volume : 0;
            }

            return res.json({
                success: true,
                machine_id: machine.id,
                machine_type: machine.machine_type || incomingType,
                water_left: waterLeft,
                maintenance: isMaintenance
            });
        } else {
            const defaultName = incomingType === 'waste_bin' ? 'Waste Bin' : 'Water Charger';

            const { rows: insertResult } = await db.query(
                'INSERT INTO machines (name, location, machine_type, status, api_key, last_ping) VALUES ($1, $2, $3, $4, $5, NOW()) RETURNING id',
                [defaultName, 'Belum Diset', incomingType, 'online', macAddress]
            );
            const newMachineId = insertResult[0].id;

            await db.query(
                'INSERT INTO heartbeat_logs (machine_id, status, received_at) VALUES ($1, $2, NOW())',
                [newMachineId, 'online']
            );

            if (incomingType === 'water_charger') {
                await db.query(
                    'INSERT INTO water_inventory (machine_id, max_capacity, current_volume, updated_at) VALUES ($1, $2, $3, NOW())',
                    [newMachineId, 19000, 0]
                );
            }

            return res.json({
                success: true,
                machine_id: newMachineId,
                machine_type: incomingType,
                water_left: 0,
                maintenance: false
            });
        }
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
};

exports.checkVoucher = async (req, res) => {
    try {
        const mac_address = (req.body.mac_address || '').trim();
        const voucher_code = (req.body.voucher_code || '').trim();

        const { rows: voucherResults } = await db.query(
            'SELECT * FROM vouchers WHERE code = $1 AND status = $2',
            [voucher_code, 'pending']
        );
        if (voucherResults.length === 0) {
            return res.status(400).json({ success: false, volume: 0, reason: 'invalid' });
        }

        const requestedVolume = parseInt(voucherResults[0].value_liter);

        const { rows: mRes } = await db.query('SELECT id FROM machines WHERE api_key = $1', [mac_address]);
        if (mRes.length === 0) {
            return res.status(400).json({ success: false, volume: 0, reason: 'machine_not_found' });
        }
        const machineId = mRes[0].id;

        const { rows: invRes } = await db.query(
            'SELECT current_volume FROM water_inventory WHERE machine_id = $1 ORDER BY updated_at DESC LIMIT 1',
            [machineId]
        );
        if (invRes.length === 0) {
            return res.status(400).json({ success: false, volume: 0, reason: 'inventory_not_found' });
        }
        const currentVolume = invRes[0].current_volume;

        if (currentVolume < requestedVolume) {
            return res.status(400).json({
                success: false,
                volume: 0,
                reason: 'insufficient_water',
                current_volume: currentVolume,
                requested_volume: requestedVolume
            });
        }

        await db.query('UPDATE transactions SET machine_id = $1 WHERE code = $2', [machineId, voucher_code]);
        return res.json({ success: true, volume: requestedVolume });
    } catch (error) {
        return res.status(500).json({ error: error.message });
    }
};

exports.refillLogs = async (req, res) => {
    try {
        const api_key = (req.body.api_key || req.body.mac_address || '').trim();
        const volume_litre = req.body.volume_litre || req.body.volume || 0;
        const voucher_code = (req.body.voucher_code || req.body.code || '').trim();
        const volumeKeluarmL = Math.round(parseFloat(volume_litre) * 1000);

        const { rows: mRes } = await db.query('SELECT id FROM machines WHERE api_key = $1', [api_key]);
        if (mRes.length > 0) {
            const machineId = mRes[0].id;
            if (volumeKeluarmL > 0) {
                await db.query(
                    'UPDATE water_inventory SET current_volume = GREATEST(0, current_volume - $1), updated_at = NOW() WHERE machine_id = $2',
                    [volumeKeluarmL, machineId]
                );
            }
            if (voucher_code) {
                await db.query("UPDATE vouchers SET status = 'success', used_at = NOW() WHERE code = $1", [voucher_code]);
                await db.query('UPDATE transactions SET machine_id = $1 WHERE code = $2', [machineId, voucher_code]);
            }
        }
        res.json({ success: true });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

exports.adminRefill = async (req, res) => {
    try {
        const mac_address = (req.body.mac_address || '').trim();
        const refill_code = (req.body.refill_code || '').trim();

        if (refill_code !== '123456') {
            return res.status(400).json({ success: false, message: 'Kode Salah' });
        }

        const { rows: mRes } = await db.query('SELECT id FROM machines WHERE api_key = $1', [mac_address]);
        if (mRes.length > 0) {
            await db.query(
                'UPDATE water_inventory SET current_volume = max_capacity, updated_at = NOW() WHERE machine_id = $1',
                [mRes[0].id]
            );
            res.json({ success: true });
        } else {
            res.status(404).json({ success: false });
        }
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

const activePointSessions = new Map();
const processedBottleRefs = new Set();
const SESSION_TTL_MS = 5 * 60 * 1000;

function getValidSession(wasteBinId) {
    const session = activePointSessions.get(wasteBinId);
    if (!session) return null;
    if (Date.now() > session.expiresAt) {
        activePointSessions.delete(wasteBinId);
        return null;
    }
    return session;
}

exports.startPointSession = async (req, res) => {
    try {
        const identityBarcode = (req.body.identity_barcode || '').trim();
        if (!identityBarcode) {
            return res.status(400).json({ success: false, message: 'QR Code tidak terbaca' });
        }

        const { rows: users } = await db.query(
            'SELECT id, name, points FROM users WHERE identity_barcode = $1',
            [identityBarcode]
        );
        if (users.length === 0) {
            return res.status(404).json({ success: false, message: 'Akun user tidak ditemukan' });
        }

        const { rows: bins } = await db.query(
            "SELECT id, name FROM machines WHERE machine_type = 'waste_bin' ORDER BY last_ping DESC NULLS LAST, id DESC LIMIT 1"
        );
        if (bins.length === 0) {
            return res.status(400).json({ success: false, message: 'Mesin Waste Bin belum terdaftar' });
        }

        const user = users[0];
        const wasteBin = bins[0];

        activePointSessions.set(wasteBin.id, {
            userId: user.id,
            userName: user.name,
            wasteBinId: wasteBin.id,
            sessionPoints: 0,
            totalPoints: parseInt(user.points) || 0,
            expiresAt: Date.now() + SESSION_TTL_MS
        });

        return res.json({
            success: true,
            user_name: user.name,
            waste_bin_id: wasteBin.id,
            session_points: 0,
            total_points: parseInt(user.points) || 0
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

exports.getPointStatus = async (req, res) => {
    try {
        const macAddress = (req.body.mac_address || '').trim();
        let wasteBinId = null;

        if (macAddress) {
            const { rows: mRes } = await db.query(
                'SELECT id, machine_type FROM machines WHERE api_key = $1',
                [macAddress]
            );
            if (mRes.length > 0 && mRes[0].machine_type === 'waste_bin') {
                wasteBinId = mRes[0].id;
            }
        }

        if (!wasteBinId) {
            const { rows: bins } = await db.query(
                "SELECT id FROM machines WHERE machine_type = 'waste_bin' ORDER BY last_ping DESC NULLS LAST, id DESC LIMIT 1"
            );
            if (bins.length > 0) wasteBinId = bins[0].id;
        }

        const session = wasteBinId ? getValidSession(wasteBinId) : null;
        if (!session) {
            return res.json({ success: true, active: false, session_points: 0, total_points: 0 });
        }

        return res.json({
            success: true,
            active: true,
            user_name: session.userName,
            session_points: session.sessionPoints,
            total_points: session.totalPoints
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

exports.depositBottle = async (req, res) => {
    const client = await db.connect();
    try {
        const macAddress = (req.body.mac_address || '').trim();
        const weightGram = parseFloat(req.body.weight_gram);
        const ref = (req.body.ref || '').trim();

        if (!macAddress || isNaN(weightGram)) {
            return res.status(400).json({ success: false, message: 'Data mesin atau berat tidak valid' });
        }

        if (ref && processedBottleRefs.has(ref)) {
            return res.json({ success: true, duplicate: true });
        }

        let pointsEarned = 0;
        let kategori = '';
        if (weightGram >= 5.0 && weightGram < 15.0) {
            pointsEarned = 10;
            kategori = 'Botol Kecil';
        } else if (weightGram >= 15.0 && weightGram < 26.0) {
            pointsEarned = 25;
            kategori = 'Botol Sedang';
        } else if (weightGram >= 26.0 && weightGram <= 50.0) {
            pointsEarned = 50;
            kategori = 'Botol Besar';
        } else {
            return res.status(400).json({ success: false, message: 'Berat botol di luar batas (5-50g)' });
        }

        const { rows: mRes } = await db.query('SELECT id FROM machines WHERE api_key = $1', [macAddress]);
        if (mRes.length === 0) {
            return res.status(404).json({ success: false, message: 'Mesin Waste Bin tidak ditemukan' });
        }
        const wasteBinId = mRes[0].id;

        const session = getValidSession(wasteBinId);
        if (!session) {
            return res.status(400).json({ success: false, message: 'Tidak ada sesi user aktif di Waste Bin' });
        }

        await client.query('BEGIN');

        const { rows: userUpd } = await client.query(
            'UPDATE users SET points = COALESCE(points, 0) + $1, updated_at = NOW() WHERE id = $2 RETURNING points',
            [pointsEarned, session.userId]
        );
        const newBalance = parseInt(userUpd[0].points);
        const desc = `Setor ${kategori} (${weightGram.toFixed(1)}g)`;

        await client.query(
            `INSERT INTO point_mutations (user_id, machine_id, type, amount, balance_after, description, created_at)
             VALUES ($1, $2, 'earn', $3, $4, $5, NOW())`,
            [session.userId, wasteBinId, pointsEarned, newBalance, desc]
        );

        await client.query('COMMIT');

        if (ref) {
            processedBottleRefs.add(ref);
            if (processedBottleRefs.size > 500) {
                const firstKey = processedBottleRefs.values().next().value;
                processedBottleRefs.delete(firstKey);
            }
        }

        session.sessionPoints += pointsEarned;
        session.totalPoints = newBalance;
        session.expiresAt = Date.now() + SESSION_TTL_MS;

        return res.json({
            success: true,
            points_earned: pointsEarned,
            session_points: session.sessionPoints,
            balance_after: newBalance
        });
    } catch (error) {
        await client.query('ROLLBACK');
        return res.status(500).json({ success: false, message: error.message });
    } finally {
        client.release();
    }
};

exports.stopPointSession = async (req, res) => {
    try {
        const { rows: bins } = await db.query(
            "SELECT id FROM machines WHERE machine_type = 'waste_bin' ORDER BY last_ping DESC NULLS LAST, id DESC LIMIT 1"
        );
        if (bins.length > 0) {
            activePointSessions.delete(bins[0].id);
        }
        return res.json({ success: true, message: 'Sesi poin ditutup' });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};