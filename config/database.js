const { Pool } = require('pg');
require('dotenv').config();

const db = new Pool({
    connectionString: process.env.SUPABASE_URL,
    ssl: { rejectUnauthorized: false }, // Wajib untuk Supabase
    max: 10,
    idleTimeoutMillis: 30000
});

db.connect((err, client, release) => {
    if (err) {
        console.error('❌ Gagal koneksi ke Supabase:', err.stack);
    } else {
        console.log('✅ Berhasil terhubung ke Supabase PostgreSQL');
        release(); 
    }
});

module.exports = db;