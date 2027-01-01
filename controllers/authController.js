const db = require('../config/database');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto'); 

exports.login = async (req, res) => {
    try {
        const email = req.body.email?.trim().toLowerCase() || '';
        const password = typeof req.body.password === 'string' ? req.body.password : '';

        if (!email && !password) {
            return res.status(400).json({ success: false, message: 'Email dan password wajib diisi!' });
        }
        if (!email) {
            return res.status(400).json({ success: false, message: 'Email wajib diisi!' });
        }
        if (!password) {
            return res.status(400).json({ success: false, message: 'Password wajib diisi!' });
        }

        const { rows: adminResults } = await db.query('SELECT * FROM admins WHERE email = $1', [email]);
        if (adminResults.length > 0) {
            const admin = adminResults[0];
            let isPasswordValid = admin.password.startsWith('$2') ? bcrypt.compareSync(password, admin.password) : (password === admin.password);
            if (!isPasswordValid) return res.status(400).json({ success: false, message: 'Email atau password salah!' });
            
            const token = jwt.sign({ id: admin.id, role: 'admin' }, process.env.JWT_SECRET, { expiresIn: '1d' });
            delete admin.password;
            return res.json({ success: true, message: 'Login Admin sukses!', token, user: { ...admin, role: 'admin' } });
        }

        const { rows: userResults } = await db.query('SELECT * FROM users WHERE email = $1', [email]);
        if (userResults.length === 0) return res.status(400).json({ success: false, message: 'Email tidak ditemukan!' });

        const user = userResults[0];
        if (!bcrypt.compareSync(password, user.password)) return res.status(400).json({ success: false, message: 'Password salah!' });
        
        const token = jwt.sign({ id: user.id, role: 'mahasiswa' }, process.env.JWT_SECRET, { expiresIn: '1d' });
        delete user.password;
        res.json({ success: true, message: 'Login User sukses!', token, user: { ...user, role: 'mahasiswa' } });
    } catch (error) { res.status(500).json({ success: false, message: 'Error server: ' + error.message }); }
};

exports.register = async (req, res) => {
    try {
        const email = req.body.email?.trim().toLowerCase() || '';
        const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
        const password = typeof req.body.password === 'string' ? req.body.password : '';
        const phone = req.body.phone_number ? String(req.body.phone_number).trim() : '';

        if (!name && !email && !password) {
            return res.status(400).json({ success: false, message: 'Nama, email, dan password wajib diisi!' });
        }
        if (!name) {
            return res.status(400).json({ success: false, message: 'Nama wajib diisi!' });
        }
        if (!email) {
            return res.status(400).json({ success: false, message: 'Email wajib diisi!' });
        }

        const emailRegex = /^[a-zA-Z0-9._%+-]+@(gmail\.com|yahoo\.com|email\.com|hotmail\.com|outlook\.com|icloud\.com)$/i;
        if (!emailRegex.test(email)) return res.status(400).json({ success: false, message: 'Gunakan email resmi (gmail.com, yahoo.com, dll)!' });

        if (!password) {
            return res.status(400).json({ success: false, message: 'Password wajib diisi!' });
        }
        if (password.length < 6) {
            return res.status(400).json({ success: false, message: 'Password minimal 6 karakter!' });
        }

        if (phone !== '' && !/^[0-9]{10,15}$/.test(phone)) {
            return res.status(400).json({ success: false, message: 'Nomor telepon hanya boleh angka (10-15 digit)!' });
        }

        const { rows: results } = await db.query('SELECT * FROM users WHERE email = $1', [email]);
        if (results.length > 0) return res.status(400).json({ success: false, message: 'Email udah terdaftar!' });
        
        const uniqueBarcode = crypto.randomUUID();
        await db.query(
            'INSERT INTO users (identity_barcode, name, email, phone_number, password, profile_picture, points, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())', 
            [uniqueBarcode, name, email, phone, bcrypt.hashSync(password, 10), '', 0]
        );
        
        res.json({ success: true, message: 'Akun berhasil dibuat!', is_new_user: true });
    } catch (error) { res.status(500).json({ success: false, message: 'Error server: ' + error.message }); }
};

