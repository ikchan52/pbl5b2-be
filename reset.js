const db = require('./config/database');
const bcrypt = require('bcryptjs');

async function resetDatabase() {
    try {
        console.log('⏳ Sedang mereset seluruh tabel dan sequence di Supabase...');

        await db.query(`
            TRUNCATE TABLE 
                heartbeat_logs,
                point_mutations,
                transactions,
                vouchers,
                water_inventory,
                machines,
                users,
                admins
            RESTART IDENTITY CASCADE;
        `);

        await db.query(`
            DO $$
            DECLARE
                seq RECORD;
            BEGIN
                FOR seq IN
                    SELECT sequencename
                    FROM pg_sequences
                    WHERE schemaname = 'public'
                LOOP
                    EXECUTE format('ALTER SEQUENCE public.%I RESTART WITH 1;', seq.sequencename);
                END LOOP;
            END $$;
        `);

        const hashedAdminPassword = bcrypt.hashSync('admin', 10);

        const { rows } = await db.query(
            `INSERT INTO admins (name, email, password, created_at) 
             VALUES ($1, $2, $3, NOW())
             RETURNING id`,
            ['admin', 'admin@gmail.com', hashedAdminPassword]
        );

        console.log(`✅ Reset selesai! Semua sequence kembali ke 1 (Admin ID: ${rows[0].id}) dan password tersamar bcrypt.`);
        await db.end();
        process.exit(0);
    } catch (error) {
        console.error('❌ Gagal mereset database:', error.message);
        await db.end();
        process.exit(1);
    }
}

resetDatabase();