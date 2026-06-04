# Aliefya Invoice Bot (WhatsApp)

Bot WhatsApp berbasis Baileys v6.6.0 untuk membuat invoice secara otomatis untuk bisnis Aliefya Konveksi.

## Fitur
- **Persistent Session**: Sesi tersimpan otomatis di folder `auth_info_baileys`.
- **Pairing Code**: Menggunakan metode pairing code (tanpa QR).
- **Dynamic Input**: Bisa membuat invoice untuk produk di list maupun produk custom.
- **PDF Generator**: Otomatis mengirimkan file PDF Invoice ke pelanggan.

## Persiapan
1. Pastikan Node.js sudah terinstal.
2. Jalankan `npm install` untuk menginstal dependensi.

## Cara Menjalankan
1. Jalankan perintah:
   ```bash
   npm start
   ```
2. Masukkan nomor WhatsApp Anda (format: 628xxx) saat diminta di terminal.
3. Masukkan kode pairing yang muncul di terminal ke aplikasi WhatsApp Anda (Settings > Linked Devices > Link with phone number instead).

## Cara Penggunaan
- Ketik `halo` atau `menu` untuk melihat daftar produk.
- Ketik `#invoice | Nama | Produk | Jumlah | Harga` untuk membuat invoice.
  - Contoh: `#invoice | Budi | Kaos Custom | 50 | 60000`
- Bot akan mengirimkan ringkasan teks dan file PDF Invoice.

## Dependensi Utama
- `@whiskeysockets/baileys`: ^6.6.0
- `jspdf`: Untuk pembuatan file PDF.
- `pino`: Logger.