exports.loginGoogle = async (req, res) => {
    try {
        const email = req.body.email?.trim().toLowerCase();
        const { name, profile_picture } = req.body;
        if (!email) return res.status(400).json({ success: false, message: 'Email tidak terbaca!' });

        const { rows: adminResults } = await db.query('SELECT * FROM admins WHERE email = $1', [email]);
        if (adminResults.length > 0) {
            const token = jwt.sign({ id: adminResults[0].id, role: 'admin' }, process.env.JWT_SECRET, { expiresIn: '1d' });
            delete adminResults[0].password;
            return res.json({ success: true, message: 'Login Google Admin sukses!', token, user: { ...adminResults[0], role: 'admin' } });
        }

        const { rows: userResults } = await db.query('SELECT * FROM users WHERE email = $1', [email]);
        if (userResults.length > 0) {
            const user = userResults[0];
            if (!user.identity_barcode) {
                user.identity_barcode = crypto.randomUUID();
                await db.query('UPDATE users SET identity_barcode = $1 WHERE id = $2', [user.identity_barcode, user.id]);
            }
            if (profile_picture && !user.profile_picture) {
                await db.query('UPDATE users SET profile_picture = $1 WHERE id = $2', [profile_picture, user.id]);
                user.profile_picture = profile_picture;
            }
            const token = jwt.sign({ id: user.id, role: 'mahasiswa' }, process.env.JWT_SECRET, { expiresIn: '1d' });
            delete user.password;
            return res.json({ success: true, message: 'Login Google sukses!', token, user: { ...user, role: 'mahasiswa' } });
        }

        const uniqueBarcode = crypto.randomUUID();
        const { rows: insertResult } = await db.query('INSERT INTO users (identity_barcode, name, email, phone_number, password, profile_picture, points, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW()) RETURNING id', 
            [uniqueBarcode, name || 'User Google', email, '', bcrypt.hashSync(Math.random().toString(36).slice(-8), 10), profile_picture || '', 0]);
        
        const newUserId = insertResult[0].id;
        const token = jwt.sign({ id: newUserId, role: 'mahasiswa' }, process.env.JWT_SECRET, { expiresIn: '1d' });
        
        res.json({ success: true, message: 'Akun Google berhasil didaftarkan!', token, user: { id: newUserId, identity_barcode: uniqueBarcode, name: name || 'User Google', email, profile_picture: profile_picture || '', points: 0, role: 'mahasiswa' }, is_new_user: true });
    } catch (error) { res.status(500).json({ success: false, message: 'Error server: ' + error.message }); }
};

exports.updateProfile = async (req, res) => {
    try {
        const userId = req.user.id; 
        const { name, password, profile_picture } = req.body;
        const phone = req.body.phone_number ? String(req.body.phone_number).trim() : '';

        if (phone !== '' && !/^[0-9]{10,15}$/.test(phone)) {
            return res.status(400).json({ success: false, message: 'Nomor telepon hanya boleh angka (10-15 digit)!' });
        }
        
        if (profile_picture && profile_picture.length > 2800000) return res.status(400).json({ success: false, message: 'Maksimal 2 MB!' });

        let updateQuery = 'UPDATE users SET name = $1, phone_number = $2, updated_at = NOW()';
        let params = [name, phone];
        let c = 3;

        if (password?.trim()) { updateQuery += `, password = $${c++}`; params.push(bcrypt.hashSync(password, 10)); }
        if (profile_picture?.trim()) { updateQuery += `, profile_picture = $${c++}`; params.push(profile_picture); }

        updateQuery += ` WHERE id = $${c}`; params.push(userId);

        await db.query(updateQuery, params);
        res.json({ success: true, message: 'Profil berhasil diperbarui!' });
    } catch (error) { res.status(500).json({ success: false, message: 'Error server: ' + error.message }); }
};

exports.changePassword = async (req, res) => {
    try {
        const userId = req.user.id; 
        const { old_password, new_password } = req.body;
        if (!old_password || !new_password) return res.status(400).json({ success: false, message: 'Data tidak lengkap!' });

        const { rows: results } = await db.query('SELECT password FROM users WHERE id = $1', [userId]);
        if (results.length === 0) return res.status(404).json({ success: false, message: 'User tidak ditemukan!' });

        if (!bcrypt.compareSync(old_password, results[0].password)) return res.status(400).json({ success: false, message: 'Password lama salah!' });

        await db.query('UPDATE users SET password = $1, updated_at = NOW() WHERE id = $2', [bcrypt.hashSync(new_password, 10), userId]);
        res.json({ success: true, message: 'Password berhasil diubah!' });
    } catch (error) { res.status(500).json({ success: false, message: 'Error Update: ' + error.message }); }
};