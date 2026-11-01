# Pakai Node.js versi 20 yang paling ringan (alpine)
FROM node:20-alpine

# Bikin folder kerja di dalem kontainer
WORKDIR /app

# Copy file daftar dependency (package.json) duluan
COPY package*.json ./

# Install semua module Node.js
RUN npm install

# Copy sisa semua kodingan project
COPY . .

# Buka port 8000
EXPOSE 8000

# Perintah buat ngejalanin aplikasinya
CMD ["npm", "start"]