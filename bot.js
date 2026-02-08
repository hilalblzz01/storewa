const qrcode = require('qrcode-terminal');
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const fs = require('fs');

// ================== PRODUK STORAGE ==================
const PRODUK_FILE = './produk.json';
if (!fs.existsSync(PRODUK_FILE)) {
    fs.writeFileSync(PRODUK_FILE, JSON.stringify({}, null, 2));
}
let produk = JSON.parse(fs.readFileSync(PRODUK_FILE));

// ================== ANTI LINK STATE ==================
let antiLinkEnabled = false; // default OFF
let warnings = {}; // key: groupId_userId => count

// ================== CLIENT ==================
const client = new Client({
    authStrategy: new LocalAuth(),
    puppeteer: {
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox']
    }
});

// ================== QR ==================
client.on('qr', qr => {
    console.log('Scan QR Code:');
    qrcode.generate(qr, { small: true });
});

// ================== READY ==================
client.on('ready', () => {
    console.log('ZiGe STORE Bot aktif (Group Only)');
});

// ================== HELPER ==================
function getDateTime() {
    const now = new Date();
    return {
        date: now.toLocaleDateString('id-ID', {
            day: 'numeric',
            month: 'long',
            year: 'numeric'
        }),
        time: now.toLocaleTimeString('id-ID', {
            hour: '2-digit',
            minute: '2-digit',
            timeZone: 'Asia/Jakarta'
        })
    };
}

function containsLink(text) {
    return /(https?:\/\/|www\.|wa\.me|chat\.whatsapp\.com|\.(com|net|id|xyz|io))/i.test(text);
}

async function isGroupAdmin(chat, userId) {
    const p = chat.participants.find(x => x.id._serialized === userId);
    return p?.isAdmin || p?.isSuperAdmin;
}

