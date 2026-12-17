const db = require('../config/database');

const startHeartbeatWorker = () => {
    setInterval(async () => {
        try {
            const { rows: results } = await db.query(`
                SELECT id FROM machines 
                WHERE status = 'online' 
                AND (last_ping IS NULL OR EXTRACT(EPOCH FROM (NOW() - last_ping)) > 35)
            `);
            
            const offlineMachineIds = results.map(m => m.id);

            if (offlineMachineIds.length > 0) {
                await db.query(`UPDATE machines SET status = 'offline' WHERE id = ANY($1::int[])`, [offlineMachineIds]);
                
                const logPromises = offlineMachineIds.map(id => 
                    db.query(`INSERT INTO heartbeat_logs (machine_id, status, received_at) VALUES ($1, $2, NOW())`, [id, 'offline'])
                );
                await Promise.all(logPromises);
                
                console.log(`📡 [Sistem] ${offlineMachineIds.length} mesin diset OFFLINE.`);
            }
        } catch (error) {
            console.error("Gagal mengecek heartbeat:", error.message);
        }
    }, 3000);
};

module.exports = startHeartbeatWorker;