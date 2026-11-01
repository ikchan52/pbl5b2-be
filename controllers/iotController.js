const db = require('../config/database');

exports.ping = async (req, res) => {
    try {
        const macAddress = req.body.mac_address;
        if (!macAddress) return res.status(400).json({ error: 'MAC Address wajib dikirim' });

        const { rows: machines } = await db.query('SELECT * FROM machines WHERE api_key = $1 OR api_key IS NULL OR api_key = $2', [macAddress, '']);

        let machine;
        if (machines.length > 0) {
            machine = machines.find(m => m.api_key === macAddress) || machines[0];
            
            if (!machine.api_key || machine.api_key === '') {
                await db.query('UPDATE machines SET api_key = $1 WHERE id = $2', [macAddress, machine.id]);
            }

            const isMaintenance = machine.status === 'maintenance';
            const incomingStatus = isMaintenance ? 'maintenance' : 'online';

            await db.query('UPDATE machines SET status = $1, last_ping = NOW() WHERE id = $2', [incomingStatus, machine.id]);

            const { rows: logRes } = await db.query('SELECT status FROM heartbeat_logs WHERE machine_id = $1 ORDER BY id DESC LIMIT 1', [machine.id]);
            const lastStatus = logRes.length > 0 ? logRes[0].status : null;
            
            if (lastStatus !== incomingStatus) {
                await db.query('INSERT INTO heartbeat_logs (machine_id, status, received_at) VALUES ($1, $2, NOW())', [machine.id, incomingStatus]);
            }

            const { rows: invResults } = await db.query('SELECT current_volume FROM water_inventory WHERE machine_id = $1 ORDER BY updated_at DESC LIMIT 1', [machine.id]);
            const waterLeft = invResults.length > 0 ? invResults[0].current_volume : 0;
            
            return res.json({ success: true, water_left: waterLeft, maintenance: isMaintenance });
        } else {
            const { rows: countResult } = await db.query('SELECT COUNT(*) as total FROM machines');
            const totalMachines = countResult[0].total;
            let suffix = String.fromCharCode(65 + (totalMachines % 26)); 
            if (totalMachines >= 26) suffix += Math.floor(totalMachines / 26);

            // Supabase/PG menggunakan RETURNING id untuk mendapatkan ID yang baru di-insert
            const { rows: insertResult } = await db.query('INSERT INTO machines (name, location, status, api_key, last_ping) VALUES ($1, $2, $3, $4, NOW()) RETURNING id', 
                ['Mesin ' + suffix, 'Belum Diset', 'online', macAddress]);
            const newMachineId = insertResult[0].id;
            
            await db.query('INSERT INTO heartbeat_logs (machine_id, status, received_at) VALUES ($1, $2, NOW())', [newMachineId, 'online']);
            await db.query('INSERT INTO water_inventory (machine_id, max_capacity, current_volume, updated_at) VALUES ($1, $2, $3, NOW())', 
                [newMachineId, 19000, 0]);

            return res.json({ success: true, water_left: 0, maintenance: false });
        }
    } catch (error) { return res.status(500).json({ error: error.message }); }
};

exports.checkVoucher = async (req, res) => {
    try {
        const { mac_address, voucher_code } = req.body;
        const { rows: voucherResults } = await db.query('SELECT * FROM vouchers WHERE code = $1 AND status = $2', [voucher_code, 'pending']);
        if (voucherResults.length === 0) return res.status(400).json({ success: false, volume: 0, reason: "invalid" });
        
        const requestedVolume = parseInt(voucherResults[0].value_liter);

        const { rows: mRes } = await db.query('SELECT id FROM machines WHERE api_key = $1', [mac_address]);
        if (mRes.length === 0) return res.status(400).json({ success: false, volume: 0, reason: "machine_not_found" });
        const machineId = mRes[0].id;

        const { rows: invRes } = await db.query('SELECT current_volume FROM water_inventory WHERE machine_id = $1 ORDER BY updated_at DESC LIMIT 1', [machineId]);
        if (invRes.length === 0) return res.status(400).json({ success: false, volume: 0, reason: "inventory_not_found" });
        const currentVolume = invRes[0].current_volume;

        if (currentVolume < requestedVolume) return res.status(400).json({ success: false, volume: 0, reason: "insufficient_water", current_volume: currentVolume, requested_volume: requestedVolume });

        await db.query("UPDATE transactions SET machine_id = $1 WHERE code = $2", [machineId, voucher_code]);
        return res.json({ success: true, volume: requestedVolume });
    } catch (error) { return res.status(500).json({ error: error.message }); }
};

exports.refillLogs = async (req, res) => {
    try {
        const api_key = req.body.api_key || req.body.mac_address; 
        const volume_litre = req.body.volume_litre || req.body.volume || 0;
        const voucher_code = req.body.voucher_code || req.body.code;
        const volumeKeluarmL = Math.round(parseFloat(volume_litre) * 1000);

        const { rows: mRes } = await db.query('SELECT id FROM machines WHERE api_key = $1', [api_key]);
        if (mRes.length > 0) {
            const machineId = mRes[0].id;
            if (volumeKeluarmL > 0) {
                await db.query('UPDATE water_inventory SET current_volume = GREATEST(0, current_volume - $1), updated_at = NOW() WHERE machine_id = $2', [volumeKeluarmL, machineId]);
            }
            if (voucher_code) {
                await db.query("UPDATE vouchers SET status = 'success', used_at = NOW() WHERE code = $1", [voucher_code]);
                await db.query("UPDATE transactions SET machine_id = $1 WHERE code = $2", [machineId, voucher_code]);
            }
        }
        res.json({ success: true });
    } catch (error) { res.status(500).json({ error: error.message }); }
};

exports.adminRefill = async (req, res) => {
    try {
        const { mac_address, refill_code } = req.body;
        if (refill_code !== '123456') return res.status(400).json({ success: false, message: 'Kode Salah' });

        const { rows: mRes } = await db.query('SELECT id FROM machines WHERE api_key = $1', [mac_address]);
        if (mRes.length > 0) {
            await db.query('UPDATE water_inventory SET current_volume = max_capacity, updated_at = NOW() WHERE machine_id = $1', [mRes[0].id]);
            res.json({ success: true });
        } else { res.status(404).json({ success: false }); }
    } catch (error) { res.status(500).json({ error: error.message }); }
};