// ================== MESSAGE ==================
client.on('message', async msg => {
    try {
        const chat = await msg.getChat();
        const sender = msg.author || msg.from;

        // ❌ BLOCK PM
        if (!chat.isGroup) {
            if (msg.body.startsWith('.')) {
                return msg.reply('Bot hanya dapat digunakan di grup.');
            }
            return;
        }

        const body = msg.body.trim();
        const lower = body.toLowerCase();
        const { date, time } = getDateTime();

        // ================== ANTI LINK COMMAND ==================
        if (lower === '.antilink on') {
            antiLinkEnabled = true;
            warnings = {}; // reset warning
            return msg.reply('Anti-link diaktifkan.');
        }

        if (lower === '.antilink off') {
            antiLinkEnabled = false;
            warnings = {};
            return msg.reply('Anti-link dinonaktifkan.');
        }

        // ================== ANTI LINK SYSTEM ==================
        if (antiLinkEnabled && containsLink(msg.body)) {
            const isAdmin = await isGroupAdmin(chat, sender);

            if (!isAdmin) {
                await msg.delete(true);

                const key = `${chat.id._serialized}_${sender}`;
                warnings[key] = (warnings[key] || 0) + 1;

                if (warnings[key] >= 2) {
                    await chat.removeParticipants([sender]);
                    delete warnings[key];

                    return chat.sendMessage(
                        `Peserta dikeluarkan karena mengirim link lebih dari satu kali.`,
                        { mentions: [sender] }
                    );
                } else {
                    return chat.sendMessage(
                        `Peringatan 1/2.\nMengirim link tidak diperbolehkan.`,
                        { mentions: [sender] }
                    );
                }
            }
        }

        // ================== MENU ==================
        if (lower === '.menu') {
            return msg.reply(
`ZiGe STORE

Tanggal : ${date}
Waktu   : ${time} WIB

MENU:
• .admin
• .form
• .pay
• .rules

PRODUK:
• .listproduk
• .addproduk <nama>
• .editproduk <nama>
• .delproduk <nama>

MODERASI:
• .antilink on
• .antilink off`
            );
        }

        // ================== ADMIN ==================
        if (lower === '.admin') {
            return msg.reply(
`ADMIN RESMI ZiGe STORE

ADMIN GIG
https://wa.me/6283809158363

ADMIN BOOST
https://wa.me/6285283864902

Transaksi hanya melalui admin resmi.`
            );
        }

        // ================== FORM ==================
        if (lower === '.form') {
            return msg.reply(
`FORMAT PEMESANAN

Username Roblox :
Item              :
Total Harga       :
Metode Pembayaran :

Kirim format ke admin.`
            );
        }

        // ================== PAY ==================
        if (lower === '.pay') {
            await msg.reply(
`PAYMENT INFORMATION

DANA
0895 4019 95030

QRIS:
Maksimal Rp200.000
Di atas limit tidak diproses

Sertakan bukti pembayaran.`
            );

            try {
                const media = MessageMedia.fromFilePath('./qris.jpeg');
                await client.sendMessage(chat.id._serialized, media, {
                    caption: 'QRIS Payment'
                });
            } catch {}
        }

        // ================== RULES ==================
        if (lower === '.rules') {
            return msg.reply(
`ATURAN LAYANAN

• Tidak menerima refund
• Order = setuju aturan

DILARANG:
• Share link (kecuali admin saat anti-link aktif)
• Jualan ikan
• Promosi

Pelanggaran akan ditindak.`
            );
        }

        // ================== LIST PRODUK ==================
        if (lower === '.listproduk') {
            const keys = Object.keys(produk);
            if (keys.length === 0) {
                return msg.reply('Belum ada produk yang ditambahkan.');
            }

            let text = 'DAFTAR PRODUK:\n\n';
            keys.forEach(k => {
                text += `• .${k}\n`;
            });

            return msg.reply(text);
        }

        // ================== ADD PRODUK (MULTILINE) ==================
        if (lower.startsWith('.addproduk')) {
            const lines = body.split('\n');
            const nama = lines[0].split(' ')[1];
            const isi = lines.slice(1).join('\n').trim();

            if (!nama || !isi) {
                return msg.reply(
`Format:
.addproduk fishit
(teks produk)`
                );
            }

            produk[nama.toLowerCase()] = isi;
            fs.writeFileSync(PRODUK_FILE, JSON.stringify(produk, null, 2));

            return msg.reply(`Produk "${nama}" berhasil ditambahkan.`);
        }

        // ================== EDIT PRODUK ==================
        if (lower.startsWith('.editproduk')) {
            const lines = body.split('\n');
            const nama = lines[0].split(' ')[1];
            const isi = lines.slice(1).join('\n').trim();

            if (!nama || !isi || !produk[nama.toLowerCase()]) {
                return msg.reply('Produk tidak ditemukan.');
            }

            produk[nama.toLowerCase()] = isi;
            fs.writeFileSync(PRODUK_FILE, JSON.stringify(produk, null, 2));

            return msg.reply(`Produk "${nama}" berhasil diperbarui.`);
        }

        // ================== DELETE PRODUK ==================
        if (lower.startsWith('.delproduk')) {
            const nama = lower.split(' ')[1];

            if (!nama || !produk[nama]) {
                return msg.reply('Produk tidak ditemukan.');
            }

            delete produk[nama];
            fs.writeFileSync(PRODUK_FILE, JSON.stringify(produk, null, 2));

            return msg.reply(`Produk "${nama}" berhasil dihapus.`);
        }

        // ================== CALL PRODUK ==================
        if (lower.startsWith('.')) {
            const cmd = lower.slice(1);
            if (produk[cmd]) {
                return msg.reply(produk[cmd]);
            }
        }

        // ================== HIDETAG ==================
        if (lower.startsWith('.h')) {
            const text = body.slice(2).trim() || 'Pemberitahuan untuk seluruh member.';
            const mentions = chat.participants.map(p => p.id._serialized);
            await chat.sendMessage(text, { mentions });
        }

    } catch (err) {
        console.error('Error:', err);
    }
});

// ================== START ==================
client.initialize();
