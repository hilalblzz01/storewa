const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');

const qrcode = require('qrcode-terminal');
const fs = require('fs-extra');
const P = require('pino');

// ================== STORAGE ==================
const PRODUK_FILE = './produk.json';
fs.ensureFileSync(PRODUK_FILE);
let produk = fs.readJsonSync(PRODUK_FILE, { throws: false }) || {};

let antiLinkEnabled = false;
let warnings = {};

// ================== HELPER ==================
function getText(msg) {
  return (
    msg.message?.conversation ||
    msg.message?.extendedTextMessage?.text ||
    msg.message?.buttonsResponseMessage?.selectedButtonId ||
    msg.message?.listResponseMessage?.singleSelectReply?.selectedRowId ||
    ''
  ).trim();
}

function containsLink(text = '') {
  return /(https?:\/\/|www\.|wa\.me|chat\.whatsapp\.com|\.(com|net|id|xyz|io))/i.test(text);
}

function getDateTime() {
  const now = new Date();
  return {
    date: now.toLocaleDateString('id-ID'),
    time: now.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Jakarta'
    })
  };
}

function logCmd(cmd, sender, group) {
  console.log(
    `[CMD] ${cmd} | USER: ${sender.split('@')[0]} | GROUP: ${group}`
  );
}

// ================== START ==================
async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState('./session');
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    logger: P({ level: 'silent' }),
    auth: state
  });

  sock.ev.on('creds.update', saveCreds);

  // ================== CONNECTION ==================
  sock.ev.on('connection.update', (update) => {
    const { connection, qr, lastDisconnect } = update;

    if (qr) {
      console.log('📲 Scan QR Code:');
      qrcode.generate(qr, { small: true });
    }

    if (connection === 'open') {
      console.log('✅ ZiGe STORE Bot aktif');
    }

    if (connection === 'close') {
      const reason = lastDisconnect?.error?.output?.statusCode;
      console.log('❌ Disconnect:', reason);
      if (reason !== DisconnectReason.loggedOut) startBot();
    }
  });

  // ================== MESSAGE ==================
  sock.ev.on('messages.upsert', async ({ messages }) => {
    const msg = messages[0];
    if (!msg.message || msg.key.fromMe) return;

    const from = msg.key.remoteJid;
    if (!from.endsWith('@g.us')) return;

    const sender = msg.key.participant;
    const text = getText(msg);
    const lower = text.toLowerCase().trim();
    const { date, time } = getDateTime();

    const metadata = await sock.groupMetadata(from);
    const admins = metadata.participants.filter(p => p.admin).map(p => p.id);
    const isAdmin = admins.includes(sender);

    // ================== ANTILINK CMD ==================
    if (lower === '.antilink on') {
      logCmd('.antilink on', sender, metadata.subject);
      antiLinkEnabled = true;
      warnings = {};
      return sock.sendMessage(from, { text: 'Anti-link diaktifkan.' });
    }

    if (lower === '.antilink off') {
      logCmd('.antilink off', sender, metadata.subject);
      antiLinkEnabled = false;
      warnings = {};
      return sock.sendMessage(from, { text: 'Anti-link dimatikan.' });
    }

    // ================== ANTILINK SYSTEM ==================
    if (antiLinkEnabled && containsLink(text) && !isAdmin) {
      const key = `${from}_${sender}`;
      warnings[key] = (warnings[key] || 0) + 1;

      if (warnings[key] >= 2) {
        console.log(`[KICK] ${sender.split('@')[0]} | GROUP: ${metadata.subject}`);
        await sock.groupParticipantsUpdate(from, [sender], 'remove');
        delete warnings[key];
        return;
      } else {
        console.log(`[WARN] ${sender.split('@')[0]} kirim link`);
        return sock.sendMessage(from, {
          text: `@${sender.split('@')[0]} peringatan 1/2. Dilarang kirim link.`,
          mentions: [sender]
        });
      }
    }

    // ================== MENU ==================
    if (lower === '.menu') {
      logCmd('.menu', sender, metadata.subject);
      return sock.sendMessage(from, {
        text:
`ZiGe STORE
Tanggal : ${date}
Waktu   : ${time} WIB

MENU:
• .admin
• .form
• .pay
• .rules
• .listproduk

PRODUK:
• .addproduk
• .delproduk

MODERASI:
• .antilink on/off
• .h pesan`
      });
    }

    // ================== ADMIN ==================
    if (lower === '.admin') {
      logCmd('.admin', sender, metadata.subject);
      return sock.sendMessage(from, {
        text:
`ADMIN RESMI ZiGe STORE

ADMIN GIG
https://wa.me/6283809158363

ADMIN BOOST
https://wa.me/6285283864902`
      });
    }

    // ================== FORM ==================
    if (lower === '.form') {
      logCmd('.form', sender, metadata.subject);
      return sock.sendMessage(from, {
        text:
`FORMAT PEMESANAN
Username Roblox :
Item :
Total Harga :
Metode Pembayaran :`
      });
    }

    // ================== PAY ==================
    if (lower === '.pay') {
      logCmd('.pay', sender, metadata.subject);
      return sock.sendMessage(from, {
        text:
`PAYMENT
DANA
0895 4019 95030

QRIS max 200k
Sertakan bukti transfer`
      });
    }

    // ================== RULES ==================
    if (lower === '.rules') {
      logCmd('.rules', sender, metadata.subject);
      return sock.sendMessage(from, {
        text:
`RULES
• No refund
• No link
• No promosi`
      });
    }

    // ================== PRODUK ==================
    if (lower === '.listproduk') {
      logCmd('.listproduk', sender, metadata.subject);
      if (!Object.keys(produk).length) {
        return sock.sendMessage(from, { text: 'Belum ada produk.' });
      }
      return sock.sendMessage(from, {
        text: Object.keys(produk).map(p => `• .${p}`).join('\n')
      });
    }

    if (lower.startsWith('.addproduk')) {
      if (!isAdmin) return;
      logCmd('.addproduk', sender, metadata.subject);

      const lines = text.split('\n');
      const nama = lines[0].split(' ')[1];
      const isi = lines.slice(1).join('\n').trim();
      if (!nama || !isi) return;

      produk[nama.toLowerCase()] = isi;
      fs.writeJsonSync(PRODUK_FILE, produk, { spaces: 2 });
      return sock.sendMessage(from, { text: `Produk ${nama} ditambahkan.` });
    }

    if (lower.startsWith('.delproduk')) {
      if (!isAdmin) return;
      logCmd('.delproduk', sender, metadata.subject);

      const nama = lower.split(' ')[1];
      if (!produk[nama]) return;

      delete produk[nama];
      fs.writeJsonSync(PRODUK_FILE, produk, { spaces: 2 });
      return sock.sendMessage(from, { text: `Produk ${nama} dihapus.` });
    }

    // ================== HIDETAG ==================
    if (lower.startsWith('.h')) {
      if (!isAdmin) return;
      logCmd('.h', sender, metadata.subject);

      const isi = text.slice(2).trim() || 'Pemberitahuan untuk seluruh member.';
      const mentions = metadata.participants.map(p => p.id);

      return sock.sendMessage(from, {
        text: isi,
        mentions
      });
    }

    // ================== CALL PRODUK ==================
    if (lower.startsWith('.')) {
      const cmd = lower.slice(1);
      if (produk[cmd]) {
        logCmd(`.${cmd}`, sender, metadata.subject);
        return sock.sendMessage(from, { text: produk[cmd] });
      }
    }
  });
}

startBot();